import {test} from 'node:test';
import * as assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {WebSocket} from 'ws';
import {readEvents,streamConversation} from './conversation-provider';
import {installConversationSocket} from './conversation-socket';
import {CONVERSATION_VERSION,CONVERSATION_PATH,serverEvent} from './conversation.generated';

const event=(value:unknown)=>'data: '+JSON.stringify(value)+'\r\n\r\n';
const sse=(output:unknown[],deltas:string[]=[])=>new Response(deltas.map(delta=>event({type:'response.output_text.delta',delta})).join('')+
 event({type:'response.completed',response:{status:'completed',output}}),{headers:{'Content-Type':'text/event-stream'}});
const answer=(text:string)=>[{type:'message',role:'assistant',content:[{type:'output_text',text}]}];

test('SSE parser handles split UTF-8 and event boundaries',async()=>{
 const bytes=new TextEncoder().encode(event({type:'response.output_text.delta',delta:'नमस्ते'})+event({type:'response.completed'}));
 const stream=new ReadableStream<Uint8Array>({start(controller){for(let i=0;i<bytes.length;i+=3)controller.enqueue(bytes.slice(i,i+3));controller.close()}});
 const values=[];for await(const item of readEvents(stream))values.push(item);
 assert.equal(values[0].delta,'नमस्ते');assert.equal(values.length,2);
});

test('provider streams text and safely recovers malformed tool arguments',async()=>{
 process.env.OPENAI_API_KEY='test-key';process.env.OPENAI_MODEL='test-model';
 const chunks:string[]=[];
 const response=await streamConversation([{role:'user',content:'hello'}],new AbortController().signal,delta=>chunks.push(delta),
  async()=>sse(answer('Hello there.'),['Hello ','there.']));
 assert.deepEqual(chunks,['Hello ','there.']);assert.equal(response.text,'Hello there.');
 const invalid=await streamConversation([],new AbortController().signal,()=>{},async()=>sse([{type:'function_call',call_id:'c1',name:'click',arguments:'{"ref":123}'}]));
 assert.equal(invalid.invalidCall?.id,'c1');assert.equal(invalid.call,undefined);
 await assert.rejects(()=>streamConversation([],new AbortController().signal,()=>{},async()=>new Response(event({type:'response.output_text.delta',delta:'partial'}))),/PROVIDER_INVALID_RESPONSE/);
});

test('authenticated WebSocket streams a tool turn, retains follow-up context, rejects wrong origins',async()=>{
 const originalFetch=globalThis.fetch;
 const origin='chrome-extension://'+'a'.repeat(32);
 Object.assign(process.env,{PLANNER_ACCOUNT_MODE:'true',PLANNER_EXTENSION_ORIGIN:origin,ACCOUNT_PUBLIC_ORIGIN:'https://example.com',
  GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',ACCOUNT_STATE_SECRET:'x'.repeat(32),
  SUPABASE_URL:'https://example.com',SUPABASE_SERVICE_ROLE_KEY:'test',PLANNER_DAILY_CALL_CAP:'100',OPENAI_API_KEY:'test',OPENAI_MODEL:'test'});
 const inputs:unknown[][]=[];let reservations=0;
 globalThis.fetch=async(input,init)=>{
  const url=String(input);
  if(url.endsWith('/ba_account_usage'))return Response.json({account_id:'fixture',remaining:100,resets_at:'2030-01-01'});
  if(url.endsWith('/ba_reserve_cloud_call')){reservations++;return Response.json({status:'ok',remaining:99,resets_at:'2030-01-01'})}
  if(url==='https://api.openai.com/v1/responses'){
   const body=JSON.parse(String(init?.body));inputs.push(body.input);
   assert.equal(body.store,false);assert.equal(body.stream,true);
   if(inputs.length===1)return sse([{type:'function_call',call_id:'observe1',name:'observe',arguments:'{}'}]);
   return sse(answer(inputs.length===2?'I found the guide.':'The same guide.'),['The ']);
  }
  throw Error('Unexpected URL');
 };
 const server=createServer();const wss=installConversationSocket(server);server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const url='ws://127.0.0.1:'+address.port+CONVERSATION_PATH;
 let ws:WebSocket|undefined;
 try{
  const denied=new WebSocket(url,{origin:'https://bad.test'});await once(denied,'error');
  ws=new WebSocket(url,{origin});
  const messages:ReturnType<typeof serverEvent.parse>[]=[];
  ws.on('message',raw=>messages.push(serverEvent.parse(JSON.parse(raw.toString()))));
  await once(ws,'open');
  const until=async(type:string)=>{
   for(let i=0;i<300;i++){const item=messages.find(item=>item.type===type);if(item){messages.splice(messages.indexOf(item),1);return item}await new Promise(r=>setTimeout(r,10))}
   throw Error('Timed out: '+type);
  };
  ws.send(JSON.stringify({type:'auth',version:CONVERSATION_VERSION,token:'a'.repeat(43)}));await until('ready');
  const first=randomUUID();
  ws.send(JSON.stringify({type:'turn',id:first,text:'Find the guide'}));
  const tool=await until('tool');assert.ok(tool.type==='tool');assert.equal(tool.call.name,'observe');
  ws.send(JSON.stringify({type:'result',id:first,result:{id:'observe1',status:'ok',observation:{text:'Guide fixture'}}}));
  await until('delta');const done=await until('done');assert.ok(done.type==='done');assert.equal(done.text,'I found the guide.');
  const second=randomUUID();ws.send(JSON.stringify({type:'turn',id:second,text:'Which guide?'}));
  await until('done');
  assert.equal(reservations,3);assert.match(JSON.stringify(inputs[1]),/function_call_output.*observe1/);
  assert.match(JSON.stringify(inputs[2]),/Find the guide.*I found the guide.*Which guide/);
  ws.send(JSON.stringify({type:'turn',id:second,text:'Which guide?'}));await until('error');assert.equal(reservations,3);
 }finally{
  ws?.terminate();for(const client of wss.clients)client.terminate();await new Promise<void>(resolve=>server.close(()=>resolve()));globalThis.fetch=originalFetch;
 }
});

test('50 inference calls yield a typed partial result; continuation gets a new budget',async()=>{
 const originalFetch=globalThis.fetch;
 const origin='chrome-extension://'+'a'.repeat(32);
 Object.assign(process.env,{PLANNER_ACCOUNT_MODE:'true',PLANNER_EXTENSION_ORIGIN:origin,ACCOUNT_PUBLIC_ORIGIN:'https://example.com',GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',ACCOUNT_STATE_SECRET:'x'.repeat(32),SUPABASE_URL:'https://example.com',SUPABASE_SERVICE_ROLE_KEY:'test',PLANNER_DAILY_CALL_CAP:'1000',OPENAI_API_KEY:'test',OPENAI_MODEL:'test'});
 let calls=0,reservations=0,deny=false;
 globalThis.fetch=async(input)=>{
  const url=String(input);
  if(url.endsWith('/ba_account_usage'))return Response.json({account_id:'fixture',remaining:100,resets_at:'2030-01-01'});
  if(url.endsWith('/ba_reserve_cloud_call')){reservations++;return Response.json({status:deny?'burst':'ok',remaining:99,resets_at:'2030-01-01'})}
  if(url==='https://api.openai.com/v1/responses'){calls++;return calls<=50?sse([{type:'function_call',call_id:'tool-'+calls,name:'observe',arguments:'{}'}]):sse(answer('Remaining work completed.'))}
  throw Error('Unexpected URL');
 };
 const server=createServer(),wss=installConversationSocket(server);
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const ws=new WebSocket('ws://127.0.0.1:'+address.port+CONVERSATION_PATH,{origin});
 const messages:ReturnType<typeof serverEvent.parse>[]=[];
 ws.on('message',raw=>messages.push(serverEvent.parse(JSON.parse(raw.toString()))));
 const until=async(type:string)=>{for(let i=0;i<500;i++){const index=messages.findIndex(m=>m.type===type);if(index>=0)return messages.splice(index,1)[0];await new Promise(r=>setTimeout(r,2))}throw Error('Timed out: '+type)};
 try{
  await once(ws,'open');ws.send(JSON.stringify({type:'auth',version:CONVERSATION_VERSION,token:'a'.repeat(43)}));await until('ready');
  const id=randomUUID();ws.send(JSON.stringify({type:'turn',id,text:'Long operation'}));
  for(let i=0;i<50;i++){const tool=await until('tool');assert.ok(tool.type==='tool');ws.send(JSON.stringify({type:'result',id,result:{id:tool.call.id,status:'ok',observation:{text:'Verified observation '+i}}}))}
  const partial=await until('partial');assert.deepEqual(partial,{type:'partial',id,reason:'TASK_LIMIT_REACHED',calls:50});assert.equal(calls,50);assert.equal(reservations,50);
  const resumed=randomUUID();ws.send(JSON.stringify({type:'turn',id:resumed,text:'Continue original objective'}));await until('done');assert.equal(calls,51);
  deny=true;const limited=randomUUID();ws.send(JSON.stringify({type:'turn',id:limited,text:'Another task'}));
  assert.deepEqual(await until('partial'),{type:'partial',id:limited,reason:'ACCOUNT_RATE_LIMITED',calls:0});assert.equal(calls,51);
 }finally{ws.terminate();for(const client of wss.clients)client.terminate();await new Promise<void>(resolve=>server.close(()=>resolve()));globalThis.fetch=originalFetch}
});

test('private-page inference is read-only, does not store provider requests or reuse private evidence across turns',async()=>{
 const originalFetch=globalThis.fetch;
 const origin='chrome-extension://'+'b'.repeat(32);
 Object.assign(process.env,{PLANNER_ACCOUNT_MODE:'true',PLANNER_EXTENSION_ORIGIN:origin,ACCOUNT_PUBLIC_ORIGIN:'https://example.com',GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',ACCOUNT_STATE_SECRET:'x'.repeat(32),SUPABASE_URL:'https://example.com',SUPABASE_SERVICE_ROLE_KEY:'test',PLANNER_DAILY_CALL_CAP:'1000',OPENAI_API_KEY:'test',OPENAI_MODEL:'test'});
 const requests:Record<string,unknown>[]=[];
 globalThis.fetch=async(input,init)=>{
  const url=String(input);
  if(url.endsWith('/ba_account_usage'))return Response.json({account_id:'fixture',remaining:100,resets_at:'2030-01-01'});
  if(url.endsWith('/ba_reserve_cloud_call'))return Response.json({status:'ok',remaining:99,resets_at:'2030-01-01'});
  if(url==='https://api.openai.com/v1/responses'){
   const body=JSON.parse(String(init?.body));requests.push(body);
   return sse(answer(requests.length===1?'Public answer':requests.length===2?'Private read fixture answer':'Next public answer'));
  }
  throw Error('Unexpected URL');
 };
 const server=createServer(),wss=installConversationSocket(server);
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const ws=new WebSocket('ws://127.0.0.1:'+address.port+CONVERSATION_PATH,{origin});
 const messages:ReturnType<typeof serverEvent.parse>[]=[];
 ws.on('message',raw=>messages.push(serverEvent.parse(JSON.parse(raw.toString()))));
 const until=async(type:string)=>{for(let i=0;i<500;i++){const index=messages.findIndex(m=>m.type===type);if(index>=0)return messages.splice(index,1)[0];await new Promise(r=>setTimeout(r,2))}throw Error('Timed out: '+type)};
 try{
  await once(ws,'open');ws.send(JSON.stringify({type:'auth',version:CONVERSATION_VERSION,token:'a'.repeat(43)}));await until('ready');
  ws.send(JSON.stringify({type:'turn',id:randomUUID(),text:'Public fixture'}));await until('done');
  ws.send(JSON.stringify({type:'turn',mode:'private_read',id:randomUUID(),text:'Read notifications',context:{text:'Private notification fixture',image:'data:image/jpeg;base64,YWJj'}}));await until('done');
  assert.deepEqual(requests[1].tools,[]);assert.equal(requests[1].store,false);
  assert.match(JSON.stringify(requests[1].input),/Private notification fixture.*data:image\/jpeg;base64,YWJj/);
  assert.doesNotMatch(JSON.stringify(requests[1].input),/Public fixture|Public answer/);
  ws.send(JSON.stringify({type:'turn',id:randomUUID(),text:'A new public request'}));await until('done');
  assert.doesNotMatch(JSON.stringify(requests[2].input),/Private notification fixture|Private read fixture answer|data:image\/jpeg/);
  assert.match(JSON.stringify(requests[2].input),/Public fixture.*Public answer/);
 }finally{ws.terminate();for(const client of wss.clients)client.terminate();await new Promise<void>(resolve=>server.close(()=>resolve()));globalThis.fetch=originalFetch}
});

test('orchestrator continues after premature answer, retains item evidence and completes only after both objectives',async()=>{
 const originalFetch=globalThis.fetch,origin='chrome-extension://'+'c'.repeat(32);
 Object.assign(process.env,{PLANNER_ACCOUNT_MODE:'true',PLANNER_EXTENSION_ORIGIN:origin,ACCOUNT_PUBLIC_ORIGIN:'https://example.com',GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',ACCOUNT_STATE_SECRET:'x'.repeat(32),SUPABASE_URL:'https://example.com',SUPABASE_SERVICE_ROLE_KEY:'test',PLANNER_DAILY_CALL_CAP:'1000',OPENAI_API_KEY:'test',OPENAI_MODEL:'test'});
 let calls=0;const inputs:unknown[][]=[];
 const tool=(name:string,call_id:string,args:unknown)=>[{type:'function_call',name,call_id,arguments:JSON.stringify(args)}];
 const sequence=[
  tool('task_plan','plan',{remaining:['Price Alpha','Price Beta']}),
  tool('read_section','alpha',{heading:'Pricing'}),
  tool('task_progress','alpha-progress',{objective:'Price Alpha',evidence:['alpha'],status:'completed',result:'Alpha $15'}),
  answer('Alpha costs $15. Want me to continue?'),
  tool('read_section','beta',{heading:'Pricing'}),
  tool('task_progress','beta-progress',{objective:'Price Beta',evidence:['beta'],status:'completed',result:'Beta $20'}),
  answer('Alpha $15; Beta $20'),
 ];
 globalThis.fetch=async(input,init)=>{
  const url=String(input);
  if(url.endsWith('/ba_account_usage'))return Response.json({account_id:'fixture',remaining:100,resets_at:'2030-01-01'});
  if(url.endsWith('/ba_reserve_cloud_call'))return Response.json({status:'ok',remaining:99,resets_at:'2030-01-01'});
  if(url==='https://api.openai.com/v1/responses'){
   inputs.push(JSON.parse(String(init?.body)).input);
   assert.ok(sequence[calls]);return sse(sequence[calls++]);
  }
  throw Error('Unexpected URL');
 };
 const server=createServer(),wss=installConversationSocket(server);
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const ws=new WebSocket('ws://127.0.0.1:'+address.port+CONVERSATION_PATH,{origin});
 const messages:ReturnType<typeof serverEvent.parse>[]=[];
 ws.on('message',raw=>messages.push(serverEvent.parse(JSON.parse(raw.toString()))));
 const until=async(type:string)=>{for(let i=0;i<1000;i++){const index=messages.findIndex(m=>m.type===type);if(index>=0)return messages.splice(index,1)[0];await new Promise(r=>setTimeout(r,2))}throw Error('Timed out: '+type)};
 try{
  await once(ws,'open');ws.send(JSON.stringify({type:'auth',version:CONVERSATION_VERSION,token:'a'.repeat(43)}));await until('ready');
  const id=randomUUID();ws.send(JSON.stringify({type:'turn',id,text:'Check the price of both items'}));
  for(const expected of ['plan','alpha','alpha-progress','beta','beta-progress']){
   const op=await until('tool');assert.ok(op.type==='tool');assert.equal(op.call.id,expected);
   ws.send(JSON.stringify({type:'result',id,result:{id:expected,status:'ok',observation:{text:expected==='alpha'?'Pricing: $15':expected==='beta'?'Pricing: $20':'Recorded'}}}));
  }
  const done=await until('done');assert.deepEqual(done,{type:'done',id,text:'Alpha $15; Beta $20',completedPlan:true});assert.equal(calls,7);
  assert.match(JSON.stringify(inputs[4]),/unfinished objectives.*Price Beta/);
 }finally{ws.terminate();for(const client of wss.clients)client.terminate();await new Promise<void>(resolve=>server.close(()=>resolve()));globalThis.fetch=originalFetch}
});
