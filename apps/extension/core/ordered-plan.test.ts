import {describe,expect,it,vi} from 'vitest';
import {executeOrdered,prepareOrderedPlan,type PreparedStep} from './ordered-plan';

const site={action:'open',value:'Gmail',tab:'new'};
const preview={action:'mail_preview',value:'5',tab:'default'};
const step=(action:string,value:string|null=null,tab='default')=>({action,value,tab});
const reply=(...steps:unknown[])=>({steps,question:null,resume:false});

describe('ordered browser plans',()=>{
 it('uses the model’s plan order and binds the destination before the mail action',async()=>{
  const plan=prepareOrderedPlan(reply(site,preview),'Open Gmail in new tab and read first five mails','typed');
  expect(plan.steps).toMatchObject([{kind:'open',site:{url:'https://mail.google.com/'},tab:'new'},{kind:'mail',count:5}]);
  let focus='https://example.test/';
  const states:string[]=[];
  await executeOrdered(plan.steps,async step=>{
   if(step.kind==='open')focus=step.site!.url;
   if(step.kind==='mail')states.push(focus+step.count);
   return 'verified';
  },new AbortController().signal);
  expect(states).toEqual(['https://mail.google.com/5']);
 });
 it('allows different operation orders and stops at the first unverified result',async()=>{
  const plan=prepareOrderedPlan(reply(step('scroll_down'),step('zoom_in'),step('page_task','open the first visible result')),'Scroll down then zoom in then open the first visible result','typed');
  expect(plan.steps.map(x=>x.kind)).toEqual(['native','native','page']);
  const perform=vi.fn(async(_step:PreparedStep,i:number)=>i===0?'needs-input' as const:'verified' as const);
  expect(await executeOrdered(plan.steps,perform,new AbortController().signal)).toBe(false);
  expect(perform).toHaveBeenCalledTimes(1);
 });
 it('rejects model URLs, invented values, omitted navigation, and misplaced reviews',()=>{
  expect(()=>prepareOrderedPlan(reply(step('open','https://attacker.example','new')),'Open Gmail','typed')).toThrow(/may not supply/);
  expect(()=>prepareOrderedPlan(reply(step('open','GitHub','new')),'Open Gmail','typed')).toThrow(/couldn’t match/);
  expect(()=>prepareOrderedPlan(reply(preview),'Open Gmail in new tab and read first five mails','typed')).toThrow(/omitted/);
  expect(()=>prepareOrderedPlan(reply(step('search_web','changed query')),'Search for original query','typed')).toThrow(/changed words/);
  expect(()=>prepareOrderedPlan(reply(step('profile'),step('scroll_up')),'Fill from profile then scroll up','typed')).toThrow(/step order/);
 });
 it('requires review of a known corrected dictation, and returns clarification with zero actions',()=>{
  expect(prepareOrderedPlan(reply(site),'Open gee mail in a new tab','dictated').steps[0]).toMatchObject({review:true});
  expect(prepareOrderedPlan({steps:[],question:'Which site?',resume:false},'Open it','typed')).toEqual({steps:[],question:'Which site?',resume:false});
 });
 it('allows separately provided answers only when resuming a pending task',()=>{
  const plan={...reply(step('search_web','Fastify')),resume:true};
  expect(()=>prepareOrderedPlan(plan,'Fastify','typed')).toThrow(/no pending/);
  expect(prepareOrderedPlan(plan,'Fastify','typed',{request:'Find a framework guide'}).steps[0]).toMatchObject({command:'Search Google for Fastify'});
 });
});
