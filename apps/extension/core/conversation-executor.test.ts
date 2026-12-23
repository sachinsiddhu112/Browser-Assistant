import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {PageSnapshot} from './conversation-perception';

const state=vi.hoisted(()=>({read:vi.fn(),perform:vi.fn()}));
vi.mock('./conversation-perception',()=>({
 allowedConversationTab:async()=>({id:5,windowId:1}),
 readSnapshot:state.read,performDocument:state.perform,
 describeSnapshot:(value:PageSnapshot)=>({text:JSON.stringify({snapshot:value.id,elements:value.elements})}),
 captureContext:async(value:PageSnapshot)=>({text:JSON.stringify({snapshot:value.id,elements:value.elements})}),
}));
vi.mock('./page-access',()=>({assertSiteAccess:async()=>{}}));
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
});
