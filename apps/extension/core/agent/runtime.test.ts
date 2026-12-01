import {describe,expect,it,vi} from 'vitest';
import {parseAgentDecision,type AgentDecision} from '@browser-assistant/shared';
import {runBrowserAgent} from './runtime';
const observation={id:'o',elements:[{id:'e1',kind:'editable' as const},{id:'e2',kind:'button' as const}]};
function fixture(steps:AgentDecision[]){
 const controller=new AbortController();
 const ok=async()=>({status:'verified' as const,summary:'Verified'});
 return {controller,input:{signal:controller.signal,goal:'Draft a question',observe:async()=>observation,
  decide:vi.fn(async()=>steps.shift()!),candidates:()=>[{id:'site-1'}],
  checkpoint:vi.fn(async()=>{}),progress:vi.fn(),
  tools:{send_prompt:vi.fn(ok),select_option:vi.fn(ok),search:vi.fn(ok),tab:vi.fn(ok),wait:vi.fn(ok),draft:vi.fn(ok),resolve:vi.fn(ok),navigate:vi.fn(ok),open_link:vi.fn(ok),expand:vi.fn(ok),scroll:vi.fn(ok)},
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
 it('does not navigate to an invented candidate',async()=>{
  const {input}=fixture([{kind:'navigate',candidate:'site-9'}]);
  expect((await runBrowserAgent(input)).message).toContain('did not match');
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
