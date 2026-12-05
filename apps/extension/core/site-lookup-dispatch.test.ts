import {afterEach,expect,it,vi} from 'vitest';
import {SiteLookupDispatch} from './site-lookup-dispatch';
import {siteLookupDispatchKey} from './context/session-attempts';

vi.mock('./blocked-origins',()=>({assertTabOriginAllowed:vi.fn(async()=>{})}));
const {documents}=vi.hoisted(()=>({documents:new Map<number,string>()}));
vi.mock('./page-access',()=>({
 assertSiteAccess:vi.fn(async()=>{}),
 pageTarget:vi.fn(async (target:{tabId:number;documentIds?:string[]})=>{
  const live=documents.get(target.tabId);
  if(!live||target.documentIds?.[0]&&target.documentIds[0]!==live)throw Error('The lookup document changed.');
  return {tabId:target.tabId,documentIds:[live]};
 }),
}));
afterEach(()=>{documents.clear();vi.unstubAllGlobals()});

type FakeTab={id:number;windowId:number;active:boolean;url:string;status:string;incognito:boolean;pendingUrl?:string};
async function fixture(){
 const key=siteLookupDispatchKey(4),tabs=new Map<number,FakeTab>();
 const source={id:1,windowId:4,url:'https://example.com/'};
 tabs.set(1,{...source,active:true,incognito:false,status:'complete'});
 let storage:Record<string,{taskId:string;attempts:{operation:string;phase:string}[]}|undefined>={};
 const phases=()=>storage[key]?.attempts.map(({operation,phase})=>[operation,phase]);
 const get=vi.fn(async(id:number)=>{
  const tab=tabs.get(id);
  if(!tab)throw Error('missing row');
  return {...tab};
 });
 const create=vi.fn(async({url,active,windowId}:{url:string;active:boolean;windowId:number})=>{
  expect(phases()).toEqual([['site_lookup_open','dispatching']]);
  const tab={active,windowId,url:url+'&sei=fixture',id:2,status:'complete',incognito:false};tabs.set(2,tab);
  documents.set(2,'lookup-doc');return tab;
 });
 const remove=vi.fn(async(id:number)=>{
  expect(phases()?.at(-1)).toEqual(['site_lookup_close','dispatching']);
  tabs.delete(id);
 });
 vi.stubGlobal('navigator',{locks:{request:async(_:string,callback:()=>Promise<void>)=>callback()}});
 vi.stubGlobal('browser',{tabs:{get,create,remove,query:async()=>[...tabs.values()]},
  permissions:{contains:async()=>true},storage:{session:{get:async()=>storage,
   set:async(value:typeof storage)=>{storage={...storage,...value}}}}});
 const dispatch=new SiteLookupDispatch(source,'Fixture Stores official website');
 const sent=vi.fn();
 const open=()=>dispatch.open(new AbortController().signal,true,sent);
 return {create,remove,dispatch,sent,open,phases,tabs,read:()=>storage};
}

it('reserves one bounded lookup before dispatch, then independently verifies and records its cleanup',async()=>{
 const {create,remove,dispatch,sent,open,phases,read}=await fixture();
 const tab=await open();
 expect(tab).toMatchObject({id:2,documentId:'lookup-doc'});
 expect(new URL(tab.url).searchParams.getAll('q')).toEqual(['Fixture Stores official website']);
 expect(await dispatch.target(tab)).toEqual({tabId:2,documentIds:['lookup-doc']});
 const native=remove.getMockImplementation()!;
 remove.mockImplementationOnce(async id=>{await native(id);throw Error('lost close acknowledgment')});
 await dispatch.close();
 await dispatch.close();
 expect(create).toHaveBeenCalledOnce();expect(remove).toHaveBeenCalledOnce();expect(sent).toHaveBeenCalledOnce();
 expect(phases()).toEqual([['site_lookup_open','verified'],['site_lookup_close','verified']]);
 expect(JSON.stringify(read())).not.toMatch(/Fixture Stores|lookup-doc|https:/);
});

it('never closes a replacement at the same URL after the lookup document changed',async()=>{
 const {dispatch,remove,phases,open,tabs}=await fixture();
 await open();
 documents.set(2,'independent-document');
 await expect(dispatch.close()).rejects.toThrow(/document changed/);
 expect(remove).not.toHaveBeenCalled();expect(tabs.has(2)).toBe(true);
 expect(phases()).toEqual([['site_lookup_open','verified'],['site_lookup_close','not_dispatched']]);
});

it('does not close a tab activated by the user or replay an unknown allocation',async()=>{
 const active=await fixture();await active.open();
 active.tabs.get(2)!.active=true;
 await expect(active.dispatch.close()).rejects.toThrow(/No lookup tab was closed/);
 expect(active.remove).not.toHaveBeenCalled();
 const lost=await fixture();lost.create.mockRejectedValueOnce(Error('lost create acknowledgment'));
 await expect(lost.open()).rejects.toThrow(/may have opened/);
 await expect(lost.open()).rejects.toThrow(/already attempted/);
 await lost.dispatch.close();
 expect(lost.create).toHaveBeenCalledOnce();expect(lost.remove).not.toHaveBeenCalled();
 expect(lost.phases()).toEqual([['site_lookup_open','uncertain']]);
});

it('does not issue an external search when the active source changes before dispatch',async()=>{
 const {tabs,create,phases,open,sent}=await fixture();
 tabs.get(1)!.url='https://example.org/';
 await expect(open()).rejects.toThrow(/source tab changed/);
 expect(create).not.toHaveBeenCalled();expect(sent).not.toHaveBeenCalled();
 expect(phases()).toEqual([['site_lookup_open','not_dispatched']]);
});
