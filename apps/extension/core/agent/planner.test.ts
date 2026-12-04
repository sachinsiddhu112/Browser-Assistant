import {afterEach,describe,expect,it,vi} from 'vitest';
import type {AgentContext} from '@browser-assistant/shared';
import {decideWithCloud,parsePlannerFailure,projectCloudAgent} from './planner';

const correlationId='f3b009d8-8b70-41c9-999c-45d2e6870b07';
const context:AgentContext={goal:'Open ChatGPT and ask it to write a post for X.',observation:{id:correlationId,
 elements:[{id:'e1',kind:'editable',purpose:'composer',label:'Never transmit fixture label'}],text:['Never transmit fixture contents']},
 candidates:[],history:[{kind:'navigate',status:'verified',summary:'Never transmit fixture history'}],recovery:{code:'INVALID_DECISION',attempt:1}};
afterEach(()=>vi.unstubAllGlobals());

describe('cloud planner transport',()=>{
 it('returns a typed recoverable failure for a structured 502 with no user/provider payload in the error',async()=>{
  vi.stubGlobal('browser',{storage:{local:{get:async()=>({})}}});
  const send=vi.fn(async (_url:string, init:RequestInit)=>{
   const data=JSON.parse(String(init.body));
   expect(data).toMatchObject({diagnostics:1,recovery:{code:'INVALID_DECISION',attempt:1}});
   expect(JSON.stringify(data)).not.toContain('Never transmit');
   return Response.json({code:'INVALID_DECISION',retryable:true,stage:'ordered_validation',correlationId,message:'Do not show raw provider payload'},{status:502});
  });
  vi.stubGlobal('fetch',send);
  await expect(decideWithCloud(context,new AbortController().signal)).rejects.toMatchObject({code:'INVALID_DECISION',retryable:true,correlationId,validationStage:'ordered_validation'});
  expect(send).toHaveBeenCalledTimes(1);
 });
 it('separates request timeouts, cancellation, unauthorized requests and rate limiting',async()=>{
  vi.stubGlobal('browser',{storage:{local:{get:async()=>({})}}});
  const timeout=vi.spyOn(AbortSignal,'timeout').mockReturnValue(AbortSignal.abort(new DOMException('Fixture timeout','TimeoutError')));
  vi.stubGlobal('fetch',async (_url:string, init:RequestInit)=>{throw init.signal?.reason});
  try{await expect(decideWithCloud(context,new AbortController().signal)).rejects.toMatchObject({code:'TRANSIENT_INFERENCE',retryable:true})}
  finally{timeout.mockRestore()}
  const abort=new AbortController();abort.abort(new DOMException('Fixture cancellation','AbortError'));
  await expect(decideWithCloud(context,abort.signal)).rejects.toMatchObject({name:'AbortError'});
  expect(parsePlannerFailure(429,{code:'PLANNER_RATE_LIMITED',retryable:true}).retryable).toBe(false);
  expect(parsePlannerFailure(403,{code:'PLANNER_UNAUTHORIZED',retryable:true}).retryable).toBe(false);
  expect(parsePlannerFailure(502,{code:'made-up fixture',stage:'private fixture',correlationId:'private fixture',retryable:true})).toMatchObject({code:'PLANNER_UNAVAILABLE',retryable:false,correlationId:undefined,validationStage:undefined});
 });
 it('validates a successful response and keeps its correlation ID separate from the decision',async()=>{
  vi.stubGlobal('browser',{storage:{local:{get:async()=>({})}}});
  const decision={kind:'draft',observation:correlationId,element:'e1',text:'Write a short post for X.'};
  vi.stubGlobal('fetch',async (_url:string, init:RequestInit)=>Response.json({decision:{...decision,observation:JSON.parse(String(init.body)).observation.id},correlationId}));
  expect(await decideWithCloud(context,new AbortController().signal)).toEqual({decision,correlationId});
 });
});

it('propagates a server-side validation reason without accepting arbitrary error text',()=>{
 const error=parsePlannerFailure(502,{code:'INVALID_DECISION',retryable:true,recoveryCode:'WRONG_TARGET_PURPOSE',rule:'target_validation',correlationId});
 expect(error).toMatchObject({retryable:true,code:'INVALID_DECISION',recoveryCode:'WRONG_TARGET_PURPOSE',validationRule:'target_validation'});
 expect(parsePlannerFailure(502,{code:'INVALID_DECISION',retryable:true,recoveryCode:'arbitrary provider string'}).recoveryCode).toBeUndefined();
});


const continuityContext:AgentContext={
 ...context,
 taskState:{objective:'page_task',phase:'start',readiness:'ready',availableActions:['open_link','finish']},
 previous:'Never transmit previous turn',
 candidates:[{id:'real-site-id',label:'Never transmit destination label'}],
 observation:{...context.observation,elements:[{id:'live-element',kind:'link',purpose:'search_result'}],
  items:[{id:'live-element',observationId:correlationId,groupId:'live-group',kind:'search_result',title:'Never transmit item title',position:1,collection:'content'}],
  resolvedItem:'live-element'},
 continuity:{presented:{count:1,status:'current',reference:{kind:'position',position:1,item:'live-element'}},
  recent:[{kind:'result',collection:'c1',objectives:['page_task']}],outcomes:[{kind:'count',status:'verified'}]},
};
it('projects bounded continuity and binds only aliases from this cloud request',()=>{
 const {payload,bind}=projectCloudAgent(continuityContext);
 expect(payload.continuity).toEqual({presented:{count:1,status:'current',reference:{kind:'position',position:1,item:'e1'}},
  recent:[{kind:'result',collection:'c1',objectives:['page_task']}],outcomes:[{kind:'count',status:'verified'}]});
 for(const privateValue of ['Never transmit','live-element','live-group','real-site-id',correlationId])expect(JSON.stringify(payload)).not.toContain(privateValue);
 const decision={kind:'open_link',element:'e1',placement:'current'};
 expect(bind({decision})).toEqual({...decision,element:'live-element',observation:correlationId});
 expect(()=>bind({decision:{...decision,element:'e9'}})).toThrow(expect.objectContaining({recoveryCode:'INVALID_ELEMENT_REFERENCE'}));
 expect(()=>bind({decision:{...decision,observation:correlationId}})).toThrow(expect.objectContaining({recoveryCode:'OBSERVATION_MISMATCH'}));
});

it('aliases only the public search metadata tied to the same observed page and a verified search',()=>{
 const input:AgentContext={...continuityContext,history:[{kind:'search',status:'verified',summary:'Never transmit history'}],
  publicSearch:{provider:'google',items:[
   {id:'live-element',title:'React Documentation',domain:'react.dev'},
   {id:'stale-element',title:'Never transmit stale text',domain:'example.com'},
  ]}};
 expect(projectCloudAgent(input).payload.publicSearch).toEqual({provider:'google',items:[
  {id:'e1',title:'React Documentation',domain:'react.dev'},
 ]});
 expect(projectCloudAgent({...input,history:[]}).payload.publicSearch).toBeUndefined();
 expect(projectCloudAgent({...input,observation:{...input.observation,id:'different-observation'}}).payload.publicSearch).toBeUndefined();
});

it('retries a pre-continuity backend rejection once without the optional facts',async()=>{
 vi.stubGlobal('browser',{storage:{local:{get:async()=>({})}}});
 const send=vi.fn(async (_url:string,init:RequestInit)=>{
  const input=JSON.parse(String(init.body));
  if(input.continuity)return Response.json({statusCode:400},{status:400});
  return Response.json({decision:{kind:'open_link',element:'e1',placement:'current'}});
 });
 vi.stubGlobal('fetch',send);
 expect(await decideWithCloud(continuityContext,AbortSignal.timeout(5000))).toMatchObject({
  decision:{kind:'open_link',element:'live-element',observation:correlationId},
 });
 expect(send).toHaveBeenCalledTimes(2);
});

it('reports only bounded response metadata, even on failure, and tolerates old servers',async()=>{
 vi.stubGlobal('browser',{storage:{local:{get:async()=>({})}}});
 const revision='a'.repeat(40), observe=vi.fn();
 const failure=()=>Response.json({code:'PLANNER_UNAVAILABLE'},{status:503,headers:{
  'X-Planner-Contract':'1','X-Planner-Build-Commit':revision,'X-Planner-Correlation-Id':correlationId,
 }});
 vi.stubGlobal('fetch',failure);
 await expect(decideWithCloud(context,AbortSignal.timeout(3000),observe)).rejects.toMatchObject({code:'PLANNER_UNAVAILABLE'});
 expect(observe).toHaveBeenCalledExactlyOnceWith({backendContractVersion:1,backendBuildCommit:revision,correlationId});
 observe.mockClear();
 for(const [contract,build] of [['1','do not copy email or token'],['2',revision],['',revision]]){
  vi.stubGlobal('fetch',()=>Response.json({}, {status:503,headers:{
   'X-Planner-Contract':contract,'X-Planner-Build-Commit':build,'X-Planner-Correlation-Id':'not a correlation ID',
  }}));
  await expect(decideWithCloud(context,AbortSignal.timeout(3000),observe)).rejects.toMatchObject({code:'PLANNER_UNAVAILABLE'});
 }
 expect(observe).toHaveBeenCalledExactlyOnceWith({backendContractVersion:1});
});

it('preserves valid logical ranks and omits ranks outside the server contract without compacting',()=>{
 const high={...continuityContext.observation.items![0],position:41};
 const input={...continuityContext,observation:{...continuityContext.observation,
  items:[high,{...high,id:'legal-item',position:12}],resolvedItem:high.id}};
 const {payload}=projectCloudAgent(input);
 expect(payload.observation.items?.map(({position})=>position)).toEqual([12]);
 expect(payload.observation).not.toHaveProperty('resolvedItem');
});

it('reports only the actual UTF-8 request length and no payload contents',async()=>{
 vi.stubGlobal('browser',{storage:{local:{get:async()=>({})}}});
 const measured=vi.fn();
 const send=vi.fn(async (_url:string,init:RequestInit)=>{
  const body=String(init.body);
  expect(body).not.toContain('Never transmit fixture');
  expect(measured).toHaveBeenCalledExactlyOnceWith(new TextEncoder().encode(body).byteLength);
  return new Response(null,{status:503});
 });
 vi.stubGlobal('fetch',send);
 await expect(decideWithCloud({...context,goal:'Open café documentation'},AbortSignal.timeout(3000),undefined,measured)).rejects.toBeDefined();
 expect(send).toHaveBeenCalledOnce();
 expect(measured.mock.calls[0]).toEqual([expect.any(Number)]);
});
