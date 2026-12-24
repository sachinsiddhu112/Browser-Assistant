import type {Worker} from '@playwright/test';
import type {ClientEvent,ServerEvent} from '../../packages/shared/src/conversation';

// Test-only WebSocket peer. All browser effects still use the production
// extension background executor; no provider or network credentials required.
export async function installConversationFixture(worker:Worker,options:{answer?:string;pageContext?:boolean;vision?:boolean}={}){
 await worker.evaluate(async options=>{
  await chrome.storage.local.set({'assistant.conversationPageContext':options.pageContext??true,'assistant.conversationVisionContext':options.vision??false});
  const fixture={sent:[] as ClientEvent[],socket:undefined as undefined|{receive:(event:ServerEvent)=>void},connections:0};
  (globalThis as any).conversationFixture=fixture;
  class MockSocket{
   static OPEN=1;readyState=0;onopen?:()=>void;onmessage?:(event:{data:string})=>void;onclose?:()=>void;onerror?:()=>void;
   constructor(){fixture.connections++;fixture.socket=this;setTimeout(()=>{this.readyState=1;this.onopen?.()},0)}
   send(raw:string){
    const event=JSON.parse(raw) as ClientEvent;fixture.sent.push(event);
    if(event.type==='auth')this.receive({type:'ready',version:2});
    if(event.type==='ping')this.receive({type:'pong'});
    if(event.type==='turn'&&options.answer){
     this.receive({type:'delta',id:event.id,text:options.answer});
     this.receive({type:'done',id:event.id,text:options.answer});
    }
   }
   receive(event:ServerEvent){setTimeout(()=>this.onmessage?.({data:JSON.stringify(event)}),0)}
   close(){this.readyState=3;this.onclose?.()}
  }
  Object.defineProperty(globalThis,'WebSocket',{configurable:true,value:MockSocket});
 },options);
 return {
  events:()=>worker.evaluate(()=>(globalThis as any).conversationFixture.sent as ClientEvent[]),
  send:(event:ServerEvent)=>worker.evaluate(event=>(globalThis as any).conversationFixture.socket.receive(event),event),
  connections:()=>worker.evaluate(()=>(globalThis as any).conversationFixture.connections as number),
 };
}
