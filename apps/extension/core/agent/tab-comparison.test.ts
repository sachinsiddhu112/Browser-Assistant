import {describe,expect,it,vi} from 'vitest';
import type {BrowserAdapter,BrowserTab} from './browser-adapter';
import {compareTabHeadings,tabHeadingComparison} from './tab-comparison';

const current={id:5,windowId:7,index:0,active:true,url:'https://example.com/docs',title:'Browser Manual',status:'complete'} as const;
const other={id:8,windowId:7,index:1,active:false,url:'https://example.org/docs',title:'Server Manual',status:'complete'} as const;
const fixture=(options:{tabs?:BrowserTab[];deny?:boolean;drift?:boolean;replace?:boolean;changeTitle?:boolean}={})=>{
 const tabs:BrowserTab[]=options.tabs??[current,other];
 const read=vi.fn<BrowserAdapter['executeScript']>().mockImplementation(async ({target})=>{
  const documentId=target.tabId===5?'current':'other';
  if(options.changeTitle&&read.mock.calls.length===2)tabs.push({...other,id:22,index:3});
  const headings=target.tabId===5?['Quick start','Browser guide']:options.drift&&read.mock.calls.length>2?['Replaced']:['Quick Start','Server guide'];
  return [{documentId,result:headings,frameId:0}];
 });
 const bindDocument=vi.fn<BrowserAdapter['bindDocument']>().mockImplementation(async target=>({
  tabId:target.tabId,documentIds:[target.tabId===5?'current':options.replace&&target.documentIds?'replacement':'other'],
 }));
 const switchTab=vi.fn();
 const adapter={listTabs:async()=>tabs,getTab:async(id:number)=>tabs.find(tab=>tab.id===id)!,
  bindDocument,executeScript:read,activateTab:switchTab} as unknown as BrowserAdapter;
 const input={adapter,windowId:7,signal:new AbortController().signal,allowed:async(tab:BrowserTab)=>!options.deny||tab.id===current.id,authorizePage:()=>true};
 const run=(leftIndex?:number)=>compareTabHeadings({...input,leftIndex,otherIndex:1});
 const named=(leftTitle='Browser Manual',otherTitle='Server Manual')=>compareTabHeadings({...input,leftTitle,otherTitle});
 return {run,named,read,switchTab};
};
describe('two-parent local heading comparison',()=>{
 it('requires explicit heading scope and the other tab index, without accepting a trailing effect',()=>{
  expect(tabHeadingComparison('Compare the headings on this page with tab 2')).toEqual({otherIndex:1});
  expect(tabHeadingComparison('Compare headings in tabs 1 and 2')).toEqual({leftIndex:0,otherIndex:1});
  expect(tabHeadingComparison('Compare headings in tabs “Browser Manual” and "Server Manual".')).toEqual({leftTitle:'Browser Manual',otherTitle:'Server Manual'});
  for(const bad of ['Compare the headings on this page with tab 0','Compare tab 2 and send the result',
   'Compare the headings on this page with tab 2 and click the first match','Compare headings on this page with https://example.org',
   'Compare headings in tabs "Browser Manual" and "Server Manual" and then mute it'])
   expect(tabHeadingComparison(bad)).toBeUndefined();
 });
 it('compares two exact named public tabs without using the active tab or exposing private-title text',async()=>{
  const unrelated={...current,id:42,index:2,title:'Unrelated Private Label'};
  const {named,read,switchTab}=fixture({tabs:[{...current,active:false},other,unrelated]});
  const result=await named();
  expect(result.outcome.status).toBe('completed');
  expect(result.message).toContain('Only in the first named tab: Browser guide');
  expect(result.message).not.toContain(unrelated.title);
  expect(read.mock.calls.map(([options])=>options.target.tabId)).toEqual([5,8,5,8]);
  expect(switchTab).not.toHaveBeenCalled();
 });
 it('rejects initial or newly competing exact titles without disclosing mixed results',async()=>{
  const duplicate={...other,id:22,index:3};
  const ambiguous=fixture({tabs:[current,other,duplicate]});
  expect((await ambiguous.named()).message).toContain('Use tab numbers');
  expect(ambiguous.read).not.toHaveBeenCalled();
  const stale=fixture({changeTitle:true});
  const outcome=await stale.named();
  expect(outcome.outcome.verified).toBe(0);
  expect(outcome.message).not.toMatch(/Quick start|Browser guide|Server guide/);
  expect(stale.read).toHaveBeenCalledTimes(2);
 });
 it('never substitutes the active tab for an explicitly numbered source',async()=>{
  const {run,read,switchTab}=fixture({tabs:[{...current,active:false},other,{id:9,windowId:7,index:2,active:true,url:'https://example.com/unrelated',status:'complete'}]});
  expect((await run(0)).message).toContain('Only in tab 1: Browser guide');
  expect(read.mock.calls.map(([options])=>options.target.tabId)).toEqual([5,8,5,8]);
  expect((await run(1)).outcome.verified).toBe(0);
  expect(read).toHaveBeenCalledTimes(4);
  expect(switchTab).not.toHaveBeenCalled();
 });
 it('compares the two typed document receipts without switching tabs',async()=>{
  const {run,switchTab}=fixture();
  const result=await run();
  expect(result.outcome).toMatchObject({status:'completed',verified:3,required:3});
  expect(result.outcome.objectives[2].dependsOn).toEqual(['o1','o2']);
  expect(result.message).toContain('Shared headings: Quick start');
  expect(result.message).toContain('Only on the current page: Browser guide');
  expect(result.message).toContain('Only in tab 2: Server guide');
  expect(switchTab).not.toHaveBeenCalled();
 });
 it('requires both tabs to be allowed and public before capturing any text',async()=>{
  for(const config of [{deny:true},{tabs:[current,{...other,url:'https://example.org/private/docs'}]},
   {tabs:[current,{...other,pendingUrl:'https://example.org/future'}]}]){
   const {run,read}=fixture(config);
   const result=await run();
   expect(result.outcome.verified).toBe(0);
   expect(read).not.toHaveBeenCalled();
  }
 });
 it('does not disclose either read if a same-URL document or heading set changed',async()=>{
  for(const config of [{drift:true},{replace:true}]){
   const {run}=fixture(config);
   const result=await run();
   expect(result.outcome.verified).toBe(0);
   expect(result.message).not.toMatch(/Quick start|Browser guide|Server guide/);
  }
 });
});
