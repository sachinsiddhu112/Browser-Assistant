import type {JournalEvent} from '../context/contracts';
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
 it('keeps verified actions when the user clarifies in the same running task',async()=>{
  const {input}=fixture([]);
  let step=0,observations=0;
  const clarify=vi.fn(async()=> 'Use the public release notes');
  const result=await runBrowserAgent({...input,goal:'Open the website and draft a question',clarify,
   observe:async()=>({...observation,id:'o'+ ++observations}),
   decide:async ctx=>{
    switch(++step){
     case 1:return {kind:'navigate',candidate:'site-1'};
     case 2:return {kind:'ask',message:'Which source should I use?'};
     case 3:
      expect(ctx.goal).toBe('Open the website and draft a question');
      expect(ctx.clarification).toBe('Use the public release notes');
      expect(ctx.history).toContainEqual(expect.objectContaining({kind:'navigate',status:'verified'}));
      return {kind:'draft',observation:ctx.observation.id,element:'e1',text:'Where are the release notes?'};
     default:return {kind:'finish',status:'done',message:'Draft ready.'};
    }
   }});
  expect(result.message).toContain('Draft verified');
  expect(clarify).toHaveBeenCalledOnce();
  expect(input.tools.navigate).toHaveBeenCalledOnce();
  expect(input.tools.draft).toHaveBeenCalledOnce();
  expect(observations).toBeGreaterThanOrEqual(3);
 });
 it('returns a private result directly without exposing inbox data to the model or checkpoint',async()=>{
  const {input}=fixture([{kind:'mail_find',query:'Itron',scope:'applications'}]);
  const result=await runBrowserAgent({...input,goal:'Find Itron application emails',observe:async()=>({...observation,mailbox:true}),tools:{...input.tools,mail_find:async()=>({status:'verified',summary:'Local lookup',privateResult:'Example private inbox row'})}});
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

it.each([
 ['verified','verified','completed',5],
 ['verified','failed','partially_completed',4],
 ['uncertain','verified','uncertain',3],
] as const)('requires independent terminal response evidence before applying a %s criteria check',async(status,criteria,expected,verified)=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},
  {kind:'draft',observation:'o',element:'e1',text:'Draft text'},{kind:'send_prompt',observation:'o',element:'e2'}]);
 const result=await runBrowserAgent({...input,goal:'Open ChatGPT and ask for a summary',
  verifyPromptResponse:async()=>({status,criteria:{status:criteria,message:'Local bounded criterion evidence.'}}),
  observe:async()=>({...observation,elements:[{id:'e1',kind:'editable',purpose:'composer'},observation.elements[1]]})});
 expect(result).toMatchObject({kind:'result',outcome:{status:expected,verified,required:5}});
 expect(input.tools.send_prompt).toHaveBeenCalledTimes(1);
 if(status==='verified')expect(result.message).toContain('Local bounded criterion evidence.');
 else expect(result.message).not.toContain('Local bounded criterion evidence.');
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

it('requires search and a bound read receipt while suppressing planner-authored list results',async()=>{
 const {input}=fixture([{kind:'search',text:'Agents-Kart',placement:'new'}]);
 let reads=0;
 const result=await runBrowserAgent({...input,goal:'Search for Agents-Kart and show the first three items',
  observe:async()=>({...observation,id:'o'+(++reads)}),listOutcome:{expectedCount:3,requiresSearch:true,verify:async obs=>({
   titles:['Result A','Result B','Result C'],observationId:obs.id,
  })}});
 expect(result).toMatchObject({kind:'result',outcome:{status:'completed',verified:2,required:2,
  objectives:[{id:'o1',requirement:'search_results_opened',evidence:{kind:'action'}},
   {id:'o2',requirement:'result_count_matches',status:'verified',expectedCount:3,actualCount:3,evidence:{kind:'read',observationId:'o2'}}]}});
 expect(result.message).toContain('3. Result C');
 expect(input.decide).toHaveBeenCalledTimes(1);
 expect(input.checkpoint).toHaveBeenLastCalledWith(expect.objectContaining({receipt:{kind:'list_items',objectiveId:'o2',actionId:2,read:true}}));
});
it.each([
 {observationId:'o',status:'partially_completed',message:'Only 1 of 3'},
 {observationId:'stale',status:'failed',message:'did not match the browser observation'},
])('does not count a short or stale visible collection as complete',async({observationId,status,message})=>{
 const {input}=fixture([]);
 let observations=0;
 const result=await runBrowserAgent({...input,goal:'Show the first three items',pause:async()=>{},
  observe:async()=>({...observation,id:'fresh-'+(++observations)}),listOutcome:{expectedCount:3,requiresSearch:false,
   verify:async obs=>({observationId:observationId==='o'?obs.id:observationId,titles:['Only result']})}});
 expect(result).toMatchObject({kind:'result',outcome:{status,verified:0,required:1}});
 expect(result.message).toContain(message);
 expect(input.decide).not.toHaveBeenCalled();
 expect(observations).toBe(observationId==='o'?3:1);
});
it('reobserves a growing short list without replaying the verified search',async()=>{
 const {input}=fixture([{kind:'search',text:'Agents-Kart',placement:'new'}]);
 let observations=0;
 const verify=vi.fn<NonNullable<Parameters<typeof runBrowserAgent>[0]['listOutcome']>['verify']>()
  .mockImplementationOnce(async obs=>({observationId:obs.id,titles:['Rendered first']}))
  .mockImplementationOnce(async obs=>({observationId:obs.id,titles:['Rendered first','Second','Third']}));
 const result=await runBrowserAgent({...input,goal:'Search for Agents-Kart and show the first three items',pause:async()=>{},
  observe:async()=>({...observation,id:'fresh-'+(++observations)}),listOutcome:{expectedCount:3,requiresSearch:true,verify}});
 expect(result).toMatchObject({kind:'result',outcome:{status:'completed',verified:2,objectives:[
  {id:'o1',status:'verified'},
  {id:'o2',status:'verified',checks:2,evidence:{kind:'read',attempt:2,observationId:'fresh-3'}},
 ]}});
 expect(verify.mock.calls.map(([obs])=>obs.id)).toEqual(['fresh-2','fresh-3']);
 expect(input.tools.search).toHaveBeenCalledTimes(1);
 expect(input.decide).toHaveBeenCalledTimes(1);
});
it('does not take a planner finish as proof that a search or a contextual pick happened',async()=>{
 const done={kind:'finish' as const,status:'done' as const,message:'Succeeded.'};
 const search=fixture([done,done,done]);
 const verify=vi.fn(async()=>({observationId:'o',titles:['Invented']}));
 const result=await runBrowserAgent({...search.input,goal:'Search example and show the first item',
  listOutcome:{expectedCount:1,requiresSearch:true,verify}});
 expect(result).toMatchObject({kind:'result',outcome:{status:'failed',verified:0,required:2}});
 expect(result.message).not.toContain('Succeeded');
 expect(verify).not.toHaveBeenCalled();
 const open=fixture([done,done,done]);
 const followup=await runBrowserAgent({...open.input,goal:'Open the first item',contextualAction:'open_link'});
 expect(followup).toMatchObject({kind:'result',outcome:{status:'failed',verified:0,required:1}});
 expect(followup.message).not.toContain('Succeeded');
});
it.each([false,true])('requires actual contextual target evidence before completing a follow-up (evidence=%s)',async(match)=>{
 const {input}=fixture([{kind:'open_link',observation:'o',element:'e5',placement:'current'}]);
 const open_link=vi.fn(async()=>({status:'verified' as const,summary:'Opened',finalResult:'Opened item',
  ...(match?{contextualTargetVerified:true as const}:{})}));
 const result=await runBrowserAgent({...input,goal:'Open first item',contextualAction:'open_link',tools:{...input.tools,open_link},
  observe:async()=>({...observation,elements:[{id:'e5',kind:'link',purpose:'search_result'}]})});
 expect(result).toMatchObject({kind:'result',outcome:{status:match?'completed':'uncertain',verified:match?1:0,required:1}});
 expect(open_link).toHaveBeenCalledTimes(1);
});
it('reconciles a possibly sent prompt by read evidence without repeat submission',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},
  {kind:'draft',observation:'o',element:'e1',text:'Draft text'},{kind:'send_prompt',observation:'o',element:'e2'}]);
 const send_prompt=vi.fn(async()=>({status:'uncertain' as const,summary:'Possibly sent'}));
 const reconcileSubmission=vi.fn<NonNullable<Parameters<typeof runBrowserAgent>[0]['reconcileSubmission']>>()
  .mockResolvedValueOnce({status:'verified',observationId:'o'}).mockResolvedValueOnce({status:'verified',observationId:'read-o'});
 const verifyPromptResponse=vi.fn(async()=>({status:'verified' as const}));
 const initial=await runBrowserAgent({...input,goal:'Open ChatGPT and ask for a summary',tools:{...input.tools,send_prompt},reconcileSubmission,verifyPromptResponse,
  observe:async()=>({...observation,elements:[{id:'e1',kind:'editable',purpose:'composer'},observation.elements[1]]})});
 if(initial.kind!=='result'||!initial.reconcileOutcome)throw new Error('No safe reconciliation offered');
 expect(initial.outcome).toMatchObject({status:'uncertain',verified:2,required:5});
 expect(input.checkpoint).toHaveBeenLastCalledWith(expect.objectContaining({inFlight:true}));
 const stale=await initial.reconcileOutcome(new AbortController().signal);
 expect(stale.outcome).toMatchObject({status:'uncertain',verified:2});
 expect(verifyPromptResponse).not.toHaveBeenCalled();
 const fresh=await initial.reconcileOutcome(new AbortController().signal);
 expect(fresh.outcome).toMatchObject({status:'awaiting_user_review',verified:4,required:5});
 expect(fresh.outcome.objectives[2].evidence).toMatchObject({kind:'read',observationId:'read-o'});
 expect(input.checkpoint).toHaveBeenLastCalledWith(expect.objectContaining({inFlight:false,receipt:expect.objectContaining({kind:'send_prompt',read:true,objectiveId:'o3'})}));
 expect(send_prompt).toHaveBeenCalledTimes(1);
 expect(input.decide).toHaveBeenCalledTimes(3);
});
it('corrects only the selected pre-dispatch navigation failure while retaining prior action receipts',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},{kind:'navigate',candidate:'site-2'}]);
 const correctNavigation=vi.fn(async()=>({status:'verified' as const,message:'The second destination opened.',observationId:'fresh'}));
 const navigate=vi.fn<Parameters<typeof runBrowserAgent>[0]['tools']['navigate']>()
  .mockResolvedValueOnce({status:'verified',summary:'Opened first'})
  .mockResolvedValueOnce({status:'blocked',summary:'Second not dispatched',code:'NAVIGATION_NOT_DISPATCHED',correctNavigation});
 const initial=await runBrowserAgent({...input,goal:'Open example.com and then open example.org',navigationTargets:['site-1','site-2'],
  candidates:()=>[{id:'site-1'},{id:'site-2'}],tools:{...input.tools,navigate}});
 if(initial.kind!=='result'||!initial.correctOutcome)throw new Error('No correction offered');
 expect(initial.outcome).toMatchObject({status:'partially_completed',verified:1,required:2,
  objectives:[{id:'o1',status:'verified'},{id:'o2',status:'blocked',retryEligible:true}]});
 await initial.correctOutcome(['o1'],new AbortController().signal);
 expect(correctNavigation).not.toHaveBeenCalled();
 const corrected=await initial.correctOutcome(['o2'],new AbortController().signal);
 expect(corrected.outcome).toMatchObject({status:'completed',verified:2,required:2});
 expect(corrected.outcome.objectives[0]).toEqual(initial.outcome?.objectives[0]);
 expect(corrected.outcome.objectives[1]).toMatchObject({id:'o2',status:'verified',revision:2,evidence:{kind:'action',observationId:'fresh'}});
 await initial.correctOutcome(['o2'],new AbortController().signal);
 expect(correctNavigation).toHaveBeenCalledTimes(1);
 expect(navigate).toHaveBeenCalledTimes(2);
 expect(input.decide).toHaveBeenCalledTimes(2);
});

it('shows an explicitly cancelled site response without blaming task cancellation',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},
  {kind:'draft',observation:'o',element:'e1',text:'Draft text'},{kind:'send_prompt',observation:'o',element:'e2'}]);
 const result=await runBrowserAgent({...input,goal:'Open ChatGPT and ask for a summary',
  verifyPromptResponse:async()=>({status:'cancelled',message:'The AI site cancelled generation.'}),
  observe:async()=>({...observation,elements:[{id:'e1',kind:'editable',purpose:'composer'},observation.elements[1]]})});
 expect(result.message).toContain('The AI site cancelled generation');
 expect(result).toMatchObject({kind:'result',outcome:{status:'cancelled',verified:3,required:5}});
 expect(input.tools.send_prompt).toHaveBeenCalledTimes(1);
});

it.each(['pre-checkpoint','cancelled','callback-throws','final-checkpoint'] as const)(
 'clears a consumed navigation capability on %s (without replaying)',async failure=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'}]);
 const controller=new AbortController();
 const correctNavigation=vi.fn(async()=>{
  if(failure==='callback-throws')throw new Error('Unknown browser state');
  return {status:'verified' as const,message:'Approved site reached.',observationId:'fresh'};
 });
 const navigate=vi.fn(async()=>({status:'blocked' as const,summary:'Not dispatched',code:'NAVIGATION_NOT_DISPATCHED' as const,correctNavigation}));
 const initial=await runBrowserAgent({...input,goal:'Open example.com',navigationTargets:['site-1'],tools:{...input.tools,navigate}});
 if(initial.kind!=='result'||!initial.correctOutcome)throw new Error('No correction offered');
 if(failure==='pre-checkpoint')input.checkpoint.mockRejectedValueOnce(new Error('Storage stopped'));
 if(failure==='cancelled')input.checkpoint.mockImplementationOnce(async()=>{controller.abort()});
 if(failure==='final-checkpoint')input.checkpoint.mockImplementationOnce(async()=>{}).mockRejectedValueOnce(new Error('Storage stopped'));
 const corrected=await initial.correctOutcome(['o1'],controller.signal);
 expect(corrected.outcome.objectives[0].retryEligible).toBeUndefined();
 expect(corrected.outcome.objectives[0].status).toBe(
  failure==='callback-throws'?'uncertain':failure==='final-checkpoint'?'verified':'blocked');
 const second=await initial.correctOutcome(['o1'],new AbortController().signal);
 expect(second.outcome.objectives[0].retryEligible).toBeUndefined();
 expect(correctNavigation).toHaveBeenCalledTimes(failure==='callback-throws'||failure==='final-checkpoint'?1:0);
});

describe('trusted browser objectives',()=>{
 for(const count of [1,3]){
  it('stops after '+count+' tab receipts without consulting a planner that would request extras',async()=>{
   const {input}=fixture([{kind:'tab',operation:'new'}]);
   let id=100;
   const tab=vi.fn(async()=>({status:'verified' as const,summary:'Verified',browserTabId:id++}));
   const result=await runBrowserAgent({...input,goal:'Open new tab',tabObjective:{operation:'new',count},tools:{...input.tools,tab}});
   expect(input.decide).not.toHaveBeenCalled();
   expect(tab).toHaveBeenCalledTimes(count);
   expect(result.kind==='result'&&result.outcome).toMatchObject({status:'completed',verified:count,required:count});
   const receipts=input.checkpoint.mock.calls.flatMap(([row])=>row.receipt?[row.receipt]:[]);
   expect(new Set(receipts.map(row=>row.objectiveId)).size).toBe(count);
  });
 }
 it('does not retry a possibly created tab',async()=>{
  const {input}=fixture([{kind:'tab',operation:'new'}]);
  const tab=vi.fn(async()=>({status:'uncertain' as const,summary:'The tab may have opened.'}));
  const result=await runBrowserAgent({...input,tabObjective:{operation:'new',count:3},tools:{...input.tools,tab}});
  expect(result.kind==='result'&&result.outcome?.status).toBe('uncertain');
  expect(tab).toHaveBeenCalledTimes(1);
  expect(input.decide).not.toHaveBeenCalled();
 });
 it('keeps verified navigation when a deterministic private read is partial',async()=>{
  const {input}=fixture([]);
  const result=await runBrowserAgent({...input,standaloneNavigation:true,
   deterministicPlan:()=>({kind:'navigate',candidate:'site-1'}),
   mailApplications:async()=>({message:'Example confidential result.',complete:false,verified:true})});
  expect(result).toMatchObject({private:true,outcome:{status:'partially_completed',verified:1,required:2}});
  expect(input.tools.navigate).toHaveBeenCalledTimes(1);
  expect(input.decide).not.toHaveBeenCalled();
  expect(JSON.stringify(input.checkpoint.mock.calls)).not.toContain('confidential');
 });
});

it('rejects an explicit count outside the browser limit without planning or executing',async()=>{
 const {input}=fixture([]);
 const result=await runBrowserAgent({...input,tabObjective:{operation:'new',count:12}});
 expect(result.message).toContain('No tabs were opened');
 expect(input.tools.tab).not.toHaveBeenCalled();
 expect(input.decide).not.toHaveBeenCalled();
});

it.each([['Put me in an empty tab',1],['Give me three fresh browser tabs',3]] as const)(
 'executes grounded tab dispatch for %s to %s verified receipts without a model',async(goal,count)=>{
  const {input}=fixture([]);
  const decide=vi.fn(async()=>({kind:'tab',operation:'new'} as const));
  let id=100;
  const tab=vi.fn(async()=>({status:'verified' as const,summary:'Opened a blank new tab',browserTabId:id++}));
  const result=await runBrowserAgent({...input,goal,decide,tools:{...input.tools,tab}});
  expect(result).toMatchObject({outcome:{status:'completed',required:count,verified:count}});
  expect(decide).not.toHaveBeenCalled();
  expect(tab).toHaveBeenCalledTimes(count);
 });

it('rejects a model-invented tab action and a replay of the preceding tab action',async()=>{
 const noScope=fixture([]);
 const extra=vi.fn(async()=>({kind:'tab',operation:'new'} as const));
 await runBrowserAgent({...noScope.input,goal:'Tell me what is on this page',decide:extra});
 expect(noScope.input.tools.tab).not.toHaveBeenCalled();
 const {input}=fixture([{kind:'tab',operation:'mute'},{kind:'tab',operation:'mute'},{kind:'tab',operation:'zoom_in'}]);
 const tab=vi.fn(async()=>({status:'verified' as const,summary:'Verified tab change'}));
 const result=await runBrowserAgent({...input,goal:'Quiet this tab, then go a little larger',tools:{...input.tools,tab}});
 expect(tab.mock.calls.map(args=>(args as unknown as [AgentDecision])[0])).toEqual([{kind:'tab',operation:'mute'},{kind:'tab',operation:'zoom_in'}]);
 expect(result).toMatchObject({outcome:{status:'completed',verified:2}});
});

it.each(['Open Gmail and check my inbox','Open example.org then count the charts','Open GitHub and download the report'])(
 'cannot claim the whole task completed on navigation alone for %s',async(goal)=>{
  const {input}=fixture([{kind:'navigate',candidate:'site-1'},{kind:'finish',status:'done',message:'All done.'}]);
  const result=await runBrowserAgent({...input,goal,requiredNavigation:true});
  expect(result).toMatchObject({message:expect.stringContaining('couldn’t verify the remaining'),outcome:{
   status:'partially_completed',required:2,verified:1,objectives:[{status:'verified'},{status:'blocked',requirement:'requested_criteria_satisfied'}]}});
 });

it('persists dispatch before the browser call and persists verification after it',async()=>{
 const {input}=fixture([]);
 const events:string[]=[];
 const journal=vi.fn(async(event:{phase:string})=>{events.push(event.phase)});
 const tab=vi.fn(async()=>{events.push('browser');return {status:'verified' as const,summary:'Opened a blank new tab',browserTabId:2}});
 await runBrowserAgent({...input,goal:'Open a new tab',taskId:'fixture-task',tabObjective:{operation:'new',count:1},
  journal,tools:{...input.tools,tab}});
 expect(events).toEqual(['dispatching','browser','verified']);
 expect(journal.mock.calls[1][0]).toMatchObject({objectiveId:'o1',objectiveVerified:true,operation:'tab'});
});

it('stops before any browser side effect when durable dispatch storage fails',async()=>{
 const {input}=fixture([]);
 await expect(runBrowserAgent({...input,goal:'Open a new tab',taskId:'fixture-task',tabObjective:{operation:'new',count:1},
  journal:async()=>{throw new Error('IndexedDB unavailable')}})).rejects.toThrow('IndexedDB unavailable');
 expect(input.tools.tab).not.toHaveBeenCalled();
});

it.each(['grows','drifts','cancelled'] as const)('selectively rechecks only the short list when it %s',async mode=>{
 const {input}=fixture([{kind:'search',text:'Agents-Kart',placement:'new'}]);
 const controller=new AbortController();
 let sample=0;
 const verify=vi.fn<NonNullable<Parameters<typeof runBrowserAgent>[0]['listOutcome']>['verify']>()
  .mockImplementation(async obs=>({observationId:obs.id,titles:['Original first'],positions:[1]}));
 const recheck=vi.fn(async()=>{
  if(mode==='cancelled')controller.abort();
  return {observationId:'rechecked-'+(++sample),titles:[mode==='drifts'?'Changed first':'Original first','Second','Third']};
 });
 const journalCorrection=vi.fn(async()=>{});
 const initial=await runBrowserAgent({...input,goal:'Search Agents-Kart and show the first three items',pause:async()=>{},
  observe:async()=>({...observation,id:'fresh-'+(++sample)}),journalCorrection,
  listOutcome:{expectedCount:3,requiresSearch:true,verify,recheck}});
 if(initial.kind!=='result'||!initial.correctOutcome)throw Error('Correction should be eligible');
 expect(initial.outcome).toMatchObject({status:'partially_completed',verified:1,required:2,
  objectives:[{id:'o1',status:'verified'},{id:'o2',status:'partial',retryEligible:true}]});
 const rejected=await initial.correctOutcome(['o1'],controller.signal);
 expect(rejected.message).toContain('not eligible');
 expect(recheck).not.toHaveBeenCalled();
 const corrected=await initial.correctOutcome(['o2'],controller.signal);
 expect(corrected.outcome.objectives[0]).toEqual(initial.outcome?.objectives[0]);
 expect(corrected.outcome.objectives[1].retryEligible).toBeUndefined();
 expect(corrected.outcome.status).toBe(mode==='grows'?'completed':'partially_completed');
 if(mode==='grows'){
  expect(corrected.message).toContain('3. Third');
  expect(journalCorrection).toHaveBeenLastCalledWith(expect.objectContaining({phase:'verified',operation:'list_items',objectiveId:'o2'}),'completed');
 }else expect(journalCorrection).not.toHaveBeenCalled();
 await initial.correctOutcome(['o2'],new AbortController().signal);
 expect(recheck).toHaveBeenCalledTimes(1);
 expect(input.tools.search).toHaveBeenCalledTimes(1);
 expect(input.decide).toHaveBeenCalledTimes(1);
 expect(verify).toHaveBeenCalledTimes(3);
});

it('retries only a failed page summary and preserves earlier navigation without running later writes',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'}]);
 const retrySummary=vi.fn(async()=>({summary:'One grounded result.',observationId:'fresh-summary'}));
 const journalCorrection=vi.fn(async()=>{});
 const navigate=vi.fn(async()=>({status:'verified' as const,summary:'Opened the approved page.'}));
 const result=await runBrowserAgent({...input,goal:'Open the site, summarize the page, then draft a message',taskId:'fixture',
  modelObjectives:[
   {id:'o1',requirement:'navigate',dependsOn:[],source:'Open the site',target:'site-1',
    authority:{kind:'navigate',destination:{reference:'example.org',key:'example org',tab:'current',literal:undefined,follow:undefined,explicitSite:true}}},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'summarize the page',authority:{kind:'summary'}},
   {id:'o3',requirement:'unverified_follow_up',dependsOn:['o2'],source:'draft a message',authority:{kind:'unsupported'}},
  ],
  summarizePage:async()=>undefined,retrySummary,journalCorrection,tools:{...input.tools,navigate}});
 if(result.kind!=='result'||!result.correctOutcome)throw Error('Summary retry was not offered');
 expect(result.outcome?.objectives[1]).toMatchObject({id:'o2',retryEligible:true});
 await result.correctOutcome(['o1'],new AbortController().signal);
 expect(retrySummary).not.toHaveBeenCalled();
 const retried=await result.correctOutcome(['o2'],new AbortController().signal);
 expect(retried).toMatchObject({message:'One grounded result.\n\nNo other objective was retried.',
  outcome:{status:'partially_completed',verified:2,required:3}});
 expect(retried.outcome.objectives[0]).toEqual(result.outcome?.objectives[0]);
 expect(retried.outcome.objectives[1]).toMatchObject({status:'verified',evidence:{kind:'read',observationId:'fresh-summary'}});
 expect(journalCorrection).toHaveBeenCalledTimes(2);
 await result.correctOutcome(['o2'],new AbortController().signal);
 expect(retrySummary).toHaveBeenCalledTimes(1);
 expect(navigate).toHaveBeenCalledTimes(1);
 expect(input.tools.draft).not.toHaveBeenCalled();
});

describe('registered tool execution',()=>{
 it('rejects malformed tool arguments before checkpoint or dispatch',async()=>{
  const malformed={kind:'draft',observation:'o',element:'e1',text:'Hello',submit:true} as AgentDecision;
  const {input}=fixture([malformed,{kind:'draft',observation:'o',element:'e1',text:'Hello'},{kind:'finish',status:'done',message:'Done'}]);
  await runBrowserAgent(input);
  expect(input.tools.draft).toHaveBeenCalledTimes(1);
  expect(input.tools.draft).toHaveBeenCalledWith({kind:'draft',observation:'o',element:'e1',text:'Hello'});
  expect(input.checkpoint).toHaveBeenCalledTimes(2);
 });
 it('rejects ineligible tools and repeated invocation',async()=>{
  const {ExecutableToolRegistry}=await import('./tool-registry');
  const {input}=fixture([]);
  const registry=new ExecutableToolRegistry(input.tools);
  expect(registry.describe(['tab']).map(row=>row.kind)).toEqual(['tab']);
  expect(()=>registry.prepare({kind:'tab',operation:'new'},['wait'])).toThrow();
  const invocation=registry.prepare({kind:'tab',operation:'new'},['tab']);
  await invocation.execute();
  await expect(invocation.execute()).rejects.toThrow(/already dispatched/);
  expect(input.tools.tab).toHaveBeenCalledTimes(1);
 });
});

it('executes composed tab tools only after verified navigation',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'}]);
 const {bindObjectiveAuthority}=await import('./objective-authority');
 const goal='Open GitHub in this tab; then mute this tab; then zoom in once';
 const modelObjectives=bindObjectiveAuthority([
  {id:'o1',capability:'navigate',dependsOn:[],source:'Open GitHub in this tab',args:{destination:'GitHub',placement:'current'}},
  {id:'o2',capability:'tab',dependsOn:['o1'],source:'mute this tab',args:{operation:'mute',count:1}},
  {id:'o3',capability:'tab',dependsOn:['o2'],source:'zoom in once',args:{operation:'zoom_in',count:1}},
 ],goal,()=> 'site-1');
 const result=await runBrowserAgent({...input,goal,modelObjectives,
  captureResourceOutput:async()=>({outputKey:'page',page:{tabId:1,windowId:1,documentId:'doc',sourceKey:'a'.repeat(64)}}),validateResourceOutput:async()=>true});
 expect(input.tools.navigate).toHaveBeenCalledTimes(1);
 expect(input.tools.tab.mock.calls).toHaveLength(2);
 expect(result.kind==='result'&&result.outcome?.status).toBe('completed');
});

describe('live failure regressions: deterministic tab progression',()=>{
 it('executes the exact authorized mute/zoom sequence with no model calls',async()=>{
  const {input}=fixture([]);
  const diagnostic=vi.fn();
  const result=await runBrowserAgent({...input,goal:'Mute this tab and zoom in once.',diagnostic});
  expect(input.decide).not.toHaveBeenCalled();
  expect(input.tools.tab.mock.calls).toEqual([[{kind:'tab',operation:'mute'}],[{kind:'tab',operation:'zoom_in'}]]);
  expect(result).toMatchObject({outcome:{status:'completed',verified:2}});
  expect(diagnostic.mock.calls.filter(([d])=>d.stage==='planning').every(([d])=>d.provider==='deterministic')).toBe(true);
 });
 it('does not advance past an unverified first tab effect',async()=>{
  const {input}=fixture([]);
  const tab=vi.fn(async()=>({status:'uncertain' as const,summary:'Unable to verify mute'}));
  const result=await runBrowserAgent({...input,goal:'Mute this tab and zoom in once.',tools:{...input.tools,tab}});
  expect(input.decide).not.toHaveBeenCalled();
  expect(tab).toHaveBeenCalledTimes(1);
  expect(result).not.toMatchObject({outcome:{status:'completed'}});
 });
 it('does not verify completion on a missing catalog item',async()=>{
  const {input}=fixture([{kind:'resolve_item',observation:'o',referenceType:'position',value:'4',group:''}]);
  const resolve_item=vi.fn(async()=>({status:'blocked' as const,code:'INVALID_TARGET' as const,summary:'No eligible visible item matched.'}));
  const diagnostic=vi.fn();
  const result=await runBrowserAgent({...input,goal:'Play the fourth video',contextualAction:'play_media',
   observe:async()=>({id:'o',elements:[{id:'e1',kind:'link' as const,purpose:'navigation' as const}],
    items:[{id:'e1',observationId:'o',title:'First video',kind:'video' as const,position:1,groupId:'g1',collection:'content' as const}]}),
   tools:{...input.tools,resolve_item},diagnostic});
  expect(resolve_item).toHaveBeenCalledTimes(1);
  expect(input.tools.play_media).not.toHaveBeenCalled();
  expect(result).not.toMatchObject({outcome:{status:'completed'}});
  expect(diagnostic.mock.calls.some(([d])=>d.stage==='completion'&&d.verification==='verified')).toBe(false);
 });
});

describe('deterministic grounded search',()=>{
 it.each(['google','youtube'] as const)('preserves the exact authorized %s query and allocation without a provider decision',async engine=>{
  const {input}=fixture([]);
  const query='React official documentation';
  const result=await runBrowserAgent({...input,goal:'Open a new tab and search '+engine+' for '+query,
   authorizedSearch:{engine,query,placement:'new',hasFollowUp:false}});
  expect(input.decide).not.toHaveBeenCalled();
  const chosen=engine==='google'?input.tools.search:input.tools.youtube_search;
  expect(chosen).toHaveBeenCalledTimes(1);
  expect(chosen).toHaveBeenCalledWith({kind:engine==='google'?'search':'youtube_search',text:query,placement:'new'});
  expect(result).toMatchObject({outcome:{status:'completed',verified:1}});
 });
 it('consumes a bound search objective after navigation and does not reconstruct its query',async()=>{
  const {input}=fixture([{kind:'navigate',candidate:'site-1'}]);
  const {bindObjectiveAuthority}=await import('./objective-authority');
  const goal='Open Google in this tab; then search for React official documentation';
  const modelObjectives=bindObjectiveAuthority([
   {id:'o1',capability:'navigate',dependsOn:[],source:'Open Google in this tab',args:{destination:'Google',placement:'current'}},
   {id:'o2',capability:'catalog_search',dependsOn:['o1'],source:'search for React official documentation',args:{query:'React official documentation',placement:'current'}},
  ],goal,()=> 'site-1');
  const result=await runBrowserAgent({...input,goal,modelObjectives,
   captureResourceOutput:async()=>({outputKey:'page',page:{tabId:1,windowId:1,documentId:'doc',sourceKey:'a'.repeat(64)}}),validateResourceOutput:async()=>true});
  expect(input.tools.navigate).toHaveBeenCalledTimes(1);
  expect(input.tools.search).toHaveBeenCalledWith({kind:'search',text:'React official documentation',placement:'current'});
  expect(input.decide).not.toHaveBeenCalled();
  expect(result).toMatchObject({outcome:{status:'completed',verified:2}});
 });
 it('does not replay an uncertain authorized search',async()=>{
  const {input}=fixture([]);
  const search=vi.fn(async()=>({status:'uncertain' as const,summary:'Search destination was not verified'}));
  const result=await runBrowserAgent({...input,goal:'Open a new tab and search Google for React',
   authorizedSearch:{engine:'google',query:'React',placement:'new',hasFollowUp:false},tools:{...input.tools,search}});
  expect(input.decide).not.toHaveBeenCalled();
  expect(search).toHaveBeenCalledTimes(1);
  expect(result).not.toMatchObject({outcome:{status:'completed'}});
 });
});

describe('section navigation prerequisite',()=>{
 it('journals a bound section navigation without counting it as summary completion',async()=>{
  const {input}=fixture([]);
  let reached=false;
  const navigate=vi.fn(async()=>{reached=true;return {status:'verified' as const,summary:'Section page opened'}});
  const journal=vi.fn(async(_event:import('../context/contracts').JournalEvent)=>{});
  const result=await runBrowserAgent({...input,taskId:crypto.randomUUID(),goal:'Find the section about Hooks and summarize it in three points',
   modelObjectives:[{id:'o1',requirement:'summarize_page',dependsOn:[],source:'Find the section about Hooks and summarize it in three points',authority:{kind:'summary',heading:'Hooks',count:3}}],
   prepareSectionNavigation:async()=>reached?undefined:'site-1',summarizePage:async()=>undefined,
   journal,tools:{...input.tools,navigate}});
  expect(navigate).toHaveBeenCalledOnce();
  expect(input.decide).not.toHaveBeenCalled();
  expect(result).not.toMatchObject({outcome:{status:'completed'}});
  expect(journal.mock.calls.some(([e])=>e.operation==='section_link_open'&&e.phase==='verified'&&!e.objectiveVerified)).toBe(true);
 });
 it('finishes only after the section read is verified',async()=>{
  const {input}=fixture([]);
  let reached=false;
  const navigate=vi.fn(async()=>{reached=true;return {status:'verified' as const,summary:'Section page opened'}});
  const result=await runBrowserAgent({...input,goal:'Find the section about Hooks and summarize it',
   modelObjectives:[{id:'o1',requirement:'summarize_page',dependsOn:[],source:'Find the section about Hooks and summarize it',authority:{kind:'summary',heading:'Hooks'}}],
   prepareSectionNavigation:async()=>reached?undefined:'site-1',summarizePage:async()=>reached?'Verified source summary':undefined,
   tools:{...input.tools,navigate}});
  expect(navigate).toHaveBeenCalledOnce();
  expect(result).toMatchObject({outcome:{status:'completed',verified:1}});
 });
});

it('blocks a dependent tab operation when the verified page has changed',async()=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'}]);
 const {bindObjectiveAuthority}=await import('./objective-authority');
 const goal='Open GitHub in this tab; then mute this tab';
 const modelObjectives=bindObjectiveAuthority([
  {id:'o1',capability:'navigate',dependsOn:[],source:'Open GitHub in this tab',args:{destination:'GitHub',placement:'current'}},
  {id:'o2',capability:'tab',dependsOn:['o1'],source:'mute this tab',args:{operation:'mute',count:1}},
 ],goal,()=> 'site-1');
 const result=await runBrowserAgent({...input,goal,modelObjectives,
  captureResourceOutput:async()=>({outputKey:'page',page:{tabId:1,windowId:1,documentId:'doc',sourceKey:'a'.repeat(64)}}),validateResourceOutput:async()=>false});
 expect(input.tools.navigate).toHaveBeenCalledOnce();
 expect(input.tools.tab).not.toHaveBeenCalled();
 expect(result).toMatchObject({outcome:{status:'partially_completed',verified:1}});
});

describe('private mailbox pagination dispatch accounting',()=>{
 it('journals each page advance before clicking and verifies only a refreshed page',async()=>{
  const {input}=fixture([]);
  const events:JournalEvent[]=[];
  const dispatch=vi.fn(async()=>{
   expect(events.at(-1)).toMatchObject({operation:'mail_page_advance',phase:'dispatching',objectiveId:'o2'});
   return 'verified' as const;
  });
  const result=await runBrowserAgent({...input,taskId:crypto.randomUUID(),standaloneNavigation:true,
   deterministicPlan:()=>({kind:'navigate',candidate:'site-1'}),journal:async event=>{events.push(event)},
   mailApplications:async(_signal,advance)=>{
    expect(await advance(dispatch)).toBe('verified');
    expect(await advance(dispatch)).toBe('verified');
    expect(await advance(dispatch)).toBe('not_dispatched');
    return {message:'Synthetic private employer names',complete:true,verified:true};
   }});
  const pages=events.filter(row=>row.operation==='mail_page_advance');
  expect(pages.map(row=>row.phase)).toEqual(['dispatching','verified','dispatching','verified']);
  expect(pages[0].actionId).not.toBe(pages[2].actionId);
  expect(pages.every(row=>!row.objectiveVerified)).toBe(true);
  expect(result).toMatchObject({private:true,outcome:{status:'completed'}});
  expect(JSON.stringify(events)).not.toContain('Synthetic private employer names');
  expect(input.decide).not.toHaveBeenCalled();
  expect(dispatch).toHaveBeenCalledTimes(2);
 });
 it('reserves one Gmail native search separately from pagination and cannot promote its receipt to a completed scan',async()=>{
  const {input}=fixture([]);
  const events:JournalEvent[]=[];
  const dispatch=vi.fn(async()=>{
   expect(events.at(-1)).toMatchObject({operation:'mail_native_search',phase:'dispatching',objectiveId:'o2'});
   return 'verified' as const;
  });
  const paginate=vi.fn(async()=> 'verified' as const);
  const result=await runBrowserAgent({...input,taskId:crypto.randomUUID(),standaloneNavigation:true,
   deterministicPlan:()=>({kind:'navigate',candidate:'site-1'}),journal:async event=>{events.push(event)},
   mailApplications:async(_signal,advance)=>{
    expect(await advance(dispatch,'mail_native_search')).toBe('verified');
    expect(await advance(dispatch,'mail_native_search')).toBe('not_dispatched');
    expect(await advance(paginate)).toBe('verified');
    expect(await advance(paginate)).toBe('verified');
    return {message:'Private date search left unverified mail rows',complete:false,verified:true};
   }});
  expect(result).toMatchObject({private:true,outcome:{status:'partially_completed',verified:1}});
  expect(events.filter(row=>row.operation==='mail_native_search').map(row=>row.phase)).toEqual(['dispatching','verified']);
  expect(events.some(row=>row.operation==='mail_native_search'&&row.objectiveVerified)).toBe(false);
  expect(events.some(row=>row.operation==='mail_applications'&&row.phase==='verified')).toBe(false);
  expect(dispatch).toHaveBeenCalledOnce();
  expect(paginate).toHaveBeenCalledTimes(2);
 });
 it('stops before paging when the Gmail native search may have run without verified results',async()=>{
  const {input}=fixture([]);
  const events:JournalEvent[]=[];
  const dispatch=vi.fn(async()=> 'uncertain' as const);
  const notCalled=vi.fn(async()=> 'verified' as const);
  const result=await runBrowserAgent({...input,taskId:crypto.randomUUID(),standaloneNavigation:true,
   deterministicPlan:()=>({kind:'navigate',candidate:'site-1'}),journal:async event=>{events.push(event)},
   mailApplications:async(_signal,advance)=>{
    expect(await advance(dispatch,'mail_native_search')).toBe('uncertain');
    expect(await advance(notCalled,'mail_native_search')).toBe('not_dispatched');
    expect(await advance(notCalled)).toBe('not_dispatched');
    return {message:'Unverified Gmail date search',complete:false,verified:false};
   }});
  expect(result).toMatchObject({private:true,outcome:{status:'uncertain'}});
  expect(events.filter(row=>row.operation==='mail_native_search').map(row=>row.phase)).toEqual(['dispatching','uncertain']);
  expect(dispatch).toHaveBeenCalledOnce();
  expect(notCalled).not.toHaveBeenCalled();
 });
 it('does not retry or claim completeness after a possible unverified click',async()=>{
  const {input}=fixture([]);
  const events:JournalEvent[]=[];
  const dispatch=vi.fn(async()=> 'uncertain' as const);
  const result=await runBrowserAgent({...input,taskId:crypto.randomUUID(),standaloneNavigation:true,
   deterministicPlan:()=>({kind:'navigate',candidate:'site-1'}),journal:async event=>{events.push(event)},
   mailApplications:async(_signal,advance)=>{
    expect(await advance(dispatch)).toBe('uncertain');
    expect(await advance(dispatch)).toBe('not_dispatched');
    return {message:'One page inspected',complete:false,verified:true};
   }});
  expect(events.filter(row=>row.operation==='mail_page_advance').map(row=>row.phase)).toEqual(['dispatching','uncertain']);
  expect(events.some(row=>row.operation==='mail_applications'&&row.phase==='verified')).toBe(false);
  expect(result).toMatchObject({private:true,outcome:{status:'uncertain'}});
  expect(dispatch).toHaveBeenCalledTimes(1);
 });
});

it('fails closed on an invalid objective graph before observing, planning or dispatching',async()=>{
 const {input}=fixture([]);
 const observe=vi.fn(input.observe);
 const diagnostic=vi.fn();
 const result=await runBrowserAgent({...input,observe,diagnostic,modelObjectives:[
  {id:'o1',requirement:'tab',dependsOn:['o2'],source:'Open a tab',authority:{kind:'tab',operation:'new'}},
  {id:'o2',requirement:'tab',dependsOn:['o1'],source:'Mute the tab',authority:{kind:'tab',operation:'mute'}},
 ]});
 expect(result.message).toContain('No browser action ran');
 expect(observe).not.toHaveBeenCalled();
 expect(input.decide).not.toHaveBeenCalled();
 expect(input.tools.tab).not.toHaveBeenCalled();
 expect(diagnostic).toHaveBeenCalledWith(expect.objectContaining({stage:'validation',terminalReason:'blocked',sideEffect:'none'}));
});

describe('journaled section and list discovery',()=>{
 it('reserves bounded list scrolls independently of the actual verified read',async()=>{
  const {input}=fixture([]);
  const events:JournalEvent[]=[];
  const dispatch=vi.fn(async()=>{
   expect(events.at(-1)).toMatchObject({phase:'dispatching',operation:'discovery_scroll',objectiveId:'o1'});
   return 'verified' as const;
  });
  const answer=await runBrowserAgent({...input,taskId:'discovery-test',goal:'Show the first two items',
   journal:async e=>{events.push(e)},listOutcome:{requiresSearch:false,expectedCount:2,
    verify:async (obs,_,scroll)=>{
     expect(await scroll(dispatch)).toBe('verified');
     expect(await scroll(dispatch)).toBe('verified');
     expect(await scroll(dispatch)).toBe('not_dispatched');
     return {observationId:obs.id,titles:['First','Second']};
    }}});
  expect(answer).toMatchObject({outcome:{status:'completed',verified:1}});
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(events.filter(e=>e.phase==='verified').map(e=>[e.operation,e.actionId,e.objectiveVerified])).toEqual([
   ['discovery_scroll',2,undefined],['discovery_scroll',3,undefined],['list_items',4,true],
  ]);
 });
 it.each(['uncertain','throw'] as const)('does not retry or summarize when the section scroll is %s',async outcome=>{
  const {input}=fixture([]);
  const events:JournalEvent[]=[];
  const dispatch=vi.fn(async()=>{
   if(outcome==='throw')throw Error('Chrome lost the response');
   return 'uncertain' as const;
  });
  const summarizePage=vi.fn<NonNullable<Parameters<typeof runBrowserAgent>[0]['summarizePage']>>(async(_obs,_signal,scroll)=>{
   await scroll(dispatch);
   expect(await scroll(dispatch)).toBe('not_dispatched');
   return 'This summary must not be accepted';
  });
  const result=await runBrowserAgent({...input,taskId:'summary-scroll-test',goal:'Summarize this page',
   modelObjectives:[{id:'o1',requirement:'summarize_page',dependsOn:[],source:'Summarize this page',authority:{kind:'summary'}}],
   journal:async e=>{events.push(e)},summarizePage});
  expect(result.message).toContain('movement could not be verified');
  expect(summarizePage).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(events.map(e=>[e.operation,e.phase])).toEqual([['discovery_scroll','dispatching'],['discovery_scroll','uncertain']]);
 });
 it('settles cancellation before entering the scroll without calling Chrome',async()=>{
  const {controller,input}=fixture([]);
  const events:JournalEvent[]=[];
  const dispatch=vi.fn(async()=> 'verified' as const);
  await expect(runBrowserAgent({...input,taskId:'cancelled-scroll',goal:'Show the first two items',
   journal:async e=>{events.push(e);if(e.phase==='dispatching')controller.abort()},
   listOutcome:{requiresSearch:false,expectedCount:2,verify:async(_obs,_signal,scroll)=>{await scroll(dispatch);return undefined}},
  })).rejects.toThrow();
  expect(dispatch).not.toHaveBeenCalled();
  expect(events.map(e=>e.phase)).toEqual(['dispatching','not_dispatched']);
 });
});

it.each(['verified','replaced','uncertain'] as const)('binds the later read to %s playback evidence',async mode=>{
 const {input}=fixture([]);
 const player={tabId:9,windowId:1,documentId:'video-doc',sourceKey:'a'.repeat(64)};
 const play=vi.fn(async()=>mode==='uncertain'?{status:'uncertain' as const,summary:'Playback unverified'}:
  {status:'verified' as const,summary:'Playing',contextualTargetVerified:true as const,browserTabId:9});
 const capture=vi.fn(async()=>({outputKey:'playback_page' as const,page:player}));
 const validate=vi.fn(async()=>mode==='verified');
 const summarizePage=vi.fn(async()=> 'Visible playback page details');
 const result=await runBrowserAgent({...input,goal:'Play the first video; then summarize this page',
  modelObjectives:[
   {id:'o1',requirement:'play_media',dependsOn:[],source:'Play the first video',authority:{kind:'item',action:'play',position:1,placement:'current'}},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'summarize this page',authority:{kind:'summary'},
    input:{type:'objective_output',outputKey:'playback_page',objectiveId:'o1',revision:1}},
  ],observe:async()=>({...observation,resolvedItem:'video',elements:[{id:'video',kind:'link',purpose:'video_result'}],
   items:[{id:'video',observationId:'o',title:'First video',kind:'video',position:1,groupId:'g1',collection:'content'}]}),
  deterministicPlan:ctx=>ctx.observation.resolvedItem==='video'?
   {kind:'play_media',observation:ctx.observation.id,element:'video'}:undefined,
  tools:{...input.tools,play_media:play},captureResourceOutput:capture,validateResourceOutput:validate,summarizePage});
 expect(input.decide).not.toHaveBeenCalled();
 expect(play).toHaveBeenCalledTimes(1);
 if(mode!=='uncertain'){
  expect(capture).toHaveBeenCalledWith('playback_page',9);
  expect(validate).toHaveBeenCalledWith(expect.objectContaining({outputKey:'playback_page',page:player,objectiveId:'o1',actionId:1,revision:1}),'o2','active');
 }else expect(capture).not.toHaveBeenCalled();
 if(mode==='verified'){
  expect(summarizePage).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({outcome:{status:'completed',verified:2}});
 }else{
  expect(summarizePage).not.toHaveBeenCalled();
  expect(result).not.toMatchObject({outcome:{status:'completed'}});
 }
});

it.each(['verified','replaced','unbound','not_found'] as const)('requires a verified and %s document read before changing the tab',async mode=>{
 const {input}=fixture([]);
 const page={tabId:9,windowId:1,documentId:'docs',sourceKey:'a'.repeat(64)};
 const read={kind:'page_match' as const,count:2};
 const capture=vi.fn(async()=>mode==='unbound'?undefined:{outputKey:'read_page' as const,page,read});
 const validate=vi.fn(async()=>mode!=='replaced');
 const summarizePage=vi.fn(async()=>mode==='not_found'?undefined:'Two verified page matches');
 const result=await runBrowserAgent({...input,goal:'Find caches on this page; then mute this tab',
  modelObjectives:[
   {id:'o1',requirement:'summarize_page',dependsOn:[],source:'Find caches on this page',authority:{kind:'page_discovery',query:'caches'}},
   {id:'o2',requirement:'tab',dependsOn:['o1'],source:'mute this tab',authority:{kind:'tab',operation:'mute'},
    input:{type:'objective_output',outputKey:'read_page',objectiveId:'o1',revision:1}},
  ],captureResourceOutput:capture,validateResourceOutput:validate,summarizePage});
 if(mode==='not_found')expect(capture).not.toHaveBeenCalled();
 else expect(capture).toHaveBeenCalledWith('read_page',undefined,'o');
 if(mode==='verified'||mode==='replaced')expect(validate).toHaveBeenCalledWith(expect.objectContaining({page,read,objectiveId:'o1',observationId:'o'}),'o2','active');
 else expect(validate).not.toHaveBeenCalled();
 if(mode==='verified'){
  expect(input.tools.tab).toHaveBeenCalledOnce();
  expect(result).toMatchObject({outcome:{status:'completed',verified:2}});
 }else{
  expect(input.tools.tab).not.toHaveBeenCalled();
  expect(result).not.toMatchObject({outcome:{status:'completed'}});
 }
});

it('records cancellation after browser dispatch as uncertain, with no repeat or dependent read',async()=>{
 const {controller,input}=fixture([{kind:'navigate',candidate:'site-1'},{kind:'navigate',candidate:'site-1'}]);
 const events:JournalEvent[]=[];
 const navigate=vi.fn(async()=>{
  expect(events.at(-1)).toMatchObject({operation:'navigate',phase:'dispatching'});
  controller.abort();
  controller.signal.throwIfAborted();
  return {status:'verified' as const,summary:'Unexpected success'};
 });
 const summarizePage=vi.fn(async()=> 'This read should not happen');
 await expect(runBrowserAgent({...input,taskId:'cancel-after-dispatch',goal:'Open example.com; then summarize this page',
  navigationTargets:['site-1'],tools:{...input.tools,navigate},summarizePage,journal:async e=>{events.push(e)},
  modelObjectives:[
   {id:'o1',requirement:'navigate',dependsOn:[],source:'Open example.com',target:'site-1',authority:{kind:'navigate',destination:{reference:'example.com',key:'example com',tab:'new',literal:'https://example.com',follow:undefined,explicitSite:true}}},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'summarize this page',authority:{kind:'summary'},
    input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}},
  ],
 })).rejects.toThrow();
 expect(navigate).toHaveBeenCalledOnce();
 expect(summarizePage).not.toHaveBeenCalled();
 expect(events.map(e=>[e.operation,e.phase])).toEqual([['navigate','dispatching'],['navigate','uncertain']]);
 expect(input.checkpoint).toHaveBeenLastCalledWith(expect.objectContaining({inFlight:true}));
});

it('reports deterministic counts, observation and dispatch timings, and the exact terminal state without page text',async()=>{
 const {input}=fixture([]);
 const diagnostic=vi.fn();
 const result=await runBrowserAgent({...input,goal:'Mute this tab',taskId:'diagnostic-test',diagnostic,
  tabObjective:{operation:'mute',count:1},observe:async()=>({...observation,text:['PAGE_TEXT_UNSAFE_TO_EXPORT']})});
 expect(result).toMatchObject({outcome:{status:'completed'}});
 const events=diagnostic.mock.calls.map(([e])=>e);
 expect(events).toEqual(expect.arrayContaining([
  expect.objectContaining({stage:'observation',durationMs:expect.any(Number)}),
  expect.objectContaining({stage:'execution',dispatchState:'verified',durationMs:expect.any(Number),objectiveId:'o1'}),
  expect.objectContaining({stage:'completion',terminalReason:'verified',providerDecisions:0,deterministicDecisions:1,durationMs:expect.any(Number)}),
 ]));
 expect(JSON.stringify(events)).not.toMatch(/PAGE_TEXT_UNSAFE_TO_EXPORT|Mute this tab/);
});

it('records an acknowledged legacy handoff without crediting its browser objective',async()=>{
 const {input}=fixture([{kind:'research',text:'local fixtures'},{kind:'finish',status:'done',message:'Finished.'}]);
 const journal=vi.fn(async (_event:JournalEvent)=>{});
 const diagnostic=vi.fn();
 const research=vi.fn(async()=>({status:'verified' as const,summary:'Handoff acknowledged.',handoff:true as const}));
 const result=await runBrowserAgent({...input,goal:'Research local fixtures',taskId:crypto.randomUUID(),journal,diagnostic,
  tools:{...input.tools,research}});
 expect(result).toEqual({kind:'handoff'});
 expect(research).toHaveBeenCalledTimes(1);
 expect(journal.mock.calls.map(([event])=>[event.phase,event.objectiveVerified])).toEqual([
  ['dispatching',undefined],['verified',undefined],
 ]);
 expect(diagnostic.mock.calls.some(([event])=>event.sideEffect==='confirmed')).toBe(false);
 expect(input.checkpoint.mock.lastCall?.[0]).toEqual({history:[],inFlight:false});
 expect(input.decide).toHaveBeenCalledTimes(1);
});

it.each(['verified','missing-topic','missing-content','stale','no-receipt','wrong-kind','wrong-count'] as const)('dispatches related search only from a %s typed section output',async mode=>{
 const {localObjectiveProposal,bindObjectiveAuthority}=await import('./objective-authority');
 const {input}=fixture([]);
 const goal='Summarize the section about useEffect in two points; then search YouTube for tutorials about that section in a new tab';
 const plan=bindObjectiveAuthority(localObjectiveProposal(goal)!,goal,()=>undefined);
 const page={tabId:9,windowId:1,documentId:'docs',sourceKey:'a'.repeat(64)};
 const outcome=await runBrowserAgent({...input,goal,modelObjectives:plan,
  summarizePage:async()=> 'A summary of the verified section',
  captureResourceOutput:async()=>mode==='no-receipt'?undefined:{outputKey:'read_page',page,
   read:{kind:mode==='wrong-kind'?'page_summary':'section_summary',count:mode==='wrong-count'?1:2,...(mode==='missing-topic'?{}:{topicKey:'b'.repeat(64),
    ...(['missing-content','wrong-kind'].includes(mode)?{}:{contentKey:'c'.repeat(64)})})}},
  validateResourceOutput:async()=>mode!=='stale'});
 expect(input.decide).not.toHaveBeenCalled();
 if(mode==='verified'){
  expect(input.tools.youtube_search).toHaveBeenCalledOnce();
  expect(input.tools.youtube_search).toHaveBeenCalledWith(expect.objectContaining({text:'useEffect tutorials',placement:'new'}));
  expect(outcome).toMatchObject({outcome:{status:'completed',verified:2}});
 }else{
  expect(input.tools.youtube_search).not.toHaveBeenCalled();
  expect(outcome).not.toMatchObject({outcome:{status:'completed'}});
  if(mode==='wrong-kind'||mode==='wrong-count'){
   expect(outcome).toMatchObject({outcome:{verified:0}});
   expect(JSON.stringify(outcome)).toContain('did not match the requested kind or quantity');
  }
 }
});

it.each(['verified','uncertain'] as const)('accounts for reviewed catalog expansion %s before resolving the named link',async phase=>{
 const {input}=fixture([]);
 const journal=vi.fn(async(_event:JournalEvent)=>{});
 const goal='Open the link titled Advanced on this page';
 const modelObjectives=[{id:'o1',requirement:'open_link' as const,dependsOn:[],source:goal,
  authority:{kind:'named_item' as const,action:'open' as const,title:'Advanced',placement:'current' as const}}];
 let expanded=false;
 const click=vi.fn(async()=>phase);
 const outcome=await runBrowserAgent({...input,taskId:crypto.randomUUID(),goal,modelObjectives,journal,
  observe:async()=>({...observation,elements:[...observation.elements,{id:'e3',kind:'link' as const}]}),
  discoverMore:async(_observation,_signal,reserve)=>{
   if(expanded)return;
   expanded=true;
   return reserve(click);
  },
  deterministicPlan:async()=>({kind:'open_link',observation:observation.id,element:'e3',placement:'current'}),
  tools:{...input.tools,open_link:vi.fn(async()=>({status:'verified' as const,contextualTargetVerified:true as const,summary:'Opened'}))}});
 expect(click).toHaveBeenCalledOnce();
 const expansion=journal.mock.calls.map(([event])=>event).filter(event=>event.operation==='expand');
 expect(expansion.map(event=>event.phase)).toEqual(['dispatching',phase]);
 expect(expansion.every(event=>!event.objectiveVerified)).toBe(true);
 if(phase==='verified')expect(outcome).toMatchObject({outcome:{status:'completed'}});
 else {
  expect(outcome.message).toContain('nothing was opened');
  expect(journal.mock.calls.some(([event])=>event.operation==='open_link')).toBe(false);
 }
});

it('allows separately requested reads on verified page evidence after a miss but never a later browser write',async()=>{
 const {localObjectiveProposal,bindObjectiveAuthority}=await import('./objective-authority');
 const {input}=fixture([]);
 const goal='Open https://example.com/notes in this tab; then find teardown on this page; separately find cache rules on this page; separately find refresh on this page; then mute this tab';
 const plan=bindObjectiveAuthority(localObjectiveProposal(goal)!,goal,()=> 'site-1');
 expect(plan.map(o=>o.authority.kind)).toEqual(['navigate','page_discovery','page_discovery','page_discovery','tab']);
 const taskId=crypto.randomUUID();
 const journal=vi.fn(async(_event:JournalEvent)=>{});
 const page={tabId:7,windowId:1,documentId:'same-document',sourceKey:'f'.repeat(64)};
 let current='';
 const prepareSectionNavigation=vi.fn(async()=>undefined);
 const unexpectedMovement=vi.fn(async()=> 'verified' as const);
 const outcome=await runBrowserAgent({...input,goal,taskId,modelObjectives:plan,journal,prepareSectionNavigation,
  focus:async objective=>{current=objective?.id??''},
  deterministicPlan:async()=>current==='o1'?{kind:'navigate',candidate:'site-1'}:undefined,
  captureResourceOutput:async kind=>kind==='read_page'?{outputKey:'read_page',page,read:{kind:'page_match',count:1}}:{outputKey:'page',page},
  validateResourceOutput:async()=>true,
  summarizePage:async(_obs,_signal,scroll)=>{
   if(current==='o2')return;
   expect(await scroll(unexpectedMovement)).toBe('not_dispatched');
   return current==='o3'?'Cache rules verified.':'Refresh verified.';
  },
 });
 expect(input.tools.navigate).toHaveBeenCalledTimes(1);
 expect(input.tools.tab).not.toHaveBeenCalled();
 expect(input.decide).not.toHaveBeenCalled();
 expect(prepareSectionNavigation).toHaveBeenCalledTimes(1);
 expect(unexpectedMovement).not.toHaveBeenCalled();
 expect(journal.mock.calls.filter(([event])=>event.phase==='verified').map(([event])=>[event.objectiveId,event.operation])).toEqual([
  ['o1','navigate'],['o3','page_summary'],['o4','page_summary'],
 ]);
 expect(outcome).toMatchObject({message:expect.stringContaining('No later action was taken.'),
  outcome:{status:'partially_completed',verified:3,required:5}});
 expect(outcome.message).toContain('Cache rules verified.');
 expect(outcome.message).toContain('Refresh verified.');
});

it.each(['verified','uncertain'] as const)('accounts for catalog page navigation without claiming the item is open (%s)',async phase=>{
 const {input}=fixture([]);
 const events:JournalEvent[]=[];
 const move=vi.fn(async()=>{
  expect(events.at(-1)).toMatchObject({operation:'navigate',phase:'dispatching',objectiveId:'o1'});
  return phase;
 });
 let attempted=false;
 const result=await runBrowserAgent({...input,goal:'Open the link titled Fault tolerance',taskId:'catalog-page-lookup',
  modelObjectives:[{id:'o1',requirement:'open_link',dependsOn:[],source:'Open the link titled Fault tolerance',
   authority:{kind:'named_item',action:'open',title:'Fault tolerance',placement:'current'}}],
  journal:async event=>{events.push(event)},
  discoverMore:async(_observation,_signal,reserve)=>{
   if(attempted)return;
   attempted=true;
   const outcome=await reserve(move,'catalog_page');
   expect(await reserve(move,'catalog_page')).toBe('not_dispatched');
   return outcome;
  },deterministicPlan:()=>({kind:'finish',status:'partial',message:'Requested link was not found.'})});
 expect(move).toHaveBeenCalledTimes(1);
 expect(events).toMatchObject([{operation:'navigate',phase:'dispatching'},{operation:'navigate',phase}]);
 expect(events.some(row=>row.objectiveVerified)).toBe(false);
 expect(result).toMatchObject({kind:'result'});
 if(result.kind==='result')expect(result.outcome?.status).not.toBe('completed');
 expect(input.tools.open_link).not.toHaveBeenCalled();
 expect(input.decide).not.toHaveBeenCalled();
});


it.each(['document','rank'] as const)('does not credit a mismatched typed list %s before opening an item',async mode=>{
 const {input}=fixture([]);
 const page={tabId:1,windowId:1,documentId:'original',sourceKey:'a'.repeat(64)};
 const result=await runBrowserAgent({...input,goal:'Search Google for React; then list the first two results; then open the second result',
  modelObjectives:[
   {id:'o1',requirement:'catalog_search',dependsOn:[],source:'Search Google for React',authority:{kind:'search',engine:'google',query:'React',placement:'current'}},
   {id:'o2',requirement:'list_items',dependsOn:['o1'],source:'list the first two results',authority:{kind:'list',count:2},
    input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}},
   {id:'o3',requirement:'open_link',dependsOn:['o2','o1'],source:'open the second result',authority:{kind:'item',action:'open',position:2,placement:'current'},
    input:{type:'objective_output',objectiveId:'o2',revision:1,outputKey:'collection'},
    additionalInputs:[{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}]},
  ],captureResourceOutput:async()=>({outputKey:'page',page}),validateResourceOutput:async()=>true,
  listOutcome:{expectedCount:2,requiresSearch:true,verify:async obs=>({
   observationId:obs.id,titles:['First','Second'],positions:[1,2],
   collection:{id:crypto.randomUUID(),kind:'search_results',tabId:1,documentId:mode==='document'?'replacement':'original',
    sourceKey:page.sourceKey,createdAt:Date.now(),items:[
     {id:crypto.randomUUID(),identity:'b'.repeat(64),position:1},
     {id:crypto.randomUUID(),identity:'c'.repeat(64),position:mode==='rank'?3:2},
    ]},
  })}});
 expect(input.tools.search).toHaveBeenCalledTimes(1);
 expect(input.tools.open_link).not.toHaveBeenCalled();
 expect(result).toMatchObject({outcome:{status:'partially_completed',verified:1,required:3}});
});


it('rejects a substituted page discovery receipt before its dependent list runs',async()=>{
 const {input}=fixture([]);
 const page={tabId:1,windowId:1,documentId:'original',sourceKey:'a'.repeat(64)};
 const verifyList=vi.fn(async()=>undefined);
 const result=await runBrowserAgent({...input,goal:'Search Google for React; then find React on this page; then list the first two results',
  modelObjectives:[
   {id:'o1',requirement:'catalog_search',dependsOn:[],source:'Search Google for React',authority:{kind:'search',engine:'google',query:'React',placement:'current'}},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'find React on this page',authority:{kind:'page_discovery',query:'React'},
    input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}},
   {id:'o3',requirement:'list_items',dependsOn:['o2'],source:'list the first two results',authority:{kind:'list',count:2},
    input:{type:'objective_output',objectiveId:'o2',revision:1,outputKey:'read_page'}},
  ],captureResourceOutput:async kind=>kind==='read_page'?
   {outputKey:'read_page',page:{...page,documentId:'replacement'},read:{kind:'page_match',count:1}}:{outputKey:'page',page},
  validateResourceOutput:async()=>true,summarizePage:async()=> 'React found.',
  listOutcome:{expectedCount:2,requiresSearch:true,verify:verifyList}});
 expect(input.tools.search).toHaveBeenCalledTimes(1);
 expect(verifyList).not.toHaveBeenCalled();
 expect(result).toMatchObject({outcome:{status:'partially_completed',verified:1,required:3}});
});


it.each([{tabId:2},{windowId:2},{documentId:'replacement'},{sourceKey:'d'.repeat(64)}])(
 'rejects substituted dependent paragraph proof before a later list (%j)',async mutation=>{
 const {input}=fixture([]);
 const page={tabId:1,windowId:1,documentId:'original',sourceKey:'a'.repeat(64)};
 const verifyList=vi.fn(async()=>undefined);
 let current='';
 const result=await runBrowserAgent({...input,goal:'Find the heading Install; quote the next two paragraphs under that heading; then list two items',
  modelObjectives:[
   {id:'o1',requirement:'summarize_page',dependsOn:[],source:'Find the heading Install',authority:{kind:'exact_heading',heading:'Install'}},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'quote the next two paragraphs under that heading',
    authority:{kind:'heading_paragraphs',heading:'Install',producer:'o1',count:2},
    input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'read_page'}},
   {id:'o3',requirement:'list_items',dependsOn:['o2'],source:'list two items',authority:{kind:'list',count:2},
    input:{type:'objective_output',objectiveId:'o2',revision:1,outputKey:'read_page'}},
  ],focus:async objective=>{current=objective?.id??''},
  captureResourceOutput:async()=>current==='o1'?
   {outputKey:'read_page',page,read:{kind:'exact_heading',count:1,topicKey:'b'.repeat(64)}}:
   {outputKey:'read_page',page:{...page,...mutation},read:{kind:'bound_paragraphs',count:2,topicKey:'c'.repeat(64)}},
  validateResourceOutput:async()=>true,summarizePage:async()=> 'Verified read.',
  listOutcome:{expectedCount:2,requiresSearch:false,verify:verifyList}});
 expect(verifyList).not.toHaveBeenCalled();
 expect(result).toMatchObject({outcome:{status:'partially_completed',verified:1,required:3}});
});

it.each(['verified','foreign-task','wrong-observation'] as const)('gates response reads on the %s submission receipt',async mode=>{
 const {input}=fixture([{kind:'navigate',candidate:'site-1'},{kind:'draft',observation:'o',element:'e1',text:'Summarize this page.'},
  {kind:'send_prompt',observation:'o',element:'e2'}]);
 const taskId=crypto.randomUUID();
 const verifyPromptResponse=vi.fn(async()=>({status:'verified' as const}));
 await runBrowserAgent({...input,taskId,goal:'Open ChatGPT and ask for a summary',verifyPromptResponse,
  observe:async()=>({...observation,elements:[{id:'e1',kind:'editable',purpose:'composer'},observation.elements[1]]}),
  captureSubmissionEvidence:()=>({taskId:mode==='foreign-task'?crypto.randomUUID():taskId,
   submitObservationId:mode==='wrong-observation'?'other':'o',turnKey:crypto.randomUUID(),previousUserCount:0,
   page:{tabId:7,windowId:2,documentId:'pinned-document',sourceKey:'b'.repeat(64)}})});
 expect(input.tools.send_prompt).toHaveBeenCalledTimes(1);
 if(mode==='verified')expect(verifyPromptResponse).toHaveBeenCalledWith(input.signal,expect.objectContaining({
  taskId,actionId:3,revision:1,submitObservationId:'o',
 }));
 else expect(verifyPromptResponse).not.toHaveBeenCalled();
});

it('does not consult a provider when a bound action has no locally verified input path',async()=>{
 const {input}=fixture([{kind:'open_link',observation:'o',element:'e3',placement:'current'}]);
 const result=await runBrowserAgent({...input,goal:'Open the second item',modelObjectives:[
  {id:'o1',requirement:'open_link',source:'Open the second item',dependsOn:[],authority:{kind:'item',action:'open',position:2,placement:'current'}},
 ],observe:async()=>({...observation,elements:[...observation.elements,{id:'e3',kind:'link'}]})});
 expect(result).toMatchObject({outcome:{status:'failed',verified:0}});
 expect(input.decide).not.toHaveBeenCalled();
 expect(input.tools.open_link).not.toHaveBeenCalled();
});

it('schedules exact authored composer text and its separately authorized send through the registry',async()=>{
 const {input}=fixture([]);
 const diagnostic=vi.fn(),journal=vi.fn(async(_e:JournalEvent)=>{});
 const literal='Grounded text, not a reconstruction.';
 const result=await runBrowserAgent({...input,goal:'Type a prompt: “'+literal+'”; then submit it',taskId:crypto.randomUUID(),diagnostic,journal,
  modelObjectives:[
   {id:'o1',requirement:'draft',source:'Type a prompt',dependsOn:[],authority:{kind:'draft'}},
   {id:'o2',requirement:'send_prompt',source:'Submit it',dependsOn:['o1'],authority:{kind:'send'}},
  ],
  composer:objective=>({literal,verifiedDraft:objective?.id==='o2'}),
  observe:async()=>({...observation,elements:[{id:'e1',kind:'editable',purpose:'composer'},observation.elements[1]]}),
 });
 expect(result).toMatchObject({outcome:{status:'completed',verified:2}});
 expect(input.decide).not.toHaveBeenCalled();
 expect(input.tools.draft).toHaveBeenCalledExactlyOnceWith({kind:'draft',observation:'o',element:'e1',text:literal});
 expect(input.tools.send_prompt).toHaveBeenCalledExactlyOnceWith({kind:'send_prompt',observation:'o',element:'e2'});
 expect(journal.mock.calls.map(([e])=>[e.operation,e.phase])).toEqual([
  ['draft','dispatching'],['draft','verified'],['send_prompt','dispatching'],['send_prompt','verified'],
 ]);
 expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(literal);
});

it('settles a reserved action as not dispatched if its typed resource changes during reservation',async()=>{
 const {input}=fixture([]);
 let replaced=false;
 const events:JournalEvent[]=[];
 const page={tabId:5,windowId:1,documentId:'original',sourceKey:'d'.repeat(64)};
 const result=await runBrowserAgent({...input,goal:'Open example.com in this tab; then mute this tab',taskId:crypto.randomUUID(),
  modelObjectives:[
   {id:'o1',requirement:'navigate',source:'Open example.com in this tab',target:'site-1',dependsOn:[],
    authority:{kind:'navigate',destination:{reference:'example.com',key:'example com',tab:'current',literal:'https://example.com',follow:undefined,explicitSite:true}}},
   {id:'o2',requirement:'tab',source:'Mute this tab',dependsOn:['o1'],authority:{kind:'tab',operation:'mute'},
    input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}},
  ],
  captureResourceOutput:async()=>({outputKey:'page',page}),
  validateResourceOutput:async()=>!replaced,
  journal:async e=>{events.push(e);if(e.operation==='tab'&&e.phase==='dispatching')replaced=true},
 });
 expect(input.tools.navigate).toHaveBeenCalledOnce();
 expect(input.tools.tab).not.toHaveBeenCalled();
 expect(input.decide).not.toHaveBeenCalled();
 expect(result).toMatchObject({outcome:{status:'partially_completed',verified:1}});
 expect(events.slice(-2).map(e=>e.phase)).toEqual(['dispatching','not_dispatched']);
});

it('answers a stable question in one planner call without claiming a browser action',async()=>{
 const {input}=fixture([{kind:'finish',status:'answer',message:'New Delhi.'}]);
 const result=await runBrowserAgent({...input,goal:'What is the capital of India?'});
 expect(result.message).toBe('New Delhi.');
 expect(input.decide).toHaveBeenCalledOnce();
 expect(input.tools.navigate).not.toHaveBeenCalled();
});
it('feeds a verified background search back to the planner without repeating it',async()=>{
 const {input}=fixture([{kind:'search',text:'agents-kart',placement:'background'},
  {kind:'finish',status:'done',message:'Results opened.'}]);
 const result=await runBrowserAgent({...input,goal:'Look up agents-kart in the background'});
 expect(result.message).toBe('Results opened.');
 expect(input.tools.search).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({placement:'background'}));
 expect(input.decide).toHaveBeenLastCalledWith(expect.objectContaining({
  history:[expect.objectContaining({kind:'search',status:'verified'})],
 }),expect.anything(),expect.anything());
});
it.each([true,false])('requests approval before an inferred tab operation and resumes only on approval (%s)',async approved=>{
 const {input}=fixture([{kind:'tab',operation:'unmute'},{kind:'finish',status:'done',message:'Audio restored.'}]);
 const reviewTabOperation=vi.fn(async()=>approved);
 const result=await runBrowserAgent({...input,goal:'Bring the sound back',reviewTabOperation});
 expect(reviewTabOperation).toHaveBeenCalledExactlyOnceWith('unmute');
 expect(input.tools.tab).toHaveBeenCalledTimes(approved?1:0);
 expect(input.decide).toHaveBeenCalledTimes(approved?2:1);
 expect(result.message).toContain(approved?'Audio restored':'canceled');
});
