import type {Server} from 'node:http';
import {randomUUID} from 'node:crypto';
import {WebSocket,WebSocketServer} from 'ws';
import {accountUsage,accountsEnabled,reserveCloudCall} from './accounts';
import {plannerClientIp} from './planner-budget';
import {clientEvent,CONVERSATION_PATH,CONVERSATION_VERSION,MAX_FRAME_BYTES,MAX_STEPS,MAX_EXECUTION_MS,type ServerEvent,type ToolCall} from './conversation.generated';
import {TaskOrchestrator} from './conversation-orchestrator';
import {observationMessage,streamConversation,ProviderFailure,type ProviderItem} from './conversation-provider';

type Turn={id:string;goal:string;privateRead:boolean;privateSeen:boolean;plan:TaskOrchestrator;waitingCall?:ToolCall;retries:number;controller:AbortController;input:ProviderItem[];steps:number;admitted:number;waiting?:string;seen:Set<string>};
const activeAccounts=new Set<string>();
const MAX_CONNECTIONS=100;
export function installConversationSocket(server:Server){
 const wss=new WebSocketServer({noServer:true,maxPayload:MAX_FRAME_BYTES,perMessageDeflate:false});
 server.on('upgrade',(request,socket,head)=>{
  if(request.url!==CONVERSATION_PATH){socket.destroy();return}
  const origin=process.env.PLANNER_EXTENSION_ORIGIN;
  if(!accountsEnabled()||!origin||request.headers.origin!==origin||wss.clients.size>=MAX_CONNECTIONS){
   socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
  }
  const ip=plannerClientIp(request.headers,request.socket.remoteAddress,!!process.env.RAILWAY_ENVIRONMENT_ID);
  if(!ip){socket.destroy();return}
  wss.handleUpgrade(request,socket,head,ws=>serve(ws,ip));
 });
 server.on('close',()=>{for(const ws of wss.clients)ws.terminate();wss.close()});
 return wss;
}

function serve(ws:WebSocket,ip:string){
 let token:string|undefined,accountId:string|undefined,authenticating=false,turn:Turn|undefined;
 let history:ProviderItem[][]=[];
 const recentTurns=new Set<string>();
 let lastSeen=Date.now(),turnStarted=0;
 const send=(event:ServerEvent)=>{if(ws.readyState===WebSocket.OPEN){
  if(ws.bufferedAmount>2_000_000){ws.close(1013,'Slow client');return}
  ws.send(JSON.stringify(event));
 }};
 const clear=(value:Turn)=>{if(turn!==value)return;turn=undefined;if(accountId)activeAccounts.delete(accountId)};
 const fail=(value:Turn)=>{if(turn!==value)return;clear(value);send({type:'error',id:value.id,message:'The conversation could not finish. Check any browser changes before trying again.'})};
 const partial=(value:Turn,reason:Extract<ServerEvent,{type:'partial'}>['reason'],resetAt?:string)=>{
  if(turn!==value)return;
  console.info(JSON.stringify({event:'conversation_partial',reason,admittedCalls:value.admitted}));
  value.controller.abort();clear(value);
  const summary=value.privateSeen?undefined:value.plan.summary();
  if(!value.privateSeen&&summary){history.push([{role:'user',content:value.goal},{role:'assistant',content:('Partial execution evidence: '+summary).slice(0,12000)}]);history=history.slice(-8)}
  send({type:'partial',id:value.id,reason,calls:value.admitted,...(resetAt?{resetAt}:{}),...(summary?{summary}:{})});
 };
 const timer=setInterval(()=>{
  if(Date.now()-lastSeen>(token?65_000:10_000)){ws.terminate();return}
  if(turn&&Date.now()-turnStarted>MAX_EXECUTION_MS){
   // Never terminate a still-dispatched browser operation as if it completed.
   partial(turn,'EXECUTION_TIMEOUT');
  }
 },5000);
 ws.on('error',()=>ws.terminate());
 ws.on('close',(code)=>{clearInterval(timer);if(turn){console.info(JSON.stringify({event:'conversation_interrupted',closeCode:code,admittedCalls:turn.admitted}));turn.controller.abort();clear(turn)}});
 async function infer(value:Turn){
  try{
   if(turn!==value)return;
   value.controller.signal.throwIfAborted();
   if(value.steps>=MAX_STEPS){partial(value,'TASK_LIMIT_REACHED');return}
   value.steps++;
   const account=await accountUsage('Bearer '+token);
   if(account.account_id!==accountId)throw new Error('Account changed');
   const reservation=await reserveCloudCall(account.account_id,randomUUID(),{goal:value.goal,turn:value.id,step:value.steps},ip,value.id);
   if(reservation.status!=='ok'){
    const reasons={task:'TASK_LIMIT_REACHED',daily:'DAILY_QUOTA_EXHAUSTED',global:'GLOBAL_LIMIT_REACHED',burst:'ACCOUNT_RATE_LIMITED',duplicate:'DUPLICATE_REQUEST',conflict:'DUPLICATE_REQUEST'} as const;
    partial(value,reasons[reservation.status],reservation.status==='daily'||reservation.status==='global'?reservation.resets_at:undefined);
    return;
   }
   value.admitted++;
   value.controller.signal.throwIfAborted();
   send({type:'segment',id:value.id});
   const reply=await streamConversation([...(value.privateSeen?[]:history.flat()),...compactInput(value.input)],value.controller.signal,delta=>{
    if(turn===value&&!value.plan.pending.length&&!value.privateSeen)send({type:'delta',id:value.id,text:delta});
   },fetch,value.privateRead);
   if(turn!==value)return;
   value.retries=0;value.input.push(...reply.output);
   if(reply.invalidCall){
    value.input.push({type:'function_call_output',call_id:reply.invalidCall.id,output:reply.invalidCall.error});
    await infer(value);return;
   }
   if(reply.call){
    if(value.seen.has(reply.call.id))throw new Error('Duplicate tool call');
    value.seen.add(reply.call.id);
    const invalid=value.plan.validate(reply.call);
    if(invalid){value.input.push({type:'function_call_output',call_id:reply.call.id,output:invalid});await infer(value);return}
    value.waiting=reply.call.id;value.waitingCall=reply.call;
    send({type:'tool',id:value.id,call:reply.call});return;
   }
   if(!reply.text)throw new ProviderFailure('PROVIDER_INVALID_RESPONSE',true);
   if(value.plan.pending.length){
    const continuation=value.plan.continuation();
    if(continuation){value.input.push({role:'user',content:continuation});await infer(value);return}
    partial(value,'UNFINISHED_OBJECTIVES');return;
   }
   if(value.plan.blocked.length){partial(value,'UNFINISHED_OBJECTIVES');return}
   // Keep only bounded conversational text across turns. Browser snapshots and
   // images are ephemeral and must be refreshed; no raw page history is stored.
   if(!value.privateSeen)history.push([{role:'user',content:value.goal},{role:'assistant',content:reply.text.slice(0,12000)}]);
   history=history.slice(-8);
   clear(value);send({type:'done',id:value.id,text:reply.text,...(value.plan.planned?{completedPlan:true as const}:{})});
  }catch(error){
   if(turn!==value)return;
   if(error instanceof ProviderFailure){
    console.info(JSON.stringify({event:'conversation_provider_failure',reason:error.reason,retryable:error.retryable}));
    if(error.retryable&&value.retries++<2&&value.steps<MAX_STEPS&&!value.controller.signal.aborted){
     await new Promise(r=>setTimeout(r,500*value.retries));await infer(value);return;
    }
    partial(value,error.reason);return;
   }
   if(value.admitted>0)partial(value,'PROVIDER_UNAVAILABLE');else fail(value)
  }
 }
 ws.on('message',(raw,binary)=>{
  lastSeen=Date.now();
  if(binary){ws.close(1003,'Expected JSON');return}
  let parsed;
  try{parsed=clientEvent.safeParse(JSON.parse(raw.toString()))}catch{ws.close(1007,'Invalid JSON');return}
  if(!parsed.success){ws.close(1008,'Invalid event');return}
  const event=parsed.data;
  if(!token){
   if(event.type!=='auth'||authenticating){ws.close(1008,'Authentication required');return}
   authenticating=true;
   void accountUsage('Bearer '+event.token).then(account=>{
    if(ws.readyState!==WebSocket.OPEN)return;
    token=event.token;accountId=account.account_id;
    send({type:'ready',version:CONVERSATION_VERSION});
   }).catch(()=>ws.close(1008,'Sign in required'));
   return;
  }
  if(event.type==='ping'){send({type:'pong'});return}
  if(event.type==='reset'&&!turn){history=[];recentTurns.clear();send({type:'reset'});return}
  if(event.type==='cancel'){
   if(turn?.id===event.id){const old=turn;old.controller.abort();clear(old);send({type:'cancelled',id:event.id})}
   return;
  }
  if(event.type==='turn'){
   if(event.mode==='private_read'&&!event.context){send({type:'error',id:event.id,message:'Private read requires fresh authorized page evidence.'});return}
   if(turn||!accountId||activeAccounts.has(accountId)||recentTurns.has(event.id)){
    send({type:'error',id:event.id,message:'Another turn is running or this turn was already submitted.'});return;
   }
   if(recentTurns.size>=100){ws.close(1008,'Start a new conversation');return}
   recentTurns.add(event.id);activeAccounts.add(accountId);turnStarted=Date.now();
   turn={id:event.id,goal:event.text,privateRead:event.mode==='private_read',privateSeen:event.mode==='private_read'||event.context?.private===true,plan:new TaskOrchestrator(),retries:0,steps:0,admitted:0,controller:new AbortController(),seen:new Set(),
    input:[{role:'user',content:event.text},...(event.context?[observationMessage(event.context)]:[])]};
   void infer(turn);return;
  }
  if(event.type==='result'&&turn?.id===event.id&&turn.waiting===event.result.id){
   const current=turn;current.waiting=undefined;
   if(event.result.observation.private)current.privateSeen=true;
   if(current.waitingCall){
    current.plan.record(current.waitingCall,event.result);
    if(event.result.status==='ok')current.plan.complete(current.waitingCall);
    current.waitingCall=undefined;
   }
   current.input.push({type:'function_call_output',call_id:event.result.id,output:JSON.stringify({id:event.result.id,status:event.result.status,text:event.result.observation.text,objectives:current.plan.state(),...(event.result.reconciled?{reconciled:event.result.reconciled}:{})})});
   if(event.result.observation.image)current.input.push(observationMessage({text:'Screenshot corresponding to the preceding tool result.',image:event.result.observation.image}));
   void infer(current);return;
  }
  if(event.type==='result'&&recentTurns.has(event.id)&&turn?.id!==event.id)return;
  ws.close(1008,'Unexpected conversation event');
 });
}

// Older images are never needed for new coordinate actions. Keep call/output pairing
// and bounded extracted tool evidence; latest observations retain full detail.
export function compactInput(input:ProviderItem[]):ProviderItem[]{
 return input.map((item,i)=>{
  if(i>=input.length-8)return item;
  if(Array.isArray(item.content))return {...item,content:item.content.filter((p:any)=>p.type!=='input_image')};
  if(item.type==='function_call_output'&&typeof item.output==='string'&&item.output.length>12000)return {...item,output:item.output.slice(0,12000)+' [older observation shortened; refresh if needed]'};
  return item;
 });
}
