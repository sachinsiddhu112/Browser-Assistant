import {afterEach,describe,expect,it,vi} from 'vitest';
import type {AgentContext} from '@browser-assistant/shared';
import {decideWithCloud,parsePlannerFailure} from './planner';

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
  vi.stubGlobal('fetch',async ()=>Response.json({decision,correlationId}));
  expect(await decideWithCloud(context,new AbortController().signal)).toEqual({decision,correlationId});
 });
});

it('propagates a server-side validation reason without accepting arbitrary error text',()=>{
 const error=parsePlannerFailure(502,{code:'INVALID_DECISION',retryable:true,recoveryCode:'WRONG_TARGET_PURPOSE',rule:'target_validation',correlationId});
 expect(error).toMatchObject({retryable:true,code:'INVALID_DECISION',recoveryCode:'WRONG_TARGET_PURPOSE',validationRule:'target_validation'});
 expect(parsePlannerFailure(502,{code:'INVALID_DECISION',retryable:true,recoveryCode:'arbitrary provider string'}).recoveryCode).toBeUndefined();
});
