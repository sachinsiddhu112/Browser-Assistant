import {it,expect,vi,afterEach} from 'vitest';
import {runChromeAgent} from './chrome-agent';
import {semanticPage} from './semantic-page';
import type {BrowserAdapter,BrowserTab} from './browser-adapter';

afterEach(()=>vi.unstubAllGlobals());
const unused=async()=>{throw Error('Unexpected tool')};
const original='https://www.youtube.com/watch?v=private_fixture';
const home='https://x.com/',link=home+'notifications';
function setup(steps:unknown[],login=false){
 vi.stubGlobal('navigator',{locks:{request:async(_:string,_options:unknown,callback:(lock:object)=>Promise<unknown>)=>callback({})}});
 vi.stubGlobal('browser',{storage:{local:{get:async()=>({})},session:{get:async()=>({}),set:async()=>{},remove:async()=>{}}},permissions:{contains:async()=>true}});
 vi.stubGlobal('LanguageModel',{availability:async()=> 'unavailable'});
 const requests:{tabs:unknown;history:{kind:string;status:string}[];clarification?:string}[]=[];
 vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{
  const request=JSON.parse(String(init.body));requests.push(request);
  return Response.json({decision:steps.shift()});
 });
 const tabs:BrowserTab[]=[{id:1,windowId:8,index:0,active:true,url:original,status:'complete'}];
 const get=(id:number)=>tabs[id-1];
 const createTab=vi.fn(async(windowId:number,url?:string,active=true)=>{
  if(active)tabs[0].active=false;
  const tab={id:2,index:1,windowId,url,active,status:'complete'};
  if(login)tab.url=home+'login';
  tabs.push(tab);return tab;
 });
 const navigateTab=vi.fn(async(id:number,url:string)=>{get(id).url=url;return get(id)});
 const doc=(id:number)=>get(id).url===home?'home':id===1?'original':'destination';
 const executeScript=(async({func,target,args}:any)=>{
  const id=target.tabId,documentId=doc(id);
  if(func!==semanticPage)return [{documentId,result:[]}];
  if(args[1].kind==='target')return [{documentId,result:{kind:'link',url:link}}];
  const atHome=get(id).url===home;
  return [{documentId,result:{kind:'observation',id:args[1].id,canSend:false,text:[],
   elements:atHome?[{id:'e1',kind:'link',purpose:'navigation',label:'Notifications'}]:[],
   items:atHome?[{id:'e1',title:'Notifications',url:link,groupId:'g1',collection:'navigation'}]:[]}}];
 }) as BrowserAdapter['executeScript'];
 const adapter:BrowserAdapter={listTabs:async({active})=>tabs.filter(t=>active===undefined||active===t.active),
  getTab:async id=>get(id),createTab,navigateTab,executeScript,
  bindDocument:async({tabId})=>({tabId,documentIds:[doc(tabId)]}),
  activateTab:unused,closeTab:unused,getZoom:unused,getZoomSettings:unused,setZoom:unused,enablePerTabZoom:unused,setMuted:unused};
 const reviewSite=vi.fn(async()=>false),reviewDraft=vi.fn(async()=>true);
 const waitForHuman=vi.fn(async()=>{
  expect(tabs[1].url).toBe(home+'login');
  expect(requests).toHaveLength(2);
  tabs[1].url=home;
 });
 const clarify=vi.fn(async()=> 'notifications');
 const run=(goal:string)=>runChromeAgent({goal,adapter,windowId:8,signal:new AbortController().signal,
  clarify,waitForHuman:async work=>{await waitForHuman();return work()},selectSite:unused,selectItem:unused,reviewSite,reviewDraft,progress:()=>{},
  startResearch:unused,startApplication:unused,startYouTube:unused});
 return {run,requests,clarify,waitForHuman,tabs,createTab,navigateTab,reviewDraft,reviewSite};
}
it('executes a planner-selected Google query from YouTube and reobserves the background tab',async()=>{
 const url='https://www.google.com/search?q=agents-kart';
 const f=setup([{kind:'search',placement:'background',text:'agents-kart'},{kind:'finish',status:'done',message:'Search verified.'}]);
 const result=await f.run('search for agents-kart in a background tab');
 expect(result.message).toBe('Search verified.');
 expect(f.reviewDraft).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({origin:url}));
 expect(f.createTab).toHaveBeenCalledExactlyOnceWith(8,url,false);
 expect(f.requests[1].tabs).toEqual([{id:'t1',origin:'https://www.youtube.com',active:true,task:false},{id:'t2',origin:'https://www.google.com',active:false,task:true}]);
 expect(JSON.stringify(f.requests)).not.toContain('private_fixture');
 expect(f.tabs[0]).toMatchObject({active:true,url:original});
});
it('resolves the site and its link against successive observations with two destination reviews',async()=>{
 const f=setup([{kind:'resolve_site',name:'X',userReference:'x(tweeter)',suggestedUrl:home,placement:'new'},
  {kind:'navigate',candidate:'site-1'},
  {kind:'resolve_item',referenceType:'title',value:'notifications',group:''},
  {kind:'open_link',element:'e1',placement:'current'},
  {kind:'finish',status:'done',message:'Notifications opened.'}]);
 const result=await f.run('open x(tweeter) in new tab and go to notifications');
 expect(result.message).toBe('Notifications opened.');
 expect(f.createTab).toHaveBeenCalledExactlyOnceWith(8,home,true);
 expect(f.navigateTab).toHaveBeenCalledExactlyOnceWith(2,link);
 expect(f.reviewSite).toHaveBeenCalledTimes(2);
 expect(f.tabs[0].url).toBe(original);
});
it('waits for the same signed-in background tab and resumes after clarification without reopening it',async()=>{
 const f=setup([{kind:'resolve_site',name:'X',userReference:'X',suggestedUrl:home,placement:'background'},
  {kind:'navigate',candidate:'site-1'},
  {kind:'ask',message:'Which section do you need?'},
  {kind:'resolve_item',referenceType:'title',value:'notifications',group:''},
  {kind:'open_link',element:'e1',placement:'current'},
  {kind:'finish',status:'done',message:'Notifications opened.'}],true);
 const result=await f.run('Take me over to X in the background and visit the section I need');
 expect(result.message).toBe('Notifications opened.');
 expect(f.waitForHuman).toHaveBeenCalledOnce();
 expect(f.clarify).toHaveBeenCalledExactlyOnceWith('Which section do you need?');
 expect(f.requests[3].clarification).toBe('notifications');
 expect(f.requests[3].history).toContainEqual({kind:'navigate',status:'verified'});
 expect(f.createTab).toHaveBeenCalledExactlyOnceWith(8,home,false);
 expect(f.navigateTab).toHaveBeenCalledExactlyOnceWith(2,link);
 expect(f.tabs[0]).toMatchObject({active:true,url:original});
 expect(f.tabs[1]).toMatchObject({active:false,url:link});
});
it('does not send the typed search after rejection',async()=>{
 const f=setup([{kind:'search',placement:'new',text:'agents-kart'}]);
 f.reviewDraft.mockResolvedValueOnce(false);
 await f.run('search for agents-kart in new tab');
 expect(f.reviewDraft).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({origin:'https://www.google.com/search?q=agents-kart'}));
 expect(f.createTab).not.toHaveBeenCalled();
 expect(f.navigateTab).not.toHaveBeenCalled();
 expect(f.requests).toHaveLength(1);
});
