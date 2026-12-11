import {afterEach,expect,it,vi} from 'vitest';
import {ResearchDispatch,ResearchEffectUncertain} from './research-dispatch';
import {applicationDispatchKey,researchDispatchKey} from './context/session-attempts';

vi.mock('./page-access',()=>({
 assertSiteAccess:vi.fn(async()=>{}),paymentUrl:vi.fn(()=>false),
 pageTarget:vi.fn(async (target:{tabId:number;documentIds?:string[]})=>({...target,documentIds:['witness']})),
}));
afterEach(()=>vi.unstubAllGlobals());
const signal=new AbortController().signal;
const first='https://example.com/framework',second='https://example.org/framework';
type Tab={id:number;windowId:number;active:boolean;url:string;pendingUrl?:string;status:string;incognito:boolean};
type Receipt={operation:string;phase:string};
function setup(lane:'research'|'application'='research'){
 const tabs=new Map<number,Tab>();
 let next=1,stored:Record<string,unknown>={};
 const phases=()=>((stored[(lane==='application'?applicationDispatchKey:researchDispatchKey)(4)] as {attempts:Receipt[]}|undefined)?.attempts??[]).map(({operation,phase})=>[operation,phase]);
 const create=vi.fn(async(o:{windowId:number;active:boolean;url:string})=>{
  expect(phases().at(-1)).toEqual([lane+'_tab_create','dispatching']);
  const row={...o,id:next++,status:'complete',incognito:false};tabs.set(row.id,row);return row;
 });
 const update=vi.fn(async(id:number,{url}:{url:string})=>{
  expect(phases().at(-1)).toEqual([lane+'_navigate','dispatching']);
  const row={...tabs.get(id)!,url};tabs.set(id,row);return row;
 });
 const get=vi.fn(async(id:number)=>{
  const tab=tabs.get(id)!;
  return {...tab,url:tab.url.startsWith('chrome-extension:')?undefined:tab.url};
 });
 const sendMessage=vi.fn(async({stage}:{stage:string})=>{
  const matched=[...tabs.values()].find(row=>row.url===stage);
  return matched?{stage,tabId:matched.id,windowId:matched.windowId,active:matched.active,incognito:matched.incognito}:undefined;
 });
 const storage={set:vi.fn(async (x:Record<string,unknown>)=>{stored={...stored,...x}}),get:vi.fn(async()=>stored)};
 vi.stubGlobal('browser',{tabs:{create,update,get},permissions:{contains:async()=>true},windows:{get:async()=>({type:'normal'})},
  runtime:{getURL:(path:string)=>'chrome-extension://fixture'+path,sendMessage},storage:{session:storage}});
 const held=new Set<string>();
 const lock=async<T>(key:string,run:()=>Promise<T>):Promise<T>=>{
  if(held.has(key))throw Error('Another research or application browser operation is active');
  held.add(key);try{return await run()}finally{held.delete(key)}
 };
 const task=new ResearchDispatch(4,'query not persisted',undefined,lane,lock);
 return {task,tabs,create,update,get,sendMessage,phases,storage,lock,read:()=>stored};
}

it('records dependent, individually verified research effects and reconciles a lost navigation without replay',async()=>{
 const {task,tabs,create,update,sendMessage,phases,read}=setup();
 update.mockImplementationOnce(async(id,{url})=>{tabs.set(id,{...tabs.get(id)!,url});throw Error('Lost acknowledgment')});
 const landed=await task.openSearch(signal,async()=>{});
 expect(landed.url).toBe('https://www.google.com/search?q=query%20not%20persisted');
 expect(phases()).toEqual([['research_tab_create','verified'],['research_navigate','verified']]);
 expect(await task.verifyPage(landed)).toMatchObject({documentIds:['witness']});
 expect(create).toHaveBeenCalledOnce();expect(update).toHaveBeenCalledOnce();
 expect(sendMessage).toHaveBeenCalledTimes(2);
 expect(JSON.stringify(read())).not.toMatch(/query|witness|chrome-extension|https|origin/);
 await expect(task.openSearch(signal,async()=>{})).rejects.toThrow(/already been attempted/);
});

it('blocks later writes when creation may have occurred but its tab identity was lost',async()=>{
 const {task,create,update,phases}=setup();
 create.mockRejectedValueOnce(Error('Chrome may have created the tab'));
 task.approveSources([first,second]);
 await expect(task.openSource(0,signal,async()=>{})).rejects.toBeInstanceOf(ResearchEffectUncertain);
 await expect(task.openSource(1,signal,async()=>{})).rejects.toThrow(/may already have run/);
 expect(create).toHaveBeenCalledOnce();expect(update).not.toHaveBeenCalled();
 expect(phases()).toEqual([['research_tab_create','uncertain']]);
});

it('keeps a verified allocation but withholds navigation if the staged tab was replaced',async()=>{
 const {task,tabs,update,phases,storage}=setup();task.approveSources([first]);
 const original=storage.set.getMockImplementation()!;
 storage.set.mockImplementation(async snapshot=>{
  await original(snapshot);
  if(phases().at(-1)?.[0]==='research_navigate')for(const tab of tabs.values())tab.url='https://another.example.com/';
 });
 await expect(task.openSource(0,signal,async()=>{})).rejects.toThrow(/navigation was not sent/);
 expect(update).not.toHaveBeenCalled();
 expect(phases()).toEqual([['research_tab_create','verified'],['research_navigate','not_dispatched']]);
});

it('does not resume old in-flight research after a panel reload',async()=>{
 const {task,storage,create,phases}=setup();
 await storage.set({[researchDispatchKey(4)]:{taskId:'previous',attempts:[{taskId:'previous',actionId:1,objectiveId:'o1',objectiveRevision:1,operation:'research_tab_create',phase:'dispatching'}]}});
 await expect(task.openSearch(signal,async()=>{})).rejects.toBeInstanceOf(ResearchEffectUncertain);
 expect(create).not.toHaveBeenCalled();
 expect(phases()).toEqual([['research_tab_create','uncertain']]);
});

it('does not navigate a tab if the staging witness identifies a different tab',async()=>{
 const {task,update,sendMessage,phases,storage}=setup();task.approveSources([first]);
 const original=storage.set.getMockImplementation()!;
 storage.set.mockImplementation(async snapshot=>{
  await original(snapshot);
  if(phases().at(-1)?.[0]==='research_navigate')sendMessage.mockResolvedValueOnce({
   stage:sendMessage.mock.calls[0][0].stage,tabId:999,windowId:4,active:false,incognito:false,
  });
 });
 await expect(task.openSource(0,signal,async()=>{})).rejects.toThrow(/navigation was not sent/);
 expect(update).not.toHaveBeenCalled();
 expect(phases()).toEqual([['research_tab_create','verified'],['research_navigate','not_dispatched']]);
});

it('keeps application receipts separately scoped and consumes one selected address after a lost allocation',async()=>{
 const {task,create,update,phases,read}=setup('application');
 await task.openSearch(signal,async()=>{});
 create.mockRejectedValueOnce(Error('Chrome did not confirm the selected posting allocation'));
 await expect(task.openApprovedApplication(first,signal,async()=>{})).rejects.toBeInstanceOf(ResearchEffectUncertain);
 expect(()=>task.openApprovedApplication(first,signal,async()=>{})).toThrow(/already attempted/);
 await expect(task.openApprovedApplication(second,signal,async()=>{})).rejects.toThrow(/may already have run/);
 expect(create).toHaveBeenCalledTimes(2);expect(update).toHaveBeenCalledOnce();
 expect(read()).not.toHaveProperty(researchDispatchKey(4));
 expect(phases()).toEqual([['application_tab_create','verified'],['application_navigate','verified'],['application_tab_create','uncertain']]);
 expect(JSON.stringify(read())).not.toMatch(/query|example\.|witness/);
});

it('prevents a concurrent panel in either lane from replacing an active reservation',async()=>{
 const {task,create,update,lock,storage,phases}=setup();
 const sameLane=new ResearchDispatch(4,'other query',storage,'research',lock);
 const otherLane=new ResearchDispatch(4,'job query',storage,'application',lock);
 let entered!:()=>void,release!:()=>void;
 const ready=new Promise<void>(resolve=>{entered=resolve});
 const gate=new Promise<void>(resolve=>{release=resolve});
 const running=task.openSearch(signal,async()=>{entered();await gate});
 try{
  await ready;
  await expect(sameLane.openSearch(signal,async()=>{})).rejects.toThrow(/operation is active/);
  await expect(otherLane.openSearch(signal,async()=>{})).rejects.toThrow(/operation is active/);
  expect(create).not.toHaveBeenCalled();
  expect(phases()).toEqual([['research_tab_create','dispatching']]);
 }finally{release();await running}
 expect(create).toHaveBeenCalledOnce();
 expect(update).toHaveBeenCalledOnce();
 expect(phases()).toEqual([['research_tab_create','verified'],['research_navigate','verified']]);
});

it('does not invoke Chrome if the reservation is cleared during preflight',async()=>{
 const {task,storage,create,update}=setup();
 await expect(task.openSearch(signal,async()=>{
  await storage.set({[researchDispatchKey(4)]:undefined});
 })).rejects.toThrow(/cleared or replaced/);
 expect(create).not.toHaveBeenCalled();
 expect(update).not.toHaveBeenCalled();
});

it('keeps the user tab independent while a background search and approved source are verified',async()=>{
 const {tabs,create,storage,lock}=setup();
 const task=new ResearchDispatch(4,'background sources',storage,'research',lock,'background');
 tabs.set(90,{id:90,windowId:4,url:'https://example.net/watch',incognito:false,active:true,status:'complete'});
 tabs.set(91,{id:91,windowId:4,url:'https://example.net/other',incognito:false,active:false,status:'complete'});
 const search=await task.openSearch(signal,async()=>{});
 expect(tabs.get(90)?.active).toBe(true);
 tabs.get(90)!.active=false;
 tabs.get(91)!.active=true;
 task.approveSources([first]);
 const source=await task.openSource(0,signal,async()=>{await task.verifyPage(search)});
 expect(await task.verifyPage(source)).toMatchObject({tabId:source.tabId,documentIds:['witness']});
 expect(create.mock.calls.map(([request])=>request.active)).toEqual([false,false]);
 expect(tabs.get(91)?.active).toBe(true);
 tabs.get(search.tabId)!.url='https://example.net/replaced';
 await expect(task.verifyPage(search)).rejects.toThrow('The research page changed');
});
