import {z} from 'zod';
import {CONVERSATION_PATH,CONVERSATION_VERSION,serverEvent,clientEvent,type ClientEvent,type ServerEvent} from '@browser-assistant/shared';
import {PLANNER_ORIGIN} from './cloud-config';
import {plannerHeaders} from './cloud-account';
import {assertOriginAllowed} from './blocked-origins';
import {ConversationRecovery,resumeRequest} from './conversation-recovery';
import {LocalConversation} from './conversation-local';
import {privateNavigationSurface} from './conversation-perception';
import {privateCloudVisionEnabled,preparePrivateCloudRead} from './conversation-private-read';
import {ConversationTask,isTaskResume} from './conversation-task';
import {ConversationExecutor,type Review} from './conversation-executor';

export const CONVERSATION_PORT='assistant.conversation.v1';
export const PANEL_KEEPALIVE_MS=15_000;
const panelInput=z.discriminatedUnion('type',[
 z.object({type:z.literal('init'),windowId:z.number().int().nonnegative(),interrupted:z.boolean().optional()}).strict(),
 z.object({type:z.literal('keepalive')}).strict(),
 z.object({type:z.literal('turn'),id:z.string().uuid(),text:z.string().min(1).max(4000)}).strict(),
 z.object({type:z.literal('cancel')}).strict(),
 z.object({type:z.literal('reset')}).strict(),
 z.object({type:z.literal('current_tab')}).strict(),
 z.object({type:z.literal('review'),id:z.string().min(1).max(160),allow:z.boolean()}).strict(),
]);
export type PanelInput=z.infer<typeof panelInput>;
export type PanelEvent=ServerEvent|{type:'review';review:Review}|{type:'review_closed'}|{type:'state';message:string}|{type:'disconnected';active:boolean}|{type:'init_error';message:string};
type Port=Parameters<Parameters<typeof browser.runtime.onConnect.addListener>[0]>[0];
const windows=new Set<number>();

class ConversationConnection{
 private socket:WebSocket|undefined;
 private connecting:Promise<void>|undefined;
 private heartbeat:ReturnType<typeof setInterval>|undefined;
 private lastPong=0;
 constructor(private readonly receive:(event:ServerEvent)=>void,private readonly disconnected:()=>void){}
 async connect(){
  if(this.socket?.readyState===WebSocket.OPEN&&this.heartbeat)return;
  if(this.connecting)return this.connecting;
  this.connecting=this.open().finally(()=>{this.connecting=undefined});
  return this.connecting;
 }
 private async open(){
  await assertOriginAllowed(PLANNER_ORIGIN);
  const {Authorization}=await plannerHeaders();
  if(!Authorization)throw new Error('Sign in to use the conversation agent.');
  const url=new URL(CONVERSATION_PATH,PLANNER_ORIGIN);url.protocol='wss:';
  const socket=new WebSocket(url.href);this.socket=socket;
  await new Promise<void>((resolve,reject)=>{
   let ready=false;
   const timeout=setTimeout(()=>{socket.close();reject(new Error('Conversation connection timed out.'))},12_000);
   socket.onopen=()=>socket.send(JSON.stringify({type:'auth',version:CONVERSATION_VERSION,token:Authorization.slice(7)}));
   socket.onmessage=event=>{
    let parsed;
    try{parsed=serverEvent.safeParse(JSON.parse(String(event.data)))}catch{socket.close(1007,'Invalid event');return}
    if(!parsed.success){socket.close(1008,'Invalid event');return}
    if(parsed.data.type==='ready'&&!ready){
     ready=true;clearTimeout(timeout);this.lastPong=Date.now();
     this.heartbeat=setInterval(()=>{
      if(Date.now()-this.lastPong>45_000){socket.close();return}
      if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'ping'}));
     },20_000);
     resolve();return;
    }
    if(!ready){socket.close(1008,'Not authenticated');return}
    if(parsed.data.type==='pong'){this.lastPong=Date.now();return}
    this.receive(parsed.data);
   };
   socket.onerror=()=>{if(!ready){clearTimeout(timeout);reject(new Error('Conversation backend is unavailable.'));socket.close()}};
   socket.onclose=()=>{
    clearTimeout(timeout);
    if(this.socket!==socket){if(!ready)reject(new Error('Connection closed.'));return}
    this.socket=undefined;clearInterval(this.heartbeat);this.heartbeat=undefined;
    if(!ready)reject(new Error('Could not authenticate or connect to the conversation backend.'));
    else this.disconnected();
   };
  });
 }
 send(event:ClientEvent){
  const validated=clientEvent.parse(event);
  if(this.socket?.readyState!==WebSocket.OPEN||!this.heartbeat)throw new Error('Conversation is disconnected.');
  this.socket.send(JSON.stringify(validated));
 }
 close(){
  const socket=this.socket;this.socket=undefined;clearInterval(this.heartbeat);this.heartbeat=undefined;socket?.close();
 }
}

export function registerConversationRuntime(trusted:Promise<boolean>){
 browser.runtime.onConnect.addListener(port=>{
  if(port.name!==CONVERSATION_PORT)return;
  if(port.sender?.id!==browser.runtime.id||port.sender.url!==browser.runtime.getURL('/sidepanel.html')){port.disconnect();return}
  servePanel(port,trusted);
 });
}
function servePanel(port:Port,trusted:Promise<boolean>){
 let windowId:number|undefined,executor:ConversationExecutor|undefined,initialized=false,closed=false;
 let local:LocalConversation|undefined;
 let recovery:ConversationRecovery|undefined;
 let journal:ConversationTask|undefined;
 let current:{id:string;controller:AbortController;toolRunning:boolean;local?:boolean;privateRead?:boolean;privateTask?:boolean;privateVerify?:()=>Promise<void>;calls:number}|undefined;
 let pending:{review:Review;resolve:(allow:boolean)=>void}|undefined;
 let lostHistory=false,hasHistory=false,settling=false,starting=0,recoveredContext:string|undefined;
 let queued:Extract<PanelInput,{type:'turn'}>|undefined,queueTimer:ReturnType<typeof setTimeout>|undefined;
 const publicStateSchema=z.object({tab:z.number().int().nonnegative().optional(),previous:z.array(z.object({tab:z.number().int().nonnegative(),from:z.string().url().max(2000),to:z.string().url().max(2000)})).max(12),time:z.number()});
 const stateKey=()=> 'assistant.conversation.public-state.'+windowId;
 async function savePublicState(){
  try{if(await executor?.isPrivateTask?.()){await browser.storage.session.remove(stateKey());return}
   const state=executor?.publicCheckpoint?.();if(state)await browser.storage.session.set({[stateKey()]:publicStateSchema.parse({...state,time:Date.now()})})
  }catch{/* State recovery is best-effort and never grants authorization. */}
 }
 async function clearPublicState(){try{await browser.storage.session.remove(stateKey())}catch{}}
 const emit=(event:PanelEvent)=>{if(!closed)try{port.postMessage(event)}catch{close()}};
 function finish(){
  if(pending){const old=pending;pending=undefined;old.resolve(false);emit({type:'review_closed'})}
  current=undefined;
 }
 function close(){
  if(closed)return;closed=true;clearTimeout(queueTimer);queued=undefined;current?.controller.abort();finish();connection.close();
  if(windowId!==undefined)windows.delete(windowId);
 }
 function approve(review:Review,signal:AbortSignal){
  signal.throwIfAborted();
  return new Promise<boolean>(resolve=>{
   const timer=setTimeout(()=>done(false),90_000);
   const abort=()=>done(false);
   function done(allow:boolean){
    clearTimeout(timer);signal.removeEventListener('abort',abort);
    if(pending?.review===review){pending=undefined;emit({type:'review_closed'})}
    resolve(allow);
   }
   pending={review,resolve:done};signal.addEventListener('abort',abort,{once:true});
   emit({type:'review',review});
  });
 }
 const connection=new ConversationConnection(event=>{
  if(event.type==='reset'){hasHistory=false;lostHistory=false;emit(event);return}
  if(!current||!('id' in event)||event.id!==current.id)return;
  const turn=current;
  if(event.type==='segment'){turn.calls++;emit(event);return}
  if(event.type==='tool'){
   if(turn.privateRead){turn.controller.abort();finish();connection.close();emit({type:'error',id:turn.id,message:'Private page analysis cannot operate browser tools.'});return}
   if(turn.toolRunning){turn.controller.abort();finish();connection.close();emit({type:'error',id:turn.id,message:'Unexpected parallel browser operations. Check any changes before retrying.'});return}
   turn.toolRunning=true;settling=true;emit({type:'segment',id:turn.id});emit({type:'state',message:'Browser operation: '+event.call.name});
   void (async()=>{const tab=await executor!.chosenTab().catch(()=>undefined);if(!turn.privateTask&&await executor!.isPrivateTask?.()){turn.privateTask=true;await journal?.clear();await recovery?.clear()}if(!turn.privateTask)await recovery?.markTool(turn.id,event.call,tab);const allowed=turn.privateTask?true:await journal?.before(event.call,tab);turn.controller.signal.throwIfAborted();if(allowed===false)return {id:event.call.id,status:'blocked' as const,observation:{text:'This operation was already verified in the prior execution. Inspect the current state and continue remaining work without repeating it.'}};return executor!.execute(event.call,turn.controller.signal)})().then(async result=>{
    if(current!==turn||turn.controller.signal.aborted)return;
    if(result.observation.private){turn.privateTask=true;await journal?.clear();await recovery?.clear();await clearPublicState()}
    else if(!turn.privateTask){await journal?.after(event.call,result,await executor!.chosenTab().catch(()=>undefined));if(result.status==='ok')await savePublicState()}
    await assertOriginAllowed(PLANNER_ORIGIN);
    if(result.observation.private)await executor!.verifyPrivateEvidence(turn.controller.signal);
    if(current!==turn||turn.controller.signal.aborted)return;
    turn.toolRunning=false;
    connection.send({type:'result',id:turn.id,result});
   }).catch(()=>{
    if(current===turn){turn.controller.abort();finish();connection.close();lostHistory=true;void journal?.interrupted('CONNECTION_INTERRUPTED',turn.calls);emit({type:'error',id:turn.id,message:'Browser operation interrupted. Check the page before retrying.'})}
   }).finally(()=>{settling=false});
   return;
  }
  if(event.type==='done'){
   if(turn.privateRead){
    settling=true;void (async()=>{try{await turn.privateVerify?.();if(current===turn){finish();emit(event)}}catch{if(current===turn){finish();emit({type:'error',id:turn.id,message:'Private page access changed before the answer was delivered.'})}}finally{settling=false}})();return
   }
   if(turn.toolRunning){turn.controller.abort();finish();connection.close();lostHistory=true;emit({type:'error',id:turn.id,message:'Completion arrived before the browser operation settled. Check the page.'});return}
   hasHistory=true;settling=true;void (async()=>{await recovery?.clear();let text=event.text;if(!event.completedPlan&&journal?.hasPendingPlan(true)&&!journal.verifiedCompletion()){await journal.interrupted('UNFINISHED_OBJECTIVES',turn.calls);text+='\n\n'+journal.summary()}else await journal?.clear();if(current===turn){finish();emit({...event,text})}settling=false})();return
  }
  if(event.type==='partial'){
   if(turn.privateRead){turn.controller.abort();finish();emit({type:'done',id:turn.id,text:'Private page analysis could not finish ('+event.reason+'). No browser operation was dispatched.'+(event.resetAt?' Quota resets at '+new Date(event.resetAt).toLocaleString()+'.':'')});return}
   turn.controller.abort();
   finish();hasHistory=true;settling=true;
   void (async()=>{await journal?.interrupted(event.reason,event.calls);const verified=event.summary?undefined:journal?.verifiedCompletion();const summary=(verified??(event.summary?'Task partially completed ('+event.reason+'). '+event.calls+'/50 cloud calls used.\n\n'+event.summary:undefined)??journal?.summary()??('Task interrupted ('+event.reason+'). '+event.calls+'/50 cloud calls used.'))+(event.resetAt?'\nCloud quota resets at '+new Date(event.resetAt).toLocaleString()+'.':'');if(verified)await journal?.clear();settling=false;emit({type:'done',id:turn.id,text:summary})})();
   return;
  }
  if(event.type==='error'||event.type==='cancelled'){turn.controller.abort();finish();if(event.type==='error'&&turn.calls>0&&!turn.privateRead){void journal?.interrupted('PROVIDER_UNAVAILABLE',turn.calls)}}
  if(!(turn.privateRead&&event.type==='delta'))emit(event);
 },()=>{
  if(current?.local){lostHistory=hasHistory;return}
  const interrupted=current,active=!!interrupted;interrupted?.controller.abort();finish();
  if(interrupted?.privateRead){lostHistory=hasHistory;emit({type:'error',id:interrupted.id,message:'Private page analysis was interrupted. Request a fresh read.'});emit({type:'disconnected',active});return}
  lostHistory=hasHistory||active;
  void (async()=>{
   if(interrupted&&!interrupted.local){await journal?.interrupted('CONNECTION_INTERRUPTED',interrupted.calls);emit({type:'done',id:interrupted.id,text:journal?.summary()??'Connection interrupted. Check browser changes before continuing.'})}
   emit({type:'disconnected',active})
  })();
 });
 port.onDisconnect.addListener(close);
 function handle(raw:unknown){
  const parsed=panelInput.safeParse(raw);
  if(!parsed.success||closed)return;
  const event=parsed.data;
  if(event.type==='init'&&!initialized){
   initialized=true;
   void trusted.then(async permitted=>{
    if(!permitted)throw new Error('Trusted extension storage is unavailable.');
    const window=await browser.windows.get(event.windowId);
    if(closed)return;
    if(window.incognito||windows.has(event.windowId))throw new Error('Conversation already open or unavailable in this window.');
    windowId=event.windowId;windows.add(windowId);
    executor=new ConversationExecutor(windowId,approve);local=new LocalConversation(windowId,approve,id=>executor!.selectLocalTab(id));recovery=new ConversationRecovery(windowId);journal=new ConversationTask(windowId);
    const prior=await journal.load();try{const saved=publicStateSchema.safeParse((await browser.storage.session.get(stateKey()))[stateKey()]);if(saved.success&&Date.now()-saved.data.time<30*60_000)await executor.restorePublicCheckpoint?.(saved.data)}catch{}if(prior?.tab!==undefined)executor.selectLocalTab(prior.tab);if(prior&&!prior.reason)await journal.interrupted('CONNECTION_INTERRUPTED',prior.calls);
    lostHistory=!!event.interrupted||!!await recovery.load();
    emit({type:'state',message:lostHistory?'Conversation context interrupted. Say continue to resume a safely recoverable task, or start a new chat after checking browser changes.':'Ready'});
   }).catch(()=>{emit({type:'init_error',message:'Conversation could not start in this window. Close other assistant panels and reconnect.'});close();port.disconnect()});
   return;
  }
  // Panel heartbeats keep the MV3 worker alive, but never contact the cloud,
  // consume quota, create history or execute browser operations.
  if(event.type==='keepalive'||!executor)return;
  if(event.type==='review'&&pending?.review.id===event.id){pending.resolve(event.allow);return}
  if(event.type==='current_tab'&&!current){executor.resetTarget();emit({type:'state',message:'Current tab selected for the next turn'});return}
  if(event.type==='reset'&&settling){emit({type:'state',message:'A cancelled operation is still settling. Please wait before resetting.'});return}
  if(event.type==='reset'&&!current&&!settling){
   void recovery?.clear();void journal?.clear();void clearPublicState();executor.resetConversation();local?.reset();lostHistory=false;hasHistory=false;connection.close();emit({type:'reset'});return;
  }
  if(event.type==='cancel'&&queued){const old=queued;queued=undefined;clearTimeout(queueTimer);emit({type:'cancelled',id:old.id});return}
  if(event.type==='cancel'&&current){
   const old=current;old.controller.abort();if(!old.privateRead)void journal?.interrupted('CANCELLED',old.calls);
   if(old.toolRunning){if(!old.local){lostHistory=true;connection.close();}finish();emit({type:'cancelled',id:old.id});return}
   try{connection.send({type:'cancel',id:old.id})}catch{/* Connection may have been interrupted. */}
   finish();emit({type:'cancelled',id:old.id});return;
  }
  if(event.type!=='turn')return;
  if(current||settling||starting){
   // A new turn supersedes the active task, but cannot race its dispatched
   // operation or its journal writes. Only the newest queued request runs.
   if(queued)emit({type:'cancelled',id:queued.id});
   if(current)handle({type:'cancel'});
   queued=event;emit({type:'state',message:'Previous task stopped; waiting for its browser operation to settle…'});
   clearTimeout(queueTimer);
   const deadline=Date.now()+90000;
   const drain=()=>{
    if(closed||queued!==event)return;
    if(!current&&!settling&&!starting){queued=undefined;handle(event);return}
    if(Date.now()>=deadline){queued=undefined;emit({type:'error',id:event.id,message:'The previous operation did not settle. Verify browser state before retrying.'});return}
    queueTimer=setTimeout(drain,100);
   };
   queueTimer=setTimeout(drain,100);return;
  }
  if(lostHistory&&!resumeRequest(event.text)&&!isTaskResume(event.text)){
   // Explicit fresh public objective supersedes interrupted work. No old
   // mutations are replayed; the next turn observes the live task tab.
   if(!/^(?:(?:no|ok(?:ay)?|yes|please|now|actually|i mean)[, ]+)*(?:open|search|do (?:a )?google search|go|navigate|visit|find|play|pause|return|read|show|check)\b/i.test(event.text.trim())){emit({type:'error',id:event.id,message:'Conversation context was lost. State a new objective or say continue to recover the previous task.'});return}
   recoveredContext=journal?.context();lostHistory=false;hasHistory=false;connection.close();
  }
  const turn:{id:string;controller:AbortController;toolRunning:boolean;local:boolean;privateRead?:boolean;privateTask?:boolean;privateVerify?:()=>Promise<void>;calls:number}={id:event.id,controller:new AbortController(),toolRunning:false,local:false,calls:0};
  current=turn;starting++;
  emit({type:'state',message:'Connecting and reading permitted browser context…'});
  void (async()=>{
   try{
    const wantsResume=isTaskResume(event.text);
    const resumed=wantsResume?await journal?.resume(turn.id):undefined;
    if(resumed?.blocked){finish();emit({type:'done',id:event.id,text:resumed.summary});return}
    if(resumed&&!resumed.blocked){lostHistory=false}
    if(!resumed&&resumeRequest(event.text)){
     const continuation=await recovery?.readContinuation();
     if(!continuation){finish();emit({type:'done',id:event.id,text:'No safely resumable read was verified. Browser mutations are never replayed after interruption. Check the page, start a new chat and state only the remaining task.'});return}
     turn.local=true;turn.toolRunning=true;settling=true;
     try{
      await executor!.startTurn(false,event.text);executor!.selectLocalTab(continuation.tab);
      const result=await executor!.execute(continuation.call,turn.controller.signal);
      turn.controller.signal.throwIfAborted();
      if(current===turn){
       await recovery?.clear();connection.close();lostHistory=false;hasHistory=false;
       finish();emit({type:'done',id:event.id,text:'Resumed read only ('+result.status+'). '+result.observation.text.slice(0,20000)+' Original model history was not reconstructed; describe the remaining task.'});
      }
     }finally{settling=false}
     return;
    }
    if(!resumed&&lostHistory){finish();emit({type:'error',id:event.id,message:'No safely resumable task is available. Start a new chat after checking browser changes.'});return}
    const goal=resumed&&!resumed.blocked?resumed.goal:event.text;
    await executor!.startTurn(false,goal);
    if(resumed&&!resumed.blocked&&resumed.tab!==undefined)executor!.selectLocalTab(resumed.tab);
    const tabId=await executor!.chosenTab().catch(()=>undefined);
    turn.controller.signal.throwIfAborted();
    let navigationPrivate=false;
    if(tabId!==undefined)try{const url=(await browser.tabs.get(tabId)).url;navigationPrivate=!!url&&privateNavigationSurface(url)}catch{}
    if(navigationPrivate){turn.privateTask=true;await journal?.clear();await recovery?.clear();await clearPublicState()}
    if(!resumed&&windowId!==undefined&&!navigationPrivate){
     const privateRead=await preparePrivateCloudRead(goal,tabId,windowId,turn.controller.signal);
     if(privateRead){
      turn.controller.signal.throwIfAborted();
      if(privateRead.kind==='answer'){finish();emit({type:'done',id:turn.id,text:privateRead.text});return}
      // Separate read-only inference, no recovery journal, tool loop, or
      // on-device model. Recheck the exact allowed document at upload time.
      turn.privateRead=true;turn.privateVerify=privateRead.verify;
      emit({type:'state',message:'Analysing the permitted private page using cloud vision…'});
      await connection.connect();await assertOriginAllowed(PLANNER_ORIGIN);await privateRead.verify();
      turn.controller.signal.throwIfAborted();if(current!==turn)return;
      connection.send({type:'turn',id:turn.id,text:goal,mode:'private_read',context:privateRead.context});
      return;
     }
    }
    if(navigationPrivate&&/\b(?:read|unread|summari[sz]e|tell|which|what|check)\b/i.test(goal)&&!await privateCloudVisionEnabled()&&!/\b(?:open|go to|navigate|switch)\b/i.test(goal))throw Error('Enable private-page cloud vision in Website access to read this page.');
    if(!navigationPrivate&&await local!.handles(goal,tabId)){
     turn.controller.signal.throwIfAborted();await recovery?.markPending(turn.id,'private');turn.local=true;turn.toolRunning=true;settling=true;
     emit({type:'state',message:'Working locally…'});
     try{
      const text=await local!.respond(event.text,tabId,turn.controller.signal);
      turn.controller.signal.throwIfAborted();
      if(current===turn){await recovery?.clear();finish();emit({type:'done',id:event.id,text})}
     }finally{settling=false}
     return;
    }
    // The only reasoning provider is the authenticated backend. Local browser
    // operations are deterministic and never fall back to an on-device model.
    if(!turn.privateTask){await recovery?.markPending(turn.id);if(!resumed)await journal?.start(turn.id,goal)}
    await connection.connect();
    turn.controller.signal.throwIfAborted();
    let context=await executor!.initialObservation();
    if(context?.private){turn.privateTask=true;await journal?.clear();await recovery?.clear();await clearPublicState();await executor!.verifyPrivateEvidence(turn.controller.signal)}
    if(recoveredContext&&!context?.private){context={text:(recoveredContext+'\nFresh observation:\n'+(context?.text??'Unavailable')).slice(0,36000),...(context?.image?{image:context.image}:{})};recoveredContext=undefined}
    if(resumed&&!resumed.blocked&&!context?.private)context={text:(resumed.context+'\nFresh observation:\n'+(context?.text??'Unavailable')).slice(0,36000),...(context?.image?{image:context.image}:{})};
    turn.controller.signal.throwIfAborted();
    if(current!==turn)return;
    await assertOriginAllowed(PLANNER_ORIGIN);
    turn.controller.signal.throwIfAborted();
    connection.send({type:'turn',id:turn.id,text:goal,...(context?{context}:{})});
    emit({type:'state',message:'Thinking…'});
   }catch(error){
    if(current!==turn)return;
    finish();emit({type:'error',id:turn.id,message:error instanceof Error?error.message.slice(0,500):'Conversation unavailable.'});
   }finally{starting--}
  })();
 }
 port.onMessage.addListener(handle);
}
