import {describe,expect,it} from 'vitest';
import {captureStableResponseMetrics,evaluateResponseCriteria,responseCriteria} from './response-criteria';

describe('independent approved response constraints',()=>{
 const original='Open ChatGPT in a new tab, type a prompt asking it to reply with exactly the text “Ready.” and nothing else, submit it, and verify that a response is generated.';
 const exact='Reply with exactly the text “Ready.” and nothing else.';
 it('only treats a whole exact-text request as fully checkable',()=>{
  const criterion=responseCriteria(original,exact);
  expect(criterion).toEqual({kind:'literal',expected:'Ready.'});
  expect(evaluateResponseCriteria(criterion,{literalMatches:true}).status).toBe('verified');
  expect(evaluateResponseCriteria(criterion,{literalMatches:false}).status).toBe('failed');
  expect(evaluateResponseCriteria(criterion,undefined).status).toBe('review');
  expect(responseCriteria(original+' Make it clever.',exact)).toBeUndefined();
  expect(responseCriteria(original,exact.replace('Ready.','Done.'))).toBeUndefined();
  expect(responseCriteria(original,exact+' Include examples.')).toBeUndefined();
 });
 it('checks same strictness and bound in both inputs without claiming semantic quality',()=>{
  const goal='Write a morning post for X under 280 characters';
  const criterion=responseCriteria(goal,goal);
  expect(criterion).toEqual({kind:'length',exclusive:true,limit:280,counting:'x_weighted'});
  expect(evaluateResponseCriteria(criterion,{xWeightedLength:279})).toMatchObject({status:'review',message:expect.stringContaining('verified the length limit')});
  expect(evaluateResponseCriteria(criterion,{xWeightedLength:280}).status).toBe('failed');
  expect(evaluateResponseCriteria(criterion,{xWeightedLength:0}).status).toBe('review');
  expect(evaluateResponseCriteria(criterion,undefined).status).toBe('review');
  expect(evaluateResponseCriteria(criterion,{asciiLength:279})).toMatchObject({status:'review',message:expect.stringContaining('couldn’t reliably verify')});
  expect(responseCriteria('Write a headline under 280 characters and a body.', 'Write a headline under 280 characters and a body.')).toBeUndefined();
  expect(responseCriteria('Open ChatGPT in a new tab, type a prompt asking it to write a morning post for X under 280 characters, submit it, and verify that a response is generated.',goal))
   .toEqual(criterion);
  expect(responseCriteria(goal,'Write a post at most 280 characters.')).toBeUndefined();
  expect(responseCriteria(goal,'Write a post under 279 characters.')).toBeUndefined();
  expect(responseCriteria(goal,'Write a post from the quote “under 280 characters”.')).toBeUndefined();
  expect(responseCriteria(goal,'Do not keep it under 280 characters.')).toBeUndefined();
  expect(responseCriteria(goal,'Write under 280 characters unless it needs more.')).toBeUndefined();
 });
});


describe('optional response measurements',()=>{
 it('requires two equal reads of the same assistant turn',async()=>{
  const signal=new AbortController().signal;
  const stable={responseTurnKey:'verified-reply',metrics:{asciiLength:20}} as const;
  expect(await captureStableResponseMetrics(async()=>stable,signal)).toEqual(stable.metrics);
  let checked=0;
  expect(await captureStableResponseMetrics(async()=>checked++?{...stable,responseTurnKey:'replacement'}:stable,signal)).toBeUndefined();
 });
 it('treats unavailable measurement as review but preserves cancellation',async()=>{
  const controller=new AbortController();
  const broken=async()=>{throw Error('Optional content read failed')};
  expect(await captureStableResponseMetrics(broken,controller.signal)).toBeUndefined();
  controller.abort();
  await expect(captureStableResponseMetrics(broken,controller.signal)).rejects.toMatchObject({name:'AbortError'});
 });
});
