import {describe,expect,it,vi} from 'vitest';
import {parseAgentDecision,type AgentDecision} from '@browser-assistant/shared';
import {runBrowserAgent} from './runtime';
const observation={id:'o',elements:[{id:'e1',kind:'editable' as const}]};
function fixture(steps:AgentDecision[]){
 const controller=new AbortController();
 const ok=async()=>({status:'verified' as const,summary:'Verified'});
 return {controller,input:{signal:controller.signal,goal:'Draft a question',observe:async()=>observation,
  decide:vi.fn(async()=>steps.shift()!),candidates:()=>[{id:'site-1'}],
  checkpoint:vi.fn(async()=>{}),progress:vi.fn(),
  tools:{draft:vi.fn(ok),resolve:vi.fn(ok),navigate:vi.fn(ok),open_link:vi.fn(ok),expand:vi.fn(ok),scroll:vi.fn(ok)},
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
 it('does not act on stale observations; uses the fresh target and stops after draft',async()=>{
  const {input}=fixture([{kind:'draft',observation:'old',element:'e1',text:'Hello'},
   {kind:'draft',observation:'o',element:'e1',text:'Hello'},{kind:'navigate',candidate:'site-1'}]);
  const result=await runBrowserAgent(input);
  expect(result.message).toContain('did not submit');
  expect(input.tools.draft).toHaveBeenCalledTimes(1);
  expect(input.tools.navigate).not.toHaveBeenCalled();
  expect(input.checkpoint).toHaveBeenCalledTimes(2);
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
