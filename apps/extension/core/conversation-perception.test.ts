import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {captureContext,describeSnapshot,PAGE_CONTEXT_KEY,VISION_CONTEXT_KEY,type PageSnapshot} from './conversation-perception';

vi.mock('./page-access',()=>({
 pageTarget:vi.fn(async()=>({tabId:42,documentIds:['document-1']})),
 assertSiteAccess:vi.fn(async()=>{}),
 requireWebTab:(tab:{id:number;url:string})=>tab,
}));
vi.mock('./agent/data-policy',()=>({privateInferenceSurface:()=>false}));

const snapshot:PageSnapshot={
 id:'75eebd5b-128f-4c4f-8383-bc6b6c55454c',tabId:42,documentId:'document-1',revision:0,url:'https://example.org/',
 title:'Fixture',body:'Fixture body',viewport:{width:800,height:600,scrollX:0,scrollY:20},sensitive:false,
 elements:[{ref:'e1',name:'Open',role:'button',rect:{x:0,y:0,width:80,height:30},editable:false,fingerprint:'local-only'}],
};
let enabled=true;
const attach=vi.fn(async()=>{}),detach=vi.fn(async()=>{}),sendCommand=vi.fn(async(_target:unknown,method:string,_params?:unknown)=>{
 if(method==='Page.captureScreenshot')return {data:'YWJj'};
 return {nodes:[{role:{value:'button'},name:{value:'Open'}}]};
});
const update=vi.fn();
let readCount=0,changeAfter=false;
beforeEach(()=>{
 enabled=true;readCount=0;changeAfter=false;vi.clearAllMocks();
 vi.stubGlobal('chrome',{debugger:{attach,detach,sendCommand}});
 vi.stubGlobal('browser',{
  tabs:{get:async()=>({id:42,url:snapshot.url,active:false,windowId:1}),update},
  storage:{local:{get:async()=>({[PAGE_CONTEXT_KEY]:true,[VISION_CONTEXT_KEY]:enabled})}},
  permissions:{contains:async()=>true},
  scripting:{executeScript:async()=>[{documentId:snapshot.documentId,result:{snapshot:{...snapshot,...(changeAfter&&++readCount>=2?{body:'Different'}:{})}}}]},
 });
});
afterEach(()=>vi.unstubAllGlobals());
describe('conversation perception',()=>{
 it('preserves stable snapshot identity in model context, without local fingerprints',()=>{
  const value=JSON.parse(describeSnapshot(snapshot).text);
  expect(value.snapshot).toBe(snapshot.id);expect(value.elements[0].ref).toBe('e1');expect(value.elements[0].fingerprint).toBeUndefined();
 });
 it('targets the background tab and translates a CSS region to page coordinates without activation',async()=>{
  const result=await captureContext(snapshot,{x:4,y:5,width:100,height:100});
  expect(result.image).toBe('data:image/jpeg;base64,YWJj');
  expect(attach).toHaveBeenCalledWith({tabId:42},'1.3');
  expect(sendCommand).toHaveBeenCalledWith({tabId:42},'Page.captureScreenshot',expect.objectContaining({clip:{x:4,y:25,width:100,height:100,scale:1}}));
  expect(detach).toHaveBeenCalledWith({tabId:42});expect(update).not.toHaveBeenCalled();
 });
 it('does not attach when vision is disabled',async()=>{
  enabled=false;const result=await captureContext(snapshot);
  expect(result.image).toBeUndefined();expect(attach).not.toHaveBeenCalled();
 });
 it('discards stale screenshots and releases the debugger',async()=>{
  changeAfter=true;const result=await captureContext(snapshot);
  expect(result.image).toBeUndefined();expect(result.text).toContain('discarded');expect(detach).toHaveBeenCalled();
 });
});
