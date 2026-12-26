import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {CONVERSATION_PORT,registerConversationRuntime,type PanelEvent,type PanelInput} from './conversation-runtime';
import type {ClientEvent,ServerEvent} from '@browser-assistant/shared';

const fixture=vi.hoisted(()=>({observe:vi.fn(),access:vi.fn()}));
vi.mock('./cloud-account',()=>({plannerHeaders:async()=>({Authorization:'Bearer '+'a'.repeat(43)})}));
vi.mock('./blocked-origins',()=>({assertOriginAllowed:fixture.access}));
vi.mock('./conversation-executor',()=>({ConversationExecutor:class{
 async startTurn(){}
 async chosenTab(){return 5}
 async initialObservation(){return fixture.observe()}
 resetTarget(){}
 resetConversation(){}
 async execute(){return {id:'tool1',status:'ok',observation:{text:'Verified'}}}
}}));

const origin='chrome-extension://'+'a'.repeat(32);
type Listener<T>={addListener:(listener:(value:T)=>void)=>void};
class MockSocket{
 static OPEN=1;static instances:MockSocket[]=[];
 readyState=0;sent:ClientEvent[]=[];
 onopen?:()=>void;onclose?:()=>void;onmessage?:(event:{data:string})=>void;onerror?:()=>void;
 constructor(){MockSocket.instances.push(this);queueMicrotask(()=>{this.readyState=1;this.onopen?.()})}
 send(raw:string){const event=JSON.parse(raw) as ClientEvent;this.sent.push(event);if(event.type==='auth')this.receive({type:'ready',version:2})}
 receive(event:ServerEvent){queueMicrotask(()=>this.onmessage?.({data:JSON.stringify(event)}))}
 close(){this.readyState=3;this.onclose?.()}
}
class Port{
 name=CONVERSATION_PORT;sender={id:'a'.repeat(32),url:origin+'/sidepanel.html'};events:PanelEvent[]=[];
 private message?:(event:PanelInput)=>void;private close?:()=>void;
 onMessage:Listener<PanelInput>={addListener:listener=>{this.message=listener}};
 onDisconnect={addListener:(listener:()=>void)=>{this.close=listener}};
 disconnected=false;
 postMessage(event:PanelEvent){this.events.push(event)}
 disconnect(){this.disconnected=true;this.close?.()}
 send(event:PanelInput){this.message?.(event)}
}
let accept:(port:Port)=>void;
let ports:Port[]=[];
beforeEach(()=>{
 MockSocket.instances=[];ports=[];fixture.observe.mockReset().mockResolvedValue({text:'Public fixture'});fixture.access.mockReset().mockResolvedValue(undefined);
 vi.stubGlobal('WebSocket',MockSocket);
 vi.stubGlobal('browser',{
  runtime:{id:'a'.repeat(32),getURL:(path:string)=>origin+path,onConnect:{addListener:(listener:typeof accept)=>{accept=listener}}},
  windows:{get:async()=>({incognito:false})},
 });
 registerConversationRuntime(Promise.resolve(true));
});
afterEach(()=>{for(const port of ports)port.disconnect();vi.unstubAllGlobals()});
async function connect(){
 const port=new Port();ports.push(port);accept(port);port.send({type:'init',windowId:1});
 await vi.waitFor(()=>expect(port.events).toContainEqual({type:'state',message:'Ready'}));return port;
}
describe('single conversational runtime',()=>{
 it('uses the same authenticated socket for a browser request and conversational follow-up',async()=>{
  const port=await connect(),first=crypto.randomUUID(),second=crypto.randomUUID();
  port.send({type:'turn',id:first,text:'Inspect the page'});
  await vi.waitFor(()=>expect(MockSocket.instances[0]?.sent).toContainEqual({type:'turn',id:first,text:'Inspect the page',context:{text:'Public fixture'}}));
  const socket=MockSocket.instances[0];
  socket.receive({type:'tool',id:first,call:{id:'tool1',name:'observe',args:{}}});
  await vi.waitFor(()=>expect(socket.sent).toContainEqual({type:'result',id:first,result:{id:'tool1',status:'ok',observation:{text:'Verified'}}}));
  socket.receive({type:'done',id:first,text:'I inspected it.'});
  await vi.waitFor(()=>expect(port.events).toContainEqual({type:'done',id:first,text:'I inspected it.'}));
  port.send({type:'turn',id:second,text:'What did you find?'});
  await vi.waitFor(()=>expect(socket.sent).toContainEqual({type:'turn',id:second,text:'What did you find?',context:{text:'Public fixture'}}));
  expect(MockSocket.instances).toHaveLength(1);
 });
 it('uses the same cloud tool loop for allowed account content',async()=>{
  const context={text:'Private fixture row'};
  fixture.observe.mockResolvedValueOnce(context);
  const port=await connect(),id=crypto.randomUUID();
  port.send({type:'turn',id,text:'Read my notifications'});
  await vi.waitFor(()=>expect(MockSocket.instances[0]?.sent).toContainEqual({type:'turn',id,text:'Read my notifications',context}));
  MockSocket.instances[0].receive({type:'tool',id,call:{id:'tool1',name:'observe',args:{}}});
  await vi.waitFor(()=>expect(MockSocket.instances[0]?.sent).toContainEqual({type:'result',id,result:{id:'tool1',status:'ok',observation:{text:'Verified'}}}));
  MockSocket.instances[0].receive({type:'done',id,text:'Fixture notification read.'});
  await vi.waitFor(()=>expect(port.events).toContainEqual({type:'done',id,text:'Fixture notification read.'}));
 });
 it('does not forward an observation when the backend origin is blocked',async()=>{
  fixture.access.mockRejectedValue(Error('Website blocked'));
  const port=await connect(),id=crypto.randomUUID();port.send({type:'turn',id,text:'Read notifications'});
  await vi.waitFor(()=>expect(port.events).toContainEqual({type:'error',id,message:'Website blocked'}));
  expect(MockSocket.instances.flatMap(s=>s.sent).filter(e=>e.type==='turn')).toEqual([]);
 });
 it('passes a requested inbox read to the cloud, not a local keyword handler',async()=>{
  const port=await connect(),id=crypto.randomUUID();
  port.send({type:'turn',id,text:'Read my private email inbox'});
  await vi.waitFor(()=>expect(MockSocket.instances[0]?.sent).toContainEqual({type:'turn',id,text:'Read my private email inbox',context:{text:'Public fixture'}}));
 });
 it('accepts idle panel heartbeats without opening a socket or creating a turn',async()=>{
  const port=await connect();
  for(let i=0;i<4;i++)port.send({type:'keepalive'});
  expect(port.events).toEqual([{type:'state',message:'Ready'}]);
  expect(MockSocket.instances).toHaveLength(0);
  port.disconnect();
  const reconnected=await connect();
  const id=crypto.randomUUID();
  reconnected.send({type:'turn',id,text:'Inspect the page'});
  await vi.waitFor(()=>expect(MockSocket.instances[0]?.sent.filter(e=>e.type==='turn')).toEqual([
   {type:'turn',id,text:'Inspect the page',context:{text:'Public fixture'}},
  ]));
 });
 it('does not replay or silently resume an interrupted conversation after reconnect',async()=>{
  const port=await connect(),first=crypto.randomUUID();
  port.send({type:'turn',id:first,text:'Inspect the page'});
  await vi.waitFor(()=>expect(MockSocket.instances[0]?.sent.some(e=>e.type==='turn')).toBe(true));
  port.disconnect();
  const next=new Port();ports.push(next);accept(next);
  next.send({type:'init',windowId:1,interrupted:true});
  await vi.waitFor(()=>expect(next.events).toContainEqual({type:'state',message:expect.stringContaining('Conversation context interrupted')}));
  next.send({type:'keepalive'});
  const followup=crypto.randomUUID();
  next.send({type:'turn',id:followup,text:'What did you find?'});
  await vi.waitFor(()=>expect(MockSocket.instances[1]?.sent).toContainEqual({type:'turn',id:followup,text:'What did you find?',context:{text:'Public fixture'}}));
  expect(MockSocket.instances[1].sent.filter(e=>e.type==='turn')).toHaveLength(1);

 });
 it('does not accept an old port or an untrusted page as a conversation host',()=>{
  const legacy=new Port();legacy.name='assistant.command';accept(legacy);
  legacy.send({type:'init',windowId:1});expect(legacy.events).toHaveLength(0);
  const untrusted=new Port();untrusted.sender.url='https://example.org/';accept(untrusted);expect(untrusted.disconnected).toBe(true);
  expect(MockSocket.instances).toHaveLength(0);
 });
});

it('acknowledges a newer task and does not let the former turn complete it',async()=>{
 const port=await connect(),first=crypto.randomUUID(),second=crypto.randomUUID();
 port.send({type:'turn',id:first,text:'Search YouTube for chai aur code'});
 await vi.waitFor(()=>expect(MockSocket.instances[0]?.sent.some(e=>e.type==='turn'&&e.id===first)).toBe(true));
 port.send({type:'turn',id:second,text:'No, search Google for agents-kart'});
 await vi.waitFor(()=>expect(MockSocket.instances.flatMap(s=>s.sent).some(e=>e.type==='turn'&&e.id===second&&e.text==='No, search Google for agents-kart')).toBe(true));
 expect(port.events).toContainEqual({type:'cancelled',id:first});
 MockSocket.instances[0].receive({type:'done',id:first,text:'Old task'});
 await new Promise(r=>setTimeout(r,30));
 expect(port.events).not.toContainEqual({type:'done',id:first,text:'Old task'});
});
