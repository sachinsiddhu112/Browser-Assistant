import {describe,expect,it,vi} from 'vitest';
import type {BrowserAdapter,BrowserTab} from './browser-adapter';
import {compareTabHeadings,tabHeadingComparison} from './tab-comparison';

const current={id:5,windowId:7,index:0,active:true,url:'https://example.com/docs',status:'complete'} as const;
const other={id:8,windowId:7,index:1,active:false,url:'https://example.org/docs',status:'complete'} as const;
const fixture=(options:{tabs?:BrowserTab[];deny?:boolean;drift?:boolean;replace?:boolean}={})=>{
 const tabs=options.tabs??[current,other];
 const read=vi.fn<BrowserAdapter['executeScript']>().mockImplementation(async ({target})=>{
  const documentId=target.tabId===5?'current':'other';
  const headings=target.tabId===5?['Quick start','Browser guide']:options.drift&&read.mock.calls.length>2?['Replaced']:['Quick Start','Server guide'];
  return [{documentId,result:headings,frameId:0}];
 });
 const bindDocument=vi.fn<BrowserAdapter['bindDocument']>().mockImplementation(async target=>({
  tabId:target.tabId,documentIds:[target.tabId===5?'current':options.replace&&target.documentIds?'replacement':'other'],
 }));
 const switchTab=vi.fn();
 const adapter={listTabs:async()=>tabs,getTab:async(id:number)=>tabs.find(tab=>tab.id===id)!,
  bindDocument,executeScript:read,activateTab:switchTab} as unknown as BrowserAdapter;
 const run=(leftIndex?:number)=>compareTabHeadings({adapter,windowId:7,leftIndex,otherIndex:1,signal:new AbortController().signal,
  allowed:async tab=>!options.deny||tab.id===current.id,authorizePage:()=>true,
 });
 return {run,read,switchTab};
};
describe('two-parent local heading comparison',()=>{
 it('requires explicit heading scope and the other tab index, without accepting a trailing effect',()=>{
  expect(tabHeadingComparison('Compare the headings on this page with tab 2')).toEqual({otherIndex:1});
  expect(tabHeadingComparison('Compare headings in tabs 1 and 2')).toEqual({leftIndex:0,otherIndex:1});
  for(const bad of ['Compare the headings on this page with tab 0','Compare tab 2 and send the result',
   'Compare the headings on this page with tab 2 and click the first match','Compare headings on this page with https://example.org'])
   expect(tabHeadingComparison(bad)).toBeUndefined();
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
