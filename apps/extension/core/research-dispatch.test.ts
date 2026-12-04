import {afterEach,expect,it,vi} from 'vitest';
import {ResearchDispatch,ResearchEffectUncertain} from './research-dispatch';
import {researchDispatchKey} from './context/session-attempts';

vi.mock('./page-access',()=>({
 assertSiteAccess:vi.fn(async()=>{}),paymentUrl:vi.fn(()=>false),
 pageTarget:vi.fn(async (target:{tabId:number;documentIds?:string[]})=>({...target,documentIds:['witness']})),
}));
afterEach(()=>vi.unstubAllGlobals());
const signal=new AbortController().signal;
const first='https://example.com/framework',second='https://example.org/framework';
type Tab={id:number;windowId:number;active:boolean;url:string;pendingUrl?:string;status:string;incognito:boolean};
type Receipt={operation:string;phase:string};
function setup(){
 const tabs=new Map<number,Tab>();
 let next=1,stored:Record<string,unknown>={};
 const phases=()=>((stored[researchDispatchKey(4)] as {attempts:Receipt[]}|undefined)?.attempts??[]).map(({operation,phase})=>[operation,phase]);
 const create=vi.fn(async(o:{windowId:number;active:boolean;url:string})=>{
  expect(phases().at(-1)).toEqual(['research_tab_create','dispatching']);
  const row={...o,id:next++,status:'complete',incognito:false};tabs.set(row.id,row);return row;
 });
 const update=vi.fn(async(id:number,{url}:{url:string})=>{
  expect(phases().at(-1)).toEqual(['research_navigate','dispatching']);
  const row={...tabs.get(id)!,url};tabs.set(id,row);return row;
 });
 const get=vi.fn(async(id:number)=>tabs.get(id)!);
 const storage={set:vi.fn(async (x:Record<string,unknown>)=>{stored={...stored,...x}}),get:vi.fn(async()=>stored)};
 vi.stubGlobal('browser',{tabs:{create,update,get},permissions:{contains:async()=>true},windows:{get:async()=>({type:'normal'})},
  runtime:{getURL:(path:string)=>'chrome-extension://fixture'+path},storage:{session:storage}});
 const task=new ResearchDispatch(4,'query not persisted');
 return {task,tabs,create,update,get,phases,storage,read:()=>stored};
}

it('records dependent, individually verified research effects and reconciles a lost navigation without replay',async()=>{
 const {task,tabs,create,update,phases,read}=setup();
 update.mockImplementationOnce(async(id,{url})=>{tabs.set(id,{...tabs.get(id)!,url});throw Error('Lost acknowledgment')});
 const landed=await task.openSearch(signal,async()=>{});
 expect(landed.url).toBe('https://www.google.com/search?q=query%20not%20persisted');
 expect(phases()).toEqual([['research_tab_create','verified'],['research_navigate','verified']]);
 expect(await task.verifyPage(landed)).toMatchObject({documentIds:['witness']});
 expect(create).toHaveBeenCalledOnce();expect(update).toHaveBeenCalledOnce();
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
