import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runProviderSmoke} from './staging-provider-smoke.ts';

const revision='be925f7000000000000000000000000000000000';
const correlationId='be925f70-0000-4000-8000-000000000000';
const config={baseUrl:'https://browser-assistant-staging.example.com',revision,approved:true};
const health={status:'ok',service:'browser-assistant',revision};

test('staging smoke requires explicit staging approval, HTTPS origin and exact revision; no fetch otherwise',async()=>{
 const noFetch:typeof fetch=async()=>{throw new Error('unexpected fetch')};
 for(const variant of [
  {...config,approved:false},{...config,revision:'be925f7'},{...config,baseUrl:'http://browser-assistant-staging.example.com'},
  {...config,baseUrl:'https://browser-assistant-production.staging.example.com'},
  {...config,baseUrl:'https://browser-assistant.example.com'},{...config,baseUrl:config.baseUrl+'/private'},
  {...config,baseUrl:config.baseUrl+'?token=sample'},{...config,baseUrl:'https://user:password@staging.example.com'},
 ]) await assert.rejects(runProviderSmoke(variant,noFetch),/SMOKE_(INVALID_ORIGIN|CONFIGURATION_REQUIRED)/);
 let calls=0;
 const result=await runProviderSmoke(config,async()=>{calls++;return Response.json({status:'ok',service:'browser-assistant'})});
 assert.equal(calls,1);
 assert.deepEqual(result.map(({probe,code})=>({probe,code})),[{probe:'health',code:'SMOKE_REVISION_MISMATCH'}]);
});

test('approved fixture requests are bounded synthetic probes and return metadata only',async()=>{
 const token='a'.repeat(32);
 let calls=0;
 const result=await runProviderSmoke({...config,token},async(url,options)=>{
  calls++;
  assert.equal(options?.redirect,'error');
  assert.equal(options?.credentials,'omit');
  if(calls===1){
   assert.equal(url,config.baseUrl+'/health');
   assert.equal(new Headers(options?.headers).get('authorization'),null);
   return Response.json(health);
  }
  assert.equal(url,config.baseUrl+'/planner/next');
  assert.equal(new Headers(options?.headers).get('authorization'),'Bearer '+token);
  const payload=JSON.parse(String(options?.body));
  assert.ok(!Object.hasOwn(payload,'previous'));
  if(calls===2){
   assert.equal(payload.mode,'objectives');
   return Response.json({correlationId,decision:{version:1,objectives:[
    {id:'o1',capability:'list_items',source:'List the first three visible results.',dependsOn:[],args:{count:3}},
   ]}});
  }
  assert.equal(payload.mode,'agent');
  assert.equal(payload.observation.elements.length,1);
  assert.deepEqual(payload.history,[]);
  return Response.json({correlationId,decision:{kind:'draft',element:'e1',text:'Smoke test draft.'}});
 });
 assert.equal(calls,3);
 assert.deepEqual(result.map(({ok,code})=>({ok,code})),Array(3).fill({ok:true,code:'OK'}));
 assert.ok(!JSON.stringify(result).includes('Smoke test draft.'));
 assert.ok(!JSON.stringify(result).includes(token));
});

test('contract and provider failures never replay a request or emit response content',async()=>{
 for(const bad of [
  Response.json({correlationId,decision:{version:1,objectives:[]}}),
  Response.json({correlationId,code:'TRANSIENT_INFERENCE',message:'private fixture request text'},{status:502}),
  Response.json({correlationId:'user@example.com',message:'private fixture request text'},{status:502}),
 ]){
  let calls=0;
  const result=await runProviderSmoke(config,async()=>++calls===1?Response.json(health):bad);
  assert.equal(calls,2);
  assert.equal(result[1].ok,false);
  assert.ok(!JSON.stringify(result).includes('private fixture'));
  assert.ok(!JSON.stringify(result).includes('user@example.com'));
 }
});
