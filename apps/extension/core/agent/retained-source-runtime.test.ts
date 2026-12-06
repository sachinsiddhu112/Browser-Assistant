import {afterEach,expect,it,vi} from 'vitest';
import {runChromeAgent} from './chrome-agent';
import type {BrowserAdapter,BoundDocument} from './browser-adapter';
import {rememberNavigation} from '../context/navigation-provenance';
import {sessionAttemptsKey} from '../context/session-attempts';
import {SessionResources} from '../context/resource-registry';
import {referenceKey} from './item-catalog';
import {beginChatTurn,chatKey,freshChat} from '../working-chat';

function storage(onSet?:(values:Record<string,unknown>)=>void){
 const rows:Record<string,unknown>={};
 return {
  get:async(keys:string|string[]|null)=>structuredClone(keys===null?rows:Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,rows[k]]))),
  set:async(values:Record<string,unknown>)=>{Object.assign(rows,structuredClone(values));onSet?.(values)},
  remove:async(keys:string|string[])=>{for(const key of Array.isArray(keys)?keys:[keys])delete rows[key]},
 };
}
afterEach(()=>vi.unstubAllGlobals());

async function setup(mode:'lost-reply'|'replacement'|'switch-drift',historical?:'verified'|'foreign',override?:string){
 const windowId=2,goal=override??(historical?'Return to a previous website and find indexes on this page':
  'Return to the original source tab and find indexes on this page');
 const baseline=beginChatTurn(freshChat(),goal);
 const source={tabId:11,url:'https://example.com/catalog',documentId:'source-witness'};
 const destination={tabId:12,url:'https://example.com/article',documentId:'destination-witness'};
 const unrelated={tabId:13,url:'https://example.com/other',documentId:'unrelated'};
 const pages=[source,destination,unrelated],attemptKey=sessionAttemptsKey(windowId);
 let active=destination.tabId;
 let reserveCount=0;
 const session=storage(values=>{
  if(values[attemptKey])reserveCount++;
  if(reserveCount===1&&mode==='replacement')source.documentId='changed at reservation';
 });
 await session.set({[chatKey(windowId)]:baseline.chat});
 await rememberNavigation(session,windowId,{chatId:baseline.chat.id,taskId:crypto.randomUUID(),objectiveId:'o1',actionId:2},
  source,destination,undefined,{operation:'open_link',placement:'new',rank:1,itemKey:'a'.repeat(64),objectiveRevision:1});
 const fail=()=>{throw Error('Unexpected provider or browser effect')};
 const reads:number[]=[];
 const activate=vi.fn(async(id:number)=>{
  // Simulation distinguishes the action effect from its acknowledgment.
  active=mode==='switch-drift'?unrelated.tabId:id;
  throw Error('Browser lost activation acknowledgment');
 });
 const snapshot=(page:typeof source,index=pages.indexOf(page))=>({id:page.tabId,windowId,index,url:page.url,status:'complete',active:page.tabId===active});
 const adapter:BrowserAdapter={
  listTabs:async query=>pages.map(snapshot).filter(tab=>(query.windowId===undefined||query.windowId===windowId)&&
   (query.active===undefined||query.active===tab.active)),
  getTab:async tabId=>{
   const page=pages.find(row=>row.tabId===tabId);
   if(!page)throw Error('No tab');
   return snapshot(page);
  },
  bindDocument:async target=>{
   const page=pages.find(row=>row.tabId===target.tabId);
   if(!page||target.documentIds&&target.documentIds[0]!==page.documentId)throw Error('Stale document');
   return {tabId:target.tabId,documentIds:[page.documentId]};
  },
  executeScript:(async({target,func,args}:{target:BoundDocument;func:Function;args:[string,{id:string}|string]})=>{
   const page=pages.find(row=>row.tabId===target.tabId);
   if(!page||page.url!==args[0]||page.documentId!==target.documentIds[0])throw Error('Unverified document script');
   if(func.name==='semanticPage'&&typeof args[1]!=='string')return [{frameId:0,documentId:page.documentId,
    result:{kind:'observation',id:args[1].id,elements:[],text:[],items:[]}}];
   if(func.name==='capturePageDiscovery'&&(args[1]==='indexes'||args[1]==='retries')){
    reads.push(target.tabId);
    return [{frameId:0,documentId:page.documentId,result:{status:'verified',matches:[{label:'Original catalog '+args[1],kind:'heading',terms:[args[1]]}]}}];
   }
   return fail();
  }) as BrowserAdapter['executeScript'],
  activateTab:activate,createTab:fail,navigateTab:fail,closeTab:fail,setMuted:fail,getZoom:fail,getZoomSettings:fail,setZoom:fail,enablePerTabZoom:fail,
 };
 vi.stubGlobal('navigator',{locks:{request:async(_key:string,options:unknown,fn?:Function)=>
  fn?fn({}):(options as Function)({})}});
 vi.stubGlobal('browser',{storage:{session,local:storage()},permissions:{contains:async()=>true}});
 vi.stubGlobal('fetch',fail);
 let targetResource:string|undefined;
 if(historical){
  const sessions=new SessionResources(session),registry=await sessions.open(windowId,baseline.chat.id);
  const page=registry.record({...source,browserSessionId:registry.browserSessionId,windowId,
   origin:new URL(source.url).origin,sourceKey:await referenceKey(source.url),observedAt:Date.now(),permission:true,blocked:false,active:false},
   crypto.randomUUID(),'public');
  if(!page)throw Error('Fixture resource missing');
  await sessions.remember(baseline.chat.id,page);
  targetResource=historical==='verified'?page.id:crypto.randomUUID();
 }
 const run=()=>runChromeAgent({adapter,windowId,goal,signal:new AbortController().signal,chatId:baseline.chat.id,targetResource,
  turnId:baseline.turn.id,progress:()=>{},selectSite:fail,selectItem:fail,reviewSite:fail,reviewDraft:fail,
  startResearch:fail,startApplication:fail,startYouTube:fail});
 return {run,reads,activate,source,attempts:async()=>(await session.get(attemptKey))[attemptKey]};
}

it('settles a lost activation acknowledgment through one actual-state check and reads only the retained document',async()=>{
 const f=await setup('lost-reply');
 const result=await f.run();
 expect(result).toMatchObject({kind:'result',outcome:{status:'completed',verified:2,required:2}});
 expect('message' in result&&result.message).toContain('Original catalog indexes');
 expect(f.activate).toHaveBeenCalledExactlyOnceWith(f.source.tabId);
 expect(f.reads).toEqual([f.source.tabId,f.source.tabId]);
});

it('stops if the source document changes after reservation, before invocation',async()=>{
 const f=await setup('replacement');
 const result=await f.run();
 expect(result).toMatchObject({kind:'result',outcome:{status:'failed',verified:0,required:2}});
 expect(f.activate).not.toHaveBeenCalled();
 expect(f.reads).toEqual([]);
 expect(JSON.stringify(await f.attempts())).toContain('not_dispatched');
});

it('never reads or retries if the expected source is not the actual active tab after a possibly dispatched switch',async()=>{
 const f=await setup('switch-drift');
 const result=await f.run();
 expect(result).toMatchObject({kind:'result',outcome:{status:'uncertain',verified:0,required:2}});
 expect(f.activate).toHaveBeenCalledExactlyOnceWith(f.source.tabId);
 expect(f.reads).toEqual([]);
 expect(JSON.stringify(await f.attempts())).toContain('uncertain');
});


it('uses only the selected identity from this conversation’s resource registry',async()=>{
 const f=await setup('lost-reply','verified');
 const result=await f.run();
 expect(result).toMatchObject({kind:'result',outcome:{status:'completed',verified:2,required:2}});
 expect(f.activate).toHaveBeenCalledExactlyOnceWith(f.source.tabId);
 expect(f.reads).toEqual([f.source.tabId,f.source.tabId]);

 const foreign=await setup('lost-reply','foreign');
 expect(await foreign.run()).toMatchObject({kind:'result',message:expect.stringMatching(/No tab was switched/)});
 expect(foreign.activate).not.toHaveBeenCalled();
 expect(foreign.reads).toEqual([]);
});


it('consumes two separately verified reads on a selected historical document, switching at most once',async()=>{
 const goal='Return to a previous website; then find indexes on this page; then find retries on this page';
 const f=await setup('lost-reply','verified',goal);
 const result=await f.run();
 expect(result).toMatchObject({kind:'result',outcome:{status:'completed',verified:3,required:3}});
 expect('message' in result&&result.message).toMatch(/indexes[\s\S]+retries/);
 expect(f.activate).toHaveBeenCalledExactlyOnceWith(f.source.tabId);
 expect(f.reads).toEqual(Array(4).fill(f.source.tabId));
 const foreign=await setup('lost-reply','foreign',goal);
 await foreign.run();
 expect(foreign.activate).not.toHaveBeenCalled();
 expect(foreign.reads).toEqual([]);
});
