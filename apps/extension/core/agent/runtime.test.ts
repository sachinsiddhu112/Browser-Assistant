import {describe,expect,it,vi} from 'vitest';
import {parseAgentDecision,type AgentDecision} from '@browser-assistant/shared';
import {runBrowserAgent} from './runtime';
const observation={id:'o',canSend:true,elements:[{id:'e1',kind:'editable' as const,purpose:'text' as const},{id:'e2',kind:'button' as const,purpose:'send' as const}]};
function fixture(steps:AgentDecision[]){
 const controller=new AbortController();
 const ok=async()=>({status:'verified' as const,summary:'Verified'});
 return {controller,input:{signal:controller.signal,goal:'Draft a question',observe:async()=>observation,
  decide:vi.fn(async()=>steps.shift()!),candidates:()=>[{id:'site-1'}],
  checkpoint:vi.fn(async (_entry:Parameters<Parameters<typeof runBrowserAgent>[0]['checkpoint']>[0])=>{}),progress:vi.fn(),
  tools:{resolve_item:vi.fn(ok),play_media:vi.fn(ok),youtube_search:vi.fn(ok),mail_next:vi.fn(ok),research:vi.fn(ok),application_lookup:vi.fn(ok),youtube_play:vi.fn(ok),mail_preview:vi.fn(ok),mail_find:vi.fn(ok),send_prompt:vi.fn(ok),select_option:vi.fn(ok),search:vi.fn(ok),tab:vi.fn(ok),wait:vi.fn(ok),draft:vi.fn(ok),resolve:vi.fn(ok),resolve_site:vi.fn(ok),navigate:vi.fn(ok),open_link:vi.fn(ok),expand:vi.fn(ok),scroll:vi.fn(ok)},
 }};
}
describe('dynamic browser preview',()=>{
 it('strictly rejects unsupported operations, extra keys, and oversized arguments',()=>{
  for(const decision of [
   {kind:'javascript',script:'fixture'},
   {kind:'draft',observation:'o',element:'e1',text:'Hello',submit:true},
   {kind:'draft',observation:'o',element:'e1',text:'x'.repeat(801)},
  ])expect(()=>parseAgentDecision({decision})).toThrow(/Invalid/);
 });
 it('does not act on stale observations; uses the fresh target and treats a finished draft as unsent',async()=>{
  const {input}=fixture([{kind:'draft',observation:'old',element:'e1',text:'Hello'},
   {kind:'draft',observation:'o',element:'e1',text:'Hello'},{kind:'finish',status:'done',message:'Completed.'}]);
  const result=await runBrowserAgent(input);
  expect(result.message).toContain('not sent');
  expect(input.tools.draft).toHaveBeenCalledTimes(1);
  expect(input.tools.navigate).not.toHaveBeenCalled();
  expect(input.checkpoint).toHaveBeenCalledTimes(2);
 });
 it('repairs a misdirected prompt, reobserves after typing, and never repeats a send',async()=>{
  const {input}=fixture([{kind:'ask',message:'Please write a post for X.'},
   {kind:'draft',observation:'o',element:'e1',text:'Please write a post for X.'},
   {kind:'send_prompt',observation:'o',element:'e2'},{kind:'send_prompt',observation:'o',element:'e2'}]);
  expect((await runBrowserAgent(input)).message).toContain('submission verified');
  expect(input.tools.draft).toHaveBeenCalledTimes(1);
  expect(input.tools.send_prompt).toHaveBeenCalledTimes(1);
  expect(input.decide).toHaveBeenCalledTimes(4);
 });
 it('returns a private result directly without exposing inbox data to the model or checkpoint',async()=>{
  const {input}=fixture([{kind:'mail_find',query:'Itron',scope:'applications'}]);
  const result=await runBrowserAgent({...input,observe:async()=>({...observation,mailbox:true}),tools:{...input.tools,mail_find:async()=>({status:'verified',summary:'Local lookup',privateResult:'Example private inbox row'})}});
  expect(result).toEqual({kind:'result',message:'Example private inbox row',private:true});
  expect(input.decide).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(input.checkpoint.mock.calls)).not.toContain('Example private inbox row');
 });
 it('does not navigate to an invented candidate',async()=>{
  const {input}=fixture([{kind:'navigate',candidate:'site-9'},{kind:'navigate',candidate:'site-9'},{kind:'navigate',candidate:'site-9'}]);
  const diagnostics=vi.fn();
  expect((await runBrowserAgent({...input,diagnostic:diagnostics})).message).toContain('did not match');
  expect(diagnostics.mock.calls.filter(([r])=>r.code==='INVALID_TARGET'&&r.stage==='validation')).toHaveLength(3);
  expect(input.tools.navigate).not.toHaveBeenCalled();
 });
 it('never retries an uncertain outcome',async()=>{
  const {input}=fixture([{kind:'navigate',candidate:'site-1'},{kind:'navigate',candidate:'site-1'}]);
  const navigate=vi.fn(async()=>({status:'uncertain' as const,summary:'Check the tab.'}));
  expect((await runBrowserAgent({...input,tools:{...input.tools,navigate}})).message).toBe('Check the tab.');
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(input.checkpoint).toHaveBeenLastCalledWith(expect.objectContaining({inFlight:true}));
 });
 it('cancellation after planning prevents dispatch',async()=>{
  const {input,controller}=fixture([]);
  const decide=async()=>{controller.abort();return {kind:'navigate',candidate:'site-1'} as const};
  await expect(runBrowserAgent({...input,decide})).rejects.toThrow();
  expect(input.tools.navigate).not.toHaveBeenCalled();
 });
});

describe('planner and execution recovery',()=>{
 it('reobserves after a structured 502 and a transient failure without replaying verified navigation',async()=>{
  const {input}=fixture([]);
  const {PlannerFailure}=await import('./diagnostics');
  const events=vi.fn(),pause=vi.fn(async()=>{});
  let turn=0;
  const ids:string[]=[];
  const decide:Parameters<typeof runBrowserAgent>[0]['decide']=async ctx=>{
   ids.push(ctx.observation.id);
   switch(++turn){
    case 1:return {kind:'navigate',candidate:'site-1'};
    case 2:throw new PlannerFailure('INVALID_DECISION',true,'Invalid plan.','f3b009d8-8b70-41c9-999c-45d2e6870b07','ordered_validation');
    case 3:
     expect(ctx.history.some(step=>step.kind==='navigate'&&step.status==='verified')).toBe(true);
     expect(ctx.recovery).toEqual({code:'INVALID_DECISION',attempt:1});
     return {kind:'navigate',candidate:'site-1'};
    case 4:throw new PlannerFailure('TRANSIENT_INFERENCE',true,'Timed out.');
    case 5:
     expect(ctx.recovery).toEqual({code:'TRANSIENT_INFERENCE',attempt:1});
     return {kind:'draft',observation:ctx.observation.id,element:'e1',text:'Fixture draft'};
    default:return {kind:'finish',status:'done',message:'Ready'};
   }
  };
  let observed=0;
  const result=await runBrowserAgent({...input,provider:'cloud',diagnostic:events,pause,decide,observe:async()=>({...observation,id:'o'+(++observed)})});
  expect(result.message).toContain('Draft verified');
  expect(new Set(ids).size).toBe(ids.length);
  expect(input.tools.navigate).toHaveBeenCalledTimes(1);
  expect(input.tools.draft).toHaveBeenCalledTimes(1);
  expect(pause).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(events.mock.calls)).not.toContain('Fixture draft');
  expect(events).toHaveBeenCalledWith(expect.objectContaining({provider:'cloud',code:'INVALID_DECISION',validationStage:'ordered_validation',recovery:1}));
 });
 it('halts on a policy denial, never retries a possibly changed editor, and bounds inference recovery',async()=>{
  const {PlannerFailure}=await import('./diagnostics');
  const {input}=fixture([]);
  const decide=vi.fn(async()=>{throw new PlannerFailure('INVALID_DECISION',true,'Invalid plan.')});
  expect((await runBrowserAgent({...input,decide})).message).toContain('Invalid plan.');
  expect(decide).toHaveBeenCalledTimes(3);
  const policy=vi.fn(async()=>{throw new PlannerFailure('PROVIDER_REFUSAL',false,'Request declined.')});
  expect((await runBrowserAgent({...input,decide:policy})).message).toContain('Request declined.');
  expect(policy).toHaveBeenCalledTimes(1);
  for(const status of ['uncertain','blocked'] as const){
   const draft=vi.fn(async()=>({status,summary:'Check editor'}));
   const d=vi.fn(async()=>({kind:'draft' as const,observation:'o',element:'e1',text:'Reviewed text'}));
   expect((await runBrowserAgent({...input,decide:d,tools:{...input.tools,draft}})).message).toBe('Check editor');
   expect(draft).toHaveBeenCalledTimes(1);
   expect(d).toHaveBeenCalledTimes(1);
  }
 });
 it('does not claim a draft was entered when replanning after a stale editor returns finish',async()=>{
  const {input}=fixture([{kind:'draft',observation:'o',element:'e1',text:'Reviewed draft'},
   {kind:'finish',status:'done',message:'Draft entered.'}]);
  const draft=vi.fn(async()=>({status:'stale' as const,summary:'Replaced before entry'}));
  const result=await runBrowserAgent({...input,tools:{...input.tools,draft}});
  expect(result.message).toBe('The editable field changed. No text was entered into the replacement.');
  expect(result.message).not.toContain('Draft entered.');
  expect(draft).toHaveBeenCalledTimes(1);
  expect(input.tools.send_prompt).not.toHaveBeenCalled();
 });
 it('reobserves a replaced pre-entry target, requiring a different approval and a fresh opaque reference',async()=>{
  const {input}=fixture([]);
  const observations=[{id:'before',elements:[{id:'e1',kind:'editable' as const,purpose:'text' as const}]},{id:'after',elements:[{id:'e2',kind:'editable' as const,purpose:'text' as const}]}];
  const draft=vi.fn(async (action:Extract<AgentDecision,{kind:'draft'}>)=>action.observation==='before'?
   {status:'stale' as const,summary:'Replaced before entry'}:{status:'verified' as const,summary:'Entered',finalResult:'Draft verified'});
  const decide:Parameters<typeof runBrowserAgent>[0]['decide']=async ctx=>({kind:'draft',observation:ctx.observation.id,element:ctx.observation.elements[0].id,text:'Reviewed text'});
  expect((await runBrowserAgent({...input,observe:async()=>observations.shift()!,decide,tools:{...input.tools,draft}})).message).toBe('Draft verified');
  expect(draft.mock.calls.map(([d])=>[d.observation,d.element])).toEqual([['before','e1'],['after','e2']]);
 });
});

it('requires a navigation, draft and send receipt for a compound prompt request',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},
  {kind:'finish',status:'done',message:'Everything was submitted.'},{kind:'finish',status:'partial',message:'The prompt was sent.'}]);
 const events=vi.fn();
 const result=await runBrowserAgent({...input,goal:'Open ChatGPT in new tab and ask to write a morning greeting post for X.',diagnostic:events});
 expect(result.message).toBe('The site opened, but the requested draft was not verified.');
 expect(events).toHaveBeenCalledWith(expect.objectContaining({code:'PREMATURE_FINISH',sideEffect:'none'}));
 expect(input.tools.navigate).toHaveBeenCalledTimes(1);
 expect(input.tools.send_prompt).not.toHaveBeenCalled();
});

it('records the exact wrong-purpose recovery and never enters a site prompt in a search field',async()=>{
 const {input}=fixture([]);
 const diag=vi.fn();
 const steps:AgentDecision[]=[{kind:'navigate',candidate:'site-1'},
  {kind:'draft',observation:'o',element:'e9',text:'Draft text'},
  {kind:'finish',status:'partial',message:'Stopped'}];
 const decide:Parameters<typeof runBrowserAgent>[0]['decide']=async ctx=>{
  if(steps.length===1)expect(ctx.recovery).toEqual({code:'WRONG_TARGET_PURPOSE',attempt:1});
  return steps.shift()!;
 };
 const result=await runBrowserAgent({...input,goal:'Open ChatGPT and ask for a summary',decide,diagnostic:diag,observe:async()=>({...observation,
  elements:[{id:'e9',kind:'editable',purpose:'search'},{id:'e1',kind:'editable',purpose:'composer'}]})});
 expect(result.message).toContain('draft was not verified');
 expect(input.tools.draft).not.toHaveBeenCalled();
 expect(diag).toHaveBeenCalledWith(expect.objectContaining({code:'WRONG_TARGET_PURPOSE',objectiveId:'o2'}));
});
it('requires distinct verified receipts for two authorized navigations',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},{kind:'navigate',candidate:'site-1'},
  {kind:'finish',status:'done',message:'Both opened.'},{kind:'navigate',candidate:'site-2'},
  {kind:'finish',status:'done',message:'Both opened.'}]);
 const events=vi.fn();
 const result=await runBrowserAgent({...input,goal:'Open example.com and then open example.org',navigationTargets:['site-1','site-2'],
  candidates:()=>[{id:'site-1'},{id:'site-2'}],diagnostic:events});
 expect(result.message).toBe('Both opened.');
 expect(input.tools.navigate).toHaveBeenCalledTimes(2);
 expect(input.checkpoint.mock.calls.filter(([entry])=>entry.receipt).map(([entry])=>entry.receipt?.objectiveId)).toEqual(['o1','o2']);
 expect(events).toHaveBeenCalledWith(expect.objectContaining({code:'PREMATURE_FINISH',objectiveId:'o2'}));
});
it.each([
 ['Please go to https://example.org in the same tab','requested website was not verified'],
 ['Could you fill in the title?', 'requested draft was not verified'],
])('refuses completion without the mandatory receipt: %s',async(goal,message)=>{
 const done={kind:'finish',status:'done',message:'Success.'} as const;
 const {input}=fixture([done,done,done]);
 expect((await runBrowserAgent({...input,goal})).message).toContain(message);
});
it('reobserves a read-only race but preserves a non-retryable terminal reason',async()=>{
 const {input}=fixture([]);
 const {PlannerFailure}=await import('./diagnostics');
 const events=vi.fn();let retries=0;
 const decide:Parameters<typeof runBrowserAgent>[0]['decide']=async ctx=>{
  expect(ctx.recovery).toEqual({code:'OBSERVATION_TRANSIENT',attempt:1});
  throw new PlannerFailure('PROVIDER_REFUSAL',false,'Request declined.');
 };
 const result=await runBrowserAgent({...input,decide,diagnostic:events,observe:async()=>{
  if(!retries++)throw new Error('The page changed during the safety check.');
  return observation;
 }});
 expect(retries).toBe(2);
 expect(result.message).toContain('Request declined.');
 expect(events.mock.calls.at(-1)?.[0]).toMatchObject({stage:'completion',code:'PROVIDER_REFUSAL'});
});

it('verifies response generation separately from submission, but leaves content for review',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},
  {kind:'draft',observation:'o',element:'e1',text:'Draft text'},{kind:'send_prompt',observation:'o',element:'e2'}]);
 const events=vi.fn();
 const response=vi.fn<NonNullable<Parameters<typeof runBrowserAgent>[0]['verifyPromptResponse']>>()
  .mockResolvedValueOnce({status:'pending'}).mockResolvedValueOnce({status:'verified'});
 const result=await runBrowserAgent({...input,goal:'Open ChatGPT and ask for a summary',diagnostic:events,verifyPromptResponse:response,
  observe:async()=>({...observation,elements:[{id:'e1',kind:'editable',purpose:'composer'},observation.elements[1]]})});
 expect(result).toMatchObject({kind:'result',outcome:{status:'awaiting_user_review',verified:4,required:5}});
 expect(response).toHaveBeenCalledTimes(2);
 expect(input.tools.send_prompt).toHaveBeenCalledTimes(1);
 expect(input.decide).toHaveBeenCalledTimes(3);
 expect(events).toHaveBeenCalledWith(expect.objectContaining({requirementId:'response_generation_completed',verification:'verified'}));
 expect(events).toHaveBeenCalledWith(expect.objectContaining({code:'USER_REVIEW_REQUIRED',stage:'completion'}));
});

it.each(['uncertain','failed','pending'] as const)('preserves a confirmed send when the response is %s without sending again',async(status)=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},
  {kind:'draft',observation:'o',element:'e1',text:'Draft text'},{kind:'send_prompt',observation:'o',element:'e2'}]);
 const verifyPromptResponse=vi.fn(async()=>({status}));
 const result=await runBrowserAgent({...input,goal:'Open ChatGPT and ask for a summary',verifyPromptResponse,
  observe:async()=>({...observation,elements:[{id:'e1',kind:'editable',purpose:'composer'},observation.elements[1]]})});
 expect(result.message).toContain('Prompt submission verified');
 expect(result).toMatchObject({kind:'result',outcome:{verified:3,required:5,status:status==='failed'?'partially_completed':'uncertain'}});
 expect(verifyPromptResponse).toHaveBeenCalledTimes(status==='pending'?2:1);
 expect(input.tools.send_prompt).toHaveBeenCalledTimes(1);
 expect(input.tools.draft).toHaveBeenCalledTimes(1);
 expect(input.checkpoint).toHaveBeenLastCalledWith(expect.objectContaining({inFlight:false,receipt:expect.objectContaining({objectiveId:'o3'})}));
});

it('rechecks only the unverified response with a new signal and preserves earlier receipts',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},
  {kind:'draft',observation:'o',element:'e1',text:'Draft text'},{kind:'send_prompt',observation:'o',element:'e2'}]);
 const verifyPromptResponse=vi.fn<NonNullable<Parameters<typeof runBrowserAgent>[0]['verifyPromptResponse']>>()
  .mockResolvedValueOnce({status:'uncertain'}).mockResolvedValueOnce({status:'verified'});
 const result=await runBrowserAgent({...input,goal:'Open ChatGPT and ask for a summary',verifyPromptResponse,
  observe:async()=>({...observation,elements:[{id:'e1',kind:'editable',purpose:'composer'},observation.elements[1]]})});
 if(result.kind!=='result'||!result.outcome||!result.recheckOutcome)throw new Error('Missing read-only recheck');
 const nextSignal=new AbortController().signal;
 const rechecked=await result.recheckOutcome(nextSignal);
 expect(verifyPromptResponse.mock.calls).toEqual([[input.signal],[nextSignal]]);
 expect(rechecked.outcome).toMatchObject({status:'awaiting_user_review',verified:4,required:5});
 expect(rechecked.outcome.objectives.slice(0,3)).toEqual(result.outcome.objectives.slice(0,3));
 expect(input.tools.navigate).toHaveBeenCalledTimes(1);
 expect(input.tools.draft).toHaveBeenCalledTimes(1);
 expect(input.tools.send_prompt).toHaveBeenCalledTimes(1);
 expect(input.decide).toHaveBeenCalledTimes(3);
 expect(input.checkpoint).toHaveBeenCalledTimes(6);
});
