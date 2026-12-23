import {z} from 'zod';
import {CONVERSATION_PATH,CONVERSATION_VERSION,serverEvent,clientEvent,type ClientEvent,type ServerEvent} from '@browser-assistant/shared';
import {PLANNER_ORIGIN} from './cloud-config';
import {plannerHeaders} from './cloud-account';
import {assertOriginAllowed} from './blocked-origins';
import {LocalConversation} from './conversation-local';
import {ConversationExecutor,type Review} from './conversation-executor';

export const CONVERSATION_PORT='assistant.conversation.v1';
const panelInput=z.discriminatedUnion('type',[
 z.object({type:z.literal('init'),windowId:z.number().int().nonnegative()}).strict(),
 z.object({type:z.literal('turn'),id:z.string().uuid(),text:z.string().min(1).max(4000)}).strict(),
 z.object({type:z.literal('cancel')}).strict(),
 z.object({type:z.literal('reset')}).strict(),
 z.object({type:z.literal('current_tab')}).strict(),
 z.object({type:z.literal('review'),id:z.string().min(1).max(160),allow:z.boolean()}).strict(),
]);
export type PanelInput=z.infer<typeof panelInput>;
export type PanelEvent=ServerEvent|{type:'review';review:Review}|{type:'review_closed'}|{type:'state';message:string}|{type:'disconnected';active:boolean};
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
 let current:{id:string;controller:AbortController;toolRunning:boolean;local?:boolean}|undefined;
 let pending:{review:Review;resolve:(allow:boolean)=>void}|undefined;
 let lostHistory=false,hasHistory=false,settling=false;
 const emit=(event:PanelEvent)=>{if(!closed)try{port.postMessage(event)}catch{close()}};
 function finish(){
  if(pending){const old=pending;pending=undefined;old.resolve(false);emit({type:'review_closed'})}
  current=undefined;
 }
 function close(){
  if(closed)return;closed=true;current?.controller.abort();finish();connection.close();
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
  if(event.type==='tool'){
   if(turn.toolRunning){turn.controller.abort();finish();connection.close();emit({type:'error',id:turn.id,message:'Unexpected parallel browser operations. Check any changes before retrying.'});return}
   turn.toolRunning=true;settling=true;emit({type:'segment',id:turn.id});emit({type:'state',message:'Browser operation: '+event.call.name});
   void executor!.execute(event.call,turn.controller.signal).then(async result=>{
    if(current!==turn||turn.controller.signal.aborted)return;
    await assertOriginAllowed(PLANNER_ORIGIN);
    if(current!==turn||turn.controller.signal.aborted)return;
    turn.toolRunning=false;
    connection.send({type:'result',id:turn.id,result});
   }).catch(()=>{
    if(current===turn){turn.controller.abort();finish();connection.close();lostHistory=true;emit({type:'error',id:turn.id,message:'Browser operation interrupted. Check the page before retrying.'})}
   }).finally(()=>{settling=false});
   return;
  }
  if(event.type==='done'){hasHistory=true;finish()}
  if(event.type==='error'||event.type==='cancelled'){turn.controller.abort();finish()}
  emit(event);
 },()=>{
  if(current?.local){lostHistory=hasHistory;return}
  const active=!!current;current?.controller.abort();finish();
  lostHistory=hasHistory||active;
  emit({type:'disconnected',active});
 });
 port.onDisconnect.addListener(close);
 port.onMessage.addListener(raw=>{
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
    executor=new ConversationExecutor(windowId,approve);local=new LocalConversation(windowId,approve,id=>executor!.selectLocalTab(id));
    emit({type:'state',message:'Ready'});
   }).catch(()=>{emit({type:'state',message:'Conversation could not start in this window.'});port.disconnect()});
   return;
  }
  if(!executor)return;
  if(event.type==='review'&&pending?.review.id===event.id){pending.resolve(event.allow);return}
  if(event.type==='current_tab'&&!current){executor.resetTarget();emit({type:'state',message:'Current tab selected for the next turn'});return}
  if(event.type==='reset'&&settling){emit({type:'state',message:'A cancelled operation is still settling. Please wait before resetting.'});return}
  if(event.type==='reset'&&!current&&!settling){
   executor.resetConversation();local?.reset();lostHistory=false;hasHistory=false;connection.close();emit({type:'reset'});return;
  }
  if(event.type==='cancel'&&current){
   const old=current;old.controller.abort();
   if(old.toolRunning){if(!old.local){lostHistory=true;connection.close();}finish();emit({type:'cancelled',id:old.id});return}
   try{connection.send({type:'cancel',id:old.id})}catch{/* Connection may have been interrupted. */}
   finish();emit({type:'cancelled',id:old.id});return;
  }
  if(event.type!=='turn'||current)return;
  if(settling){emit({type:'error',id:event.id,message:'A cancelled operation is still settling. Check the page and wait before submitting another turn.'});return}
  if(lostHistory){emit({type:'error',id:event.id,message:'Connection was interrupted and its conversation context was lost. Start a new chat before continuing; verify any browser changes first.'});return}
  const turn={id:event.id,controller:new AbortController(),toolRunning:false,local:false};
  current=turn;
  emit({type:'state',message:'Connecting and reading permitted browser context…'});
  void (async()=>{
   try{
    await executor!.startTurn();
    const tabId=await executor!.chosenTab().catch(()=>undefined);
    turn.controller.signal.throwIfAborted();
    if(await local!.handles(event.text,tabId)){
     turn.controller.signal.throwIfAborted();turn.local=true;turn.toolRunning=true;settling=true;
     emit({type:'state',message:'Working locally…'});
     try{
      const text=await local!.run(event.text,tabId,turn.controller.signal);
      turn.controller.signal.throwIfAborted();
      if(current===turn){finish();emit({type:'done',id:event.id,text})}
     }finally{settling=false}
     return;
    }
    await connection.connect();
    turn.controller.signal.throwIfAborted();
    const context=await executor!.initialObservation();
    turn.controller.signal.throwIfAborted();
    if(current!==turn)return;
    await assertOriginAllowed(PLANNER_ORIGIN);
    turn.controller.signal.throwIfAborted();
    connection.send({type:'turn',id:turn.id,text:event.text,...(context?{context}:{})});
    emit({type:'state',message:'Thinking…'});
   }catch(error){
    if(current!==turn)return;
    finish();emit({type:'error',id:turn.id,message:error instanceof Error?error.message.slice(0,500):'Conversation unavailable.'});
   }
  })();
 });
}
