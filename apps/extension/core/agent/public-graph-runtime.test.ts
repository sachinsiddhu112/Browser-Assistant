import {afterEach,describe,expect,it,vi} from 'vitest';
import {runChromeAgent} from './chrome-agent';
import type {BrowserAdapter,BrowserTab} from './browser-adapter';
import {semanticPage} from './semantic-page';
import {captureSectionEvidence} from './section-evidence';
import {capturePageDiscovery} from './page-discovery';
import {discoverResearchSources} from '../research';

const docs='https://example.org/manual';
const search='Search Google for compiler design',read='find Handbook on this page',mute='mute this tab';
const reflow=search+', once you’re done with that, '+read+'; then '+mute+'.';
const section='Summarize the section about Storage limits in two points; then open a new tab; then search YouTube for tutorials about that section in this tab';
const condition='If this page has a rendered heading titled “Install”, mute this tab.';
const unused=async()=>{throw Error('Unexpected browser operation');};
function fixture({changeSection=false,changeActiveSection=false,displace=false,wrongPlacement=false,missing=false,displaceAfterZoom=false,readReview,derivedReview}: {changeSection?:boolean;changeActiveSection?:boolean;displace?:boolean;wrongPlacement?:boolean;missing?:boolean;displaceAfterZoom?:boolean;readReview?:'approve'|'cancel'|'invalid-local';derivedReview?:'approve'|'cancel'|'changed'}={}){
 const memory:Record<string,unknown>={};
 vi.stubGlobal('navigator',{locks:{request:async (_name:unknown,_options:unknown,callback:(lock:object)=>Promise<unknown>)=>callback({})}});
 vi.stubGlobal('browser',{storage:{local:{get:async()=>({})},session:{
  get:async(key:string)=>({[key]:memory[key]}),
  set:async(update:Record<string,unknown>)=>Object.assign(memory,update),
  remove:async(key:string)=>delete memory[key],
 }},permissions:{contains:async()=>true},scripting:{executeScript:async()=>[{documentId:'d3',result:[]}]}});
 const prompts=vi.fn(async(raw:string)=>{
  const input=JSON.parse(raw);
  const native=input.goal?.startsWith('Search this website for ');
  if(input.mode==='objectives')return JSON.stringify({decision:{version:1,objectives:[
   {id:'o1',capability:'catalog_search',source:native?search.replace('Google','this website'):search,dependsOn:[],
    args:{query:native?'this website for compiler design':'compiler design',placement:wrongPlacement?'new':'current'}},
   {id:'o2',capability:'summarize_page',source:read,dependsOn:['o1'],args:{instruction:read}},
   {id:'o3',capability:'tab',source:mute,dependsOn:['o2'],args:{operation:'mute',count:1}},
  ]}});
  if(input.instruction==='Summarize the visible document')return JSON.stringify({points:['Ten slots.','Reset after expiry.']});
  throw Error('Unexpected planner call');
 });
 const firstRead='Find Handbook on this page',secondRead='find Appendix on this page';
 const reviewedReadGoal=firstRead+' and once you’re done with that, '+secondRead+'.';
 const review=vi.fn(async()=>readReview==='approve');
 const external=vi.fn(async(_url:unknown,init?:RequestInit)=>{
  const input=JSON.parse(String(init?.body));
  if(readReview!=='approve'||input.mode!=='objectives'||input.goal!==reviewedReadGoal)throw Error('Unexpected cloud objective call');
  return Response.json({decision:{version:1,objectives:[firstRead,secondRead].map((source,index)=>({
   id:'o'+(index+1),capability:'summarize_page',dependsOn:index?['o1']:[],source,args:{instruction:source},
  }))}});
 });
 vi.stubGlobal('fetch',external);
 vi.stubGlobal('LanguageModel',{availability:async()=>readReview==='approve'||readReview==='cancel'?'unavailable':'available',create:async()=>({destroy(){},prompt:prompts})});
 const tabs=new Map<number,BrowserTab>([[1,{id:1,index:0,windowId:8,active:true,url:docs,status:'complete',mutedInfo:{muted:false}}]]);
 const get=(id:number)=>tabs.get(id)!;
 let created=false,predicateReads=0,sectionReads=0,derivedChanged=false;
 const reviewDerived=vi.fn(async()=>{
  derivedChanged=derivedReview==='changed';
  return derivedReview!=='cancel';
 });
 const createTab=vi.fn(async(windowId:number)=>{
  created=true;
  tabs.set(1,{...get(1),active:false});
  const result={id:2,index:1,windowId,active:true,url:'about:blank',status:'complete'};
  tabs.set(2,result);return result;
 });
 const navigateTab=vi.fn(async(id:number,url:string)=>{
  tabs.set(id,{...get(id),url});return get(id);
 });
 const setMuted=vi.fn(async(id:number,muted:boolean)=>{tabs.set(id,{...get(id),mutedInfo:{muted}});return get(id);});
 let zoom=1;
 const setZoom=vi.fn(async(_id:number,value:number)=>{zoom=value});
 const enablePerTabZoom=vi.fn(async(_id:number)=>{});
 const doc=(id:number)=>get(id).url===docs?'d1':id===1?'d2':'d3';
 const executeScript=(async({func,target,args}:any)=>{
  const documentId=doc(target.tabId);
  if(func===semanticPage&&args[1].kind==='observe')return [{documentId,result:{
   id:args[1].id,kind:'observation',items:[],elements:[],text:[],canSend:false,
  }}];
  if(func===discoverResearchSources)return [{documentId,result:[]}];
  if(func===capturePageDiscovery)return [{documentId,result:{status:'verified',matches:[{label:'Compiler Handbook',kind:'heading',terms:['handbook']}]}}];
  if(func===captureSectionEvidence){
   if(args[1]==='Storage limits'||args[1]===2){
    sectionReads++;
    return [{documentId,result:{status:'verified',heading:'Storage limits',
     excerpts:derivedChanged||created&&changeSection||changeActiveSection&&sectionReads>2?['Changed excerpt.']:['Ten slots.','Reset after expiry.']}}];
   }
   predicateReads++;
   return [{documentId,result:missing?{status:'missing'}:{status:'verified',heading:'Install',excerpts:[],
    headingWitness:displace&&predicateReads>2||displaceAfterZoom&&zoom>1?'replaced':'original'}}];
  }
  throw Error('Unexpected DOM tool: '+func.name);
 }) as BrowserAdapter['executeScript'];
 const adapter:BrowserAdapter={
  listTabs:async({active})=>[...tabs.values()].filter(tab=>active===undefined||tab.active===active),
  getTab:async id=>get(id),createTab,navigateTab,setMuted,executeScript,
  bindDocument:async({tabId,documentIds})=>{
   const id=doc(tabId);
   if(documentIds&&!documentIds.includes(id))throw Error('Document changed');
   return {tabId,documentIds:[id]};
  },
  activateTab:unused,closeTab:unused,getZoom:async()=>zoom,getZoomSettings:async()=>({mode:'automatic',scope:'per-tab'}),setZoom,enablePerTabZoom,
 };
 const task=(goal:string)=>runChromeAgent({adapter,goal,windowId:8,signal:new AbortController().signal,
  selectSite:unused,selectItem:unused,reviewSite:unused,reviewDraft:reviewDerived,startResearch:unused,startApplication:unused,startYouTube:unused,
  progress:()=>{},reviewCloudObjectives:readReview?review:undefined,
 });
 return {task,prompts,external,review,reviewDerived,reviewedReadGoal,createTab,navigateTab,setMuted,setZoom,get};
}

afterEach(()=>vi.unstubAllGlobals());
describe('public objective compositions run through the Chrome agent',()=>{
 it.each([false,true])('executes ordered conditional settings against one pinned heading (drift %s)',async displaceAfterZoom=>{
  const f=fixture({displaceAfterZoom});
  const result=await f.task('If this page has a rendered heading titled “Install”, make this page a little larger and quiet this tab.');
  expect(result).toMatchObject({kind:'result',outcome:{
   status:displaceAfterZoom?'partially_completed':'completed',verified:displaceAfterZoom?2:3,required:3,
  }});
  expect(f.setZoom).toHaveBeenCalledExactlyOnceWith(1,1.1);
  if(displaceAfterZoom)expect(f.setMuted).not.toHaveBeenCalled();
  else expect(f.setMuted).toHaveBeenCalledExactlyOnceWith(1,true);
  expect(f.prompts).not.toHaveBeenCalled();
  expect(f.external).not.toHaveBeenCalled();
  expect(f.navigateTab).not.toHaveBeenCalled();
 });
 it.each(['approve','cancel','invalid-local'] as const)('reviews public read interpretation before cloud disclosure: %s',async readReview=>{
  const f=fixture({readReview});
  const result=await f.task(f.reviewedReadGoal);
  if(readReview==='approve'){
   expect(result).toMatchObject({kind:'result',outcome:{status:'completed',verified:2,required:2}});
   expect(f.external).toHaveBeenCalledTimes(1);
  }else{
   expect(f.external).not.toHaveBeenCalled();
  }
  expect(f.review).toHaveBeenCalledTimes(readReview==='invalid-local'?0:1);
  expect(f.navigateTab).not.toHaveBeenCalled();
 });
 it.each(['approve','cancel','changed'] as const)('only sends reviewed and freshly verified section-derived arguments: %s',async derivedReview=>{
  const f=fixture({derivedReview});
  const task='Summarize the second section in two points; then search YouTube for tutorials about that topic';
  const result=await f.task(task);
  expect(f.reviewDerived).toHaveBeenCalledExactlyOnceWith({
   origin:'https://www.youtube.com',label:'Search using the verified section heading',text:'Storage limits tutorials',operation:'site_search',
  });
  if(derivedReview==='approve'){
   expect(result).toMatchObject({kind:'result',outcome:{status:'completed',verified:2,required:2}});
   expect(f.navigateTab).toHaveBeenCalledExactlyOnceWith(1,'https://www.youtube.com/results?search_query=Storage%20limits%20tutorials');
  }else{
   expect(result).toMatchObject({kind:'result',outcome:{status:'partially_completed',verified:1,required:2}});
   expect(f.navigateTab).not.toHaveBeenCalled();
  }
  expect(f.external).not.toHaveBeenCalled();
 });
 it.each(['approve','cancel','changed'] as const)('reviews the exact Google argument derived from the section: %s',async derivedReview=>{
  const f=fixture({derivedReview});
  const task='Summarize the second section in two points; then search Google for that topic in this tab';
  const result=await f.task(task);
  expect(f.reviewDerived).toHaveBeenCalledExactlyOnceWith({
   origin:'https://www.google.com',label:'Search using the verified section heading',text:'Storage limits',operation:'site_search',
  });
  if(derivedReview==='approve'){
   expect(result).toMatchObject({kind:'result',outcome:{status:'completed',verified:2,required:2}});
   expect(f.navigateTab).toHaveBeenCalledExactlyOnceWith(1,'https://www.google.com/search?q=Storage%20limits');
  }else{
   expect(result).toMatchObject({kind:'result',outcome:{status:'partially_completed',verified:1,required:2}});
   expect(f.navigateTab).not.toHaveBeenCalled();
  }
  expect(f.external).not.toHaveBeenCalled();
 });
 it.each([false,true])('uses the exact current section before sending the authored query (drift %s)',async changeActiveSection=>{
  const f=fixture({changeActiveSection});
  const result=await f.task('Summarize the section about Storage limits in two points; then search YouTube for tutorials about that section in this tab');
  expect(result).toMatchObject({kind:'result',outcome:{status:changeActiveSection?'partially_completed':'completed',verified:changeActiveSection?1:2,required:2}});
  if(changeActiveSection)expect(f.navigateTab).not.toHaveBeenCalled();
  else expect(f.navigateTab).toHaveBeenCalledExactlyOnceWith(1,'https://www.youtube.com/results?search_query=Storage%20limits%20tutorials');
  expect(f.createTab).not.toHaveBeenCalled();
  expect(f.external).not.toHaveBeenCalled();
 });
 it('reviews the exact destination and stops the entire chain on refusal',async()=>{
  const f=fixture({derivedReview:'cancel'});
  await f.task(reflow);
  expect(f.reviewDerived).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
   origin:'https://www.google.com/search?q=compiler%20design',text:'compiler design',operation:'short_command',
  }));
  expect(f.navigateTab).not.toHaveBeenCalled();
  expect(f.setMuted).not.toHaveBeenCalled();
 });
 it('executes one bounded mixed plan through typed observations instead of a second planner',async()=>{
  const f=fixture();
  const output=await f.task(reflow);
  expect(output).toMatchObject({kind:'result',outcome:{status:'completed',verified:3,required:3}});
  expect(f.prompts).toHaveBeenCalledTimes(1);
  expect(f.navigateTab).toHaveBeenCalledExactlyOnceWith(1,'https://www.google.com/search?q=compiler%20design');
  expect(f.setMuted).toHaveBeenCalledExactlyOnceWith(1,true);
  expect(f.createTab).not.toHaveBeenCalled();
  expect(f.external).not.toHaveBeenCalled();
 });
 it('runs no prefix of a plan with model-altered tab placement',async()=>{
  const f=fixture({wrongPlacement:true});
  expect(await f.task(reflow)).toMatchObject({kind:'result',message:expect.stringContaining('No step ran.')});
  expect(f.setMuted).not.toHaveBeenCalled();
  expect(f.createTab).not.toHaveBeenCalled();
  expect(f.navigateTab).not.toHaveBeenCalled();
 });
 it('does not redirect a verified site-native command to an external search engine',async()=>{
  const f=fixture();
  const output=await f.task(reflow.replace('Search Google','Search this website'));
  expect(output).toMatchObject({kind:'result',message:expect.stringContaining('No step ran.')});
  expect(f.prompts).toHaveBeenCalledTimes(1);
  expect(f.external).not.toHaveBeenCalled();
  expect(f.navigateTab).not.toHaveBeenCalled();
  expect(f.createTab).not.toHaveBeenCalled();
  expect(f.setMuted).not.toHaveBeenCalled();
 });
 it.each([false,true])('uses exact verified inactive source and destination receipts (drift %s)',async changeSection=>{
  const f=fixture({changeSection});
  const output=await f.task(section);
  expect(output).toMatchObject({kind:'result',outcome:{status:changeSection?'partially_completed':'completed',verified:changeSection?2:3,required:3}});
  expect(f.createTab).toHaveBeenCalledTimes(1);
  expect(f.get(1).url).toBe(docs);
  if(changeSection)expect(f.navigateTab).not.toHaveBeenCalled();
  else expect(f.navigateTab).toHaveBeenCalledExactlyOnceWith(2,'https://www.youtube.com/results?search_query=Storage%20limits%20tutorials');
  expect(f.prompts).toHaveBeenCalledTimes(1);
  expect(f.external).not.toHaveBeenCalled();
 });
 it.each([false,true])('keeps the non-adjacent source and allocated target through independent ordered steps (drift %s)',async changeSection=>{
  const f=fixture({changeSection});
  const command=section.replace('; then open','; then find slots on this page; then open')
   .replace('; then search','; then mute this tab; then search');
  const output=await f.task(command);
  expect(output).toMatchObject({kind:'result',outcome:{status:changeSection?'partially_completed':'completed',verified:changeSection?4:5,required:5}});
  expect(f.createTab).toHaveBeenCalledTimes(1);
  expect(f.setMuted).toHaveBeenCalledExactlyOnceWith(2,true);
  expect(f.get(1).url).toBe(docs);
  if(changeSection)expect(f.navigateTab).not.toHaveBeenCalled();
  else expect(f.navigateTab).toHaveBeenCalledExactlyOnceWith(2,'https://www.youtube.com/results?search_query=Storage%20limits%20tutorials');
  expect(f.prompts).toHaveBeenCalledTimes(1);
  expect(f.external).not.toHaveBeenCalled();
 });
 it.each(['match','missing','displaced'])('validates an exact heading before a scoped conditional setting: %s',async mode=>{
  const f=fixture({missing:mode==='missing',displace:mode==='displaced'});
  const output=await f.task(condition);
  expect(output).toMatchObject({kind:'result',outcome:{status:mode==='match'?'completed':mode==='missing'?'failed':'partially_completed',
   verified:mode==='match'?2:mode==='missing'?0:1,required:2}});
  if(mode==='match')expect(f.setMuted).toHaveBeenCalledExactlyOnceWith(1,true);
  else expect(f.setMuted).not.toHaveBeenCalled();
  expect(f.navigateTab).not.toHaveBeenCalled();
  expect(f.createTab).not.toHaveBeenCalled();
  expect(f.prompts).not.toHaveBeenCalled();
  expect(f.external).not.toHaveBeenCalled();
 });
});
