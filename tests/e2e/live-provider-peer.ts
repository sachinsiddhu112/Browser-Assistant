// Isolated, test-only account RPC adapter. All model traffic goes through the
// production socket and Responses streaming implementation; no production DB,
// account, or Railway service is used. Never log model inputs or outputs.
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {readFileSync,writeFileSync} from 'node:fs';
import type {Worker} from '@playwright/test';
import type {ClientEvent,ServerEvent} from '../../packages/shared/src/conversation';
const requireBackend=createRequire(resolve('apps/backend/package.json'));
const {installConversationSocket}=requireBackend('./dist/conversation-socket.js') as typeof import('../../apps/backend/src/conversation-socket');
const {readEvents}=requireBackend('./dist/conversation-provider.js') as typeof import('../../apps/backend/src/conversation-provider');
type ProviderMeasurement={ms:number;requestBytes:number;status:number;firstTextMs?:number;inputTokens?:number;outputTokens?:number};
let totalProviderCalls=0;
export async function installLiveProviderPeer(worker:Worker,options:{fixtureProvider?:true}={}){
 if(!options.fixtureProvider&&(!process.env.OPENAI_API_KEY||!process.env.OPENAI_MODEL))throw Error('Live provider credentials are not configured');
 const originalFetch=globalThis.fetch, measurements:ProviderMeasurement[]=[];
 const origin='chrome-extension://'+new URL(worker.url()).host;
 const env={PLANNER_ACCOUNT_MODE:'true',PLANNER_EXTENSION_ORIGIN:origin,ACCOUNT_PUBLIC_ORIGIN:'https://fixture.invalid',
  GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',ACCOUNT_STATE_SECRET:'x'.repeat(32),
  SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',PLANNER_DAILY_CALL_CAP:'1000'};
 if(options.fixtureProvider)Object.assign(env,{OPENAI_API_KEY:'fixture-only',OPENAI_MODEL:'fixture-only'});
 const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
 Object.assign(process.env,env);
 globalThis.fetch=async(input,init)=>{
  const url=String(input);
  if(url==='https://fixture.invalid/rest/v1/rpc/ba_account_usage')return Response.json({account_id:'isolated-fixture',remaining:100,resets_at:'2030-01-01'});
  if(url==='https://fixture.invalid/rest/v1/rpc/ba_reserve_cloud_call')return Response.json({status:'ok',remaining:99,resets_at:'2030-01-01'});
  if(url!=='https://api.openai.com/v1/responses')throw Error('Unexpected backend network access');
  if(options.fixtureProvider){
   const body=JSON.parse(String(init?.body));
   if(!body.input.some((item:Record<string,unknown>)=>item.type==='function_call_output')){
    const call={type:'function_call',call_id:'native-socket-observe',name:'observe',arguments:'{}'};
    return new Response('data: '+JSON.stringify({type:'response.completed',response:{status:'completed',output:[call]}})+'\n\n',{headers:{'Content-Type':'text/event-stream'}});
   }
   const text='Verified native socket browser observation.';
   return new Response('data: '+JSON.stringify({type:'response.output_text.delta',delta:text})+'\n\ndata: '+JSON.stringify({type:'response.completed',response:{status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]}})+'\n\n',{headers:{'Content-Type':'text/event-stream'}});
  }
  const budgetFile=process.env.LIVE_BENCHMARK_BUDGET_FILE;
  if(budgetFile){let count=0;try{count=Number(readFileSync(budgetFile,'utf8'))}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
   totalProviderCalls=count;
  }
  if(++totalProviderCalls>Number(process.env.LIVE_BENCHMARK_MAX_CALLS??160))throw Error('Live benchmark provider call budget exhausted');
  if(budgetFile)writeFileSync(budgetFile,String(totalProviderCalls),{mode:0o600});
  const start=performance.now();
  const m:ProviderMeasurement={ms:0,requestBytes:Buffer.byteLength(String(init?.body??'')),status:0};
  measurements.push(m);
  try{
   const response=await originalFetch(input,init);m.status=response.status;
   if(response.ok&&response.body){
    // Observe a copy concurrently: timing and token counts only, no content retained.
    const copy=response.clone();
    void(async()=>{
     try{for await(const event of readEvents(copy.body!)){
      if(event.type==='response.output_text.delta'&&m.firstTextMs===undefined)m.firstTextMs=Math.round(performance.now()-start);
      if(event.type==='response.completed'){
       const u=(event.response as {usage?:{input_tokens?:number;output_tokens?:number}}|undefined)?.usage;
       if(typeof u?.input_tokens==='number')m.inputTokens=u.input_tokens;
       if(typeof u?.output_tokens==='number')m.outputTokens=u.output_tokens;
      }
     }}catch{/* Provider socket independently verifies completion. */}finally{m.ms=Math.round(performance.now()-start)}
    })();
   }else m.ms=Math.round(performance.now()-start);
   return response;
  }catch(e){m.ms=Math.round(performance.now()-start);throw e}
 };
 const server=createServer();const sockets=installConversationSocket(server);
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();if(!address||typeof address==='string')throw Error('Loopback socket unavailable');
 const url='ws://127.0.0.1:'+address.port+'/conversation/v2';
 try{
  await worker.evaluate(url=>{
   const native=globalThis.WebSocket;
   const sent:ClientEvent[]=[],received:ServerEvent[]=[];
   (globalThis as any).liveBenchmarkEvents={sent,received};
   class LoopbackSocket extends native{
    constructor(_url:string|URL){super(url);this.addEventListener('message',event=>received.push(JSON.parse(String(event.data))))}
    send(data:string|ArrayBufferLike|Blob|ArrayBufferView){if(typeof data==='string')sent.push(JSON.parse(data));super.send(data)}
   }
   Object.defineProperty(globalThis,'WebSocket',{configurable:true,value:LoopbackSocket});
  },url);
  await worker.evaluate(async()=>chrome.storage.local.set({'assistant.conversationPageContext':true,'assistant.conversationVisionContext':true}));
 }catch(e){for(const ws of sockets.clients)ws.terminate();await new Promise<void>(r=>server.close(()=>r()));globalThis.fetch=originalFetch;for(const [k,v] of Object.entries(previous))v===undefined?delete process.env[k]:process.env[k]=v;throw e}
 return {
  events:()=>worker.evaluate(()=>(globalThis as any).liveBenchmarkEvents as {sent:ClientEvent[];received:ServerEvent[]}),
  measurements,
  close:async()=>{for(const ws of sockets.clients)ws.terminate();await new Promise<void>(r=>server.close(()=>r()));globalThis.fetch=originalFetch;for(const [k,v] of Object.entries(previous))v===undefined?delete process.env[k]:process.env[k]=v},
 };
}
