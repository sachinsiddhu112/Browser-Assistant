import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {PageSnapshot} from './conversation-perception';

const state=vi.hoisted(()=>({read:vi.fn(),perform:vi.fn()}));
vi.mock('./conversation-perception',()=>({
 allowedConversationTab:async()=>({id:5,windowId:1}),
 readSnapshot:state.read,performDocument:state.perform,privateNavigationSurface:()=>false,
 describeSnapshot:(value:PageSnapshot)=>({text:JSON.stringify({snapshot:value.id,elements:value.elements})}),
 captureContext:async(value:PageSnapshot)=>({text:JSON.stringify({snapshot:value.id,elements:value.elements})}),
}));
vi.mock('./page-access',()=>({assertSiteAccess:async()=>{},paymentUrl:()=>false}));
vi.mock('./agent/data-policy',()=>({privateInferenceSurface:()=>false}));
vi.mock('./blocked-origins',()=>({assertTabOriginAllowed:async()=>{}}));
import {ConversationExecutor} from './conversation-executor';
const original:PageSnapshot={id:'s1',tabId:5,documentId:'doc',revision:1,url:'https://example.org/',title:'Example',body:'Original',sensitive:false,
 viewport:{width:800,height:600,scrollX:0,scrollY:0},elements:[{ref:'e1',role:'button',name:'Publish',fingerprint:'a',editable:false,rect:{x:2,y:2,width:40,height:20}}]};
const signal=()=>new AbortController().signal;
beforeEach(()=>{
 vi.clearAllMocks();state.read.mockResolvedValue(original);state.perform.mockResolvedValue({dispatched:true,verified:false,snapshot:original});
 vi.stubGlobal('browser',{tabs:{query:async()=>[{id:5,windowId:1,active:true}],get:async()=>({id:5,windowId:1,url:original.url})}});
});
afterEach(()=>vi.unstubAllGlobals());
describe('conversation executor',()=>{
 it('does not dispatch without review and refuses subsequent mutations after denial',async()=>{
  const review=vi.fn(async()=>false),executor=new ConversationExecutor(1,review);
  await executor.startTurn();await executor.initialObservation();
  const first=await executor.execute({id:'1',name:'click',args:{ref:'e1',snapshot:'s1'}},signal());
  expect(first.status).toBe('blocked');expect(review).toHaveBeenCalledTimes(1);expect(state.perform).not.toHaveBeenCalled();
  const second=await executor.execute({id:'2',name:'click',args:{ref:'e1',snapshot:'s1'}},signal());expect(second.status).toBe('blocked');expect(review).toHaveBeenCalledTimes(1);
 });
 it('returns stale on element drift before review, allowing a fresh observation',async()=>{
  const review=vi.fn(async()=>true),executor=new ConversationExecutor(1,review);
  await executor.startTurn();await executor.initialObservation();
  state.read.mockResolvedValue({...original,id:'s2',elements:[{...original.elements[0],fingerprint:'different'}]});
  const result=await executor.execute({id:'1',name:'click',args:{ref:'e1',snapshot:'s1'}},signal());
  expect(result.status).toBe('stale');expect(state.perform).not.toHaveBeenCalled();expect(review).not.toHaveBeenCalled();
 });
 it('restores a verified zoom receipt once and refuses a stale receipt',async()=>{
  let zoom=1;
  const tabs=browser.tabs as typeof browser.tabs;
  Object.assign(tabs,{getZoom:vi.fn(async()=>zoom),setZoom:vi.fn(async(_id:number,value:number)=>{zoom=value})});
  const approve=vi.fn(async()=>true),executor=new ConversationExecutor(1,approve);
  await executor.startTurn();
  expect((await executor.execute({id:'zoom',name:'tab_action',args:{operation:'zoom_in'}},signal())).status).toBe('ok');
  expect(zoom).toBe(1.1);
  await executor.startTurn();
  expect((await executor.execute({id:'undo',name:'undo_tab_change',args:{}},signal())).status).toBe('ok');
  expect(zoom).toBe(1);
  expect((await executor.execute({id:'again',name:'undo_tab_change',args:{}},signal())).status).toBe('blocked');
  await executor.startTurn();
  await executor.execute({id:'zoom2',name:'tab_action',args:{operation:'zoom_in'}},signal());
  zoom=1.25;
  expect((await executor.execute({id:'stale',name:'undo_tab_change',args:{}},signal())).status).toBe('stale');
  expect(zoom).toBe(1.25);
 });
 it('does not retry a dispatched uncertain click or duplicate model call',async()=>{
  const review=vi.fn(async()=>true),executor=new ConversationExecutor(1,review);
  await executor.startTurn();await executor.initialObservation();
  const call={id:'1',name:'click' as const,args:{ref:'e1',snapshot:'s1'}};
  expect((await executor.execute(call,signal())).status).toBe('uncertain');
  expect((await executor.execute(call,signal())).status).toBe('blocked');
  expect((await executor.execute({...call,id:'2'},signal())).status).toBe('blocked');
  expect(state.perform).toHaveBeenCalledTimes(1);
 });
 it('verifies a committed exact document before slow optional resources finish',async()=>{
  const url='https://example.org/guide';
  let dispatched=false;
  const update=vi.fn(async()=>{dispatched=true;state.read.mockResolvedValue({...original,url,documentId:'next',body:'Guide'})});
  Object.assign(browser.tabs,{update,get:vi.fn(async()=>({id:5,windowId:1,url:dispatched?url:original.url,status:dispatched?'loading':'complete'}))});
  const executor=new ConversationExecutor(1,async()=>true);
  await executor.startTurn();
  const result=await executor.execute({id:'navigate',name:'navigate',args:{url}},signal());
  expect(result.status).toBe('ok');expect(result.observation.text).toContain('Exact destination committed');
  expect(update).toHaveBeenCalledTimes(1);
 });
 it('waits for a delayed committed destination, without redispatching or accepting the old document',async()=>{
  vi.useFakeTimers();
  try{
   const url='https://example.org/slow';let dispatchedAt=0;
   const update=vi.fn(async()=>{dispatchedAt=Date.now()});
   Object.assign(browser.tabs,{update,get:vi.fn(async()=>{
    const committed=Boolean(dispatchedAt&&Date.now()-dispatchedAt>5000);
    if(committed)state.read.mockResolvedValue({...original,url,documentId:'new',body:'Slow guide'});
    return {id:5,windowId:1,url:committed?url:original.url,status:committed?'complete':'loading',pendingUrl:committed||!dispatchedAt?undefined:url};
   })});
   const executor=new ConversationExecutor(1,async()=>true);
   await executor.startTurn();
   const pending=executor.execute({id:'slow',name:'navigate',args:{url}},signal());
   await vi.advanceTimersByTimeAsync(5500);
   expect((await pending).status).toBe('ok');expect(update).toHaveBeenCalledTimes(1);
  }finally{vi.useRealTimers()}
 });
 it('never treats an uncommitted or redirected page as the requested destination',async()=>{
  vi.useFakeTimers();
  try{
   const url='https://example.org/requested';let dispatched=false;
   const update=vi.fn(async()=>{dispatched=true});
   Object.assign(browser.tabs,{update,get:vi.fn(async()=>({id:5,windowId:1,url:dispatched?'https://example.org/other':original.url,status:'complete'}))});
   const executor=new ConversationExecutor(1,async()=>true);
   await executor.startTurn();
   const pending=executor.execute({id:'redirect',name:'navigate',args:{url}},signal());
   await vi.advanceTimersByTimeAsync(15000);
   expect((await pending).status).toBe('uncertain');expect(update).toHaveBeenCalledTimes(1);
   expect((await executor.execute({id:'retry',name:'navigate',args:{url}},signal())).status).toBe('blocked');
   expect(update).toHaveBeenCalledTimes(1);
  }finally{vi.useRealTimers()}
 });
});

it('opens a background tab and follows the verified navigation link in the same turn without reviews',async()=>{
 const home:PageSnapshot={...original,id:'home',tabId:8,url:'https://x.com/home',documentId:'x-home',title:'Home / X',elements:[{...original.elements[0],ref:'n',role:'link',name:'Notifications',href:'https://x.com/notifications',navigation:true}]};
 let url=original.url;
 const create=vi.fn(async(options:{url:string;active:boolean})=>{expect(options.active).toBe(false);url=home.url;state.read.mockResolvedValue(home);return {id:8}});
 Object.assign(browser.tabs,{create,get:vi.fn(async(id:number)=>({id,windowId:1,url:id===8?url:original.url,status:'complete',active:id!==8}))});
 state.perform.mockImplementation(async()=>{url='https://x.com/notifications';state.read.mockResolvedValue({...home,id:'notify',url,documentId:'n',title:'Notifications / X'});return {dispatched:true,verified:false,snapshot:home}});
 const approve=vi.fn(async()=>false),executor=new ConversationExecutor(1,approve);
 await executor.startTurn(false,'Open X in a new background tab and go to notifications');
 const opened=await executor.execute({id:'open',name:'navigate',args:{url:'https://x.com/',newTab:true,background:true}},signal());
 expect(opened.status).toBe('ok');expect(await executor.chosenTab()).toBe(8);
 const clicked=await executor.execute({id:'click',name:'click',args:{ref:'n',snapshot:'home'}},signal());
 expect(clicked.status).toBe('ok');expect(url).toBe('https://x.com/notifications');expect(approve).not.toHaveBeenCalled();expect(create).toHaveBeenCalledOnce();
});

it('keeps the original tab when the user explicitly says not to open another tab',async()=>{
 const url='https://github.com/';
 let actual=original.url;
 const update=vi.fn(async(_id:number,options:{url:string})=>{
  actual=options.url;state.read.mockResolvedValue({...original,url:actual,documentId:'github'});
 });
 const create=vi.fn(async()=>({id:8}));
 Object.assign(browser.tabs,{create,update,get:vi.fn(async(id:number)=>({id,windowId:1,url:actual,status:'complete'}))});
 const approve=vi.fn(async()=>false),executor=new ConversationExecutor(1,approve);
 await executor.startTurn(false,'Take me to GitHub without opening another tab.');
 const result=await executor.execute({id:'same-tab',name:'navigate',args:{url,newTab:true}},signal());
 expect(result.status).toBe('ok');expect(update).toHaveBeenCalledWith(5,{url});
 expect(await executor.chosenTab()).toBe(5);expect(create).not.toHaveBeenCalled();expect(approve).not.toHaveBeenCalled();
});
