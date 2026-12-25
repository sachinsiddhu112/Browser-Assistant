import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {privateReadIntent,privateTaskIntent,preparePrivateCloudRead,PRIVATE_CLOUD_VISION_KEY,readPrivateView} from './conversation-private-read';
import {captureNotificationRows} from './conversation-notifications';
import {PAGE_CONTEXT_KEY,VISION_CONTEXT_KEY} from './conversation-perception';
import {assertSiteAccess} from './page-access';

vi.mock('./page-access',()=>({
 assertSiteAccess:vi.fn(async()=>{}),
 pageTarget:vi.fn(async()=>({tabId:42,documentIds:['doc1']})),
 requireWebTab:(tab:{id:number;url:string})=>tab,
 paymentUrl:()=>false,
}));
const url='https://x.example/notifications';
const view={region:{x:20,y:20,width:400,height:500,viewportWidth:800,viewportHeight:600,scrollX:0,scrollY:0},text:'Notification fixture'};
let optedIn=true,granted=true,tabUrl=url,doc='doc1',rows:{text:string;unread:string}[]=[];
const attach=vi.fn(async()=>{}),detach=vi.fn(async()=>{}),sendCommand=vi.fn(async()=>({data:btoa('synthetic-image')}));
const drawImage=vi.fn(),update=vi.fn(),store=vi.fn(),fetcher=vi.fn();
const executeScript=vi.fn(async({func}:{func:unknown})=>[{documentId:doc,result:func===captureNotificationRows?rows:func===readPrivateView?view:undefined}]);
const signal=()=>new AbortController().signal;
beforeEach(()=>{
 vi.clearAllMocks();optedIn=true;granted=true;tabUrl=url;doc='doc1';rows=[];
 vi.mocked(assertSiteAccess).mockResolvedValue();
 vi.stubGlobal('chrome',{debugger:{attach,detach,sendCommand}});
 vi.stubGlobal('browser',{
  tabs:{get:async()=>({id:42,url:tabUrl,active:false,windowId:7}),update},
  permissions:{contains:async()=>granted},
  storage:{local:{get:async()=>({[PRIVATE_CLOUD_VISION_KEY]:optedIn,[PAGE_CONTEXT_KEY]:true,[VISION_CONTEXT_KEY]:true}),set:store}},
  scripting:{executeScript},
 });
 vi.stubGlobal('OffscreenCanvas',class{width:number;height:number;constructor(w:number,h:number){this.width=w;this.height=h}getContext(){return {drawImage}}async convertToBlob(){return new Blob(['cropped-private-image'],{type:'image/jpeg'})}});
 vi.stubGlobal('createImageBitmap',async()=>({width:800,height:600,close:()=>{}}));
 vi.stubGlobal('fetch',fetcher);
});
afterEach(()=>vi.unstubAllGlobals());
describe('explicit private-page cloud reads',()=>{
 it('does not treat a navigation-only command or navigation to a different section as permission to capture the old feed',()=>{
  expect(privateTaskIntent('Open X and go to notifications',url)).toBe(false);
  expect(privateTaskIntent('Go to chats and tell me unread messages',url)).toBe(false);
  expect(privateTaskIntent('Go to chats and tell me unread messages','https://social.example/messages')).toBe(true);
  expect(privateTaskIntent('Open Boardy chat thread','https://social.example/messages')).toBe(true);
 });
 it('scopes the new permission to read-only private content, not payment, credentials, login, or mutation',()=>{
  expect(privateReadIntent('Read my notifications',url)).toBe(true);
  expect(privateReadIntent('Tell me what the unread messages are about','https://social.example/messages')).toBe(true);
  expect(privateReadIntent('Read top 5 emails','https://mail.example/inbox')).toBe(true);
  for(const [q,u] of [['Read my password',url],['Delete notifications',url],['Read and send notifications',url],['Read account','https://site.example/account'],['Read login','https://site.example/login'],['Read it','https://public.example/']])expect(privateReadIntent(q,u)).toBe(false);
 });
 it('uses DOM first and does not capture a sufficient notification list',async()=>{
  rows=[{text:'A followed you',unread:'unread'}];
  const result=await preparePrivateCloudRead('Read top one notifications',42,7,signal());
  expect(result?.kind).toBe('cloud');
  if(result?.kind==='cloud'){expect(result.context.text).toContain('A followed you');expect(result.context.image).toBeUndefined();await result.verify()}
  expect(attach).not.toHaveBeenCalled();expect(store).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
 });
 it('uses an ephemeral screenshot of the exact background feed when DOM cannot establish unread status',async()=>{
  rows=[{text:'A followed you',unread:'unknown'}];
  const result=await preparePrivateCloudRead('Tell me which notifications are unread',42,7,signal());
  expect(result?.kind).toBe('cloud');
  if(result?.kind==='cloud'){expect(result.context.image).toBe('data:image/jpeg;base64,'+btoa('cropped-private-image'));expect(result.context.text).toContain('unknown');await result.verify()}
  expect(attach).toHaveBeenCalledWith({tabId:42},'1.3');
  expect(sendCommand).toHaveBeenCalledWith({tabId:42},'Page.captureScreenshot',expect.objectContaining({captureBeyondViewport:false}));
  expect(drawImage).toHaveBeenCalledWith(expect.anything(),20,20,400,500,0,0,400,500);
  expect(detach).toHaveBeenCalledWith({tabId:42});
  expect(update).not.toHaveBeenCalled();expect(store).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
 });
 it('never captures with missing private opt-in, blocked website or missing host permission',async()=>{
  optedIn=false;expect(await preparePrivateCloudRead('Read notifications',42,7,signal())).toBeUndefined();
  optedIn=true;vi.mocked(assertSiteAccess).mockRejectedValueOnce(Error('Website blocked'));
  await expect(preparePrivateCloudRead('Read notifications',42,7,signal())).rejects.toThrow('Website blocked');
  granted=false;await expect(preparePrivateCloudRead('Read notifications',42,7,signal())).rejects.toThrow('persistent website access');
  expect(executeScript).not.toHaveBeenCalled();expect(attach).not.toHaveBeenCalled();
 });
 it('rechecks the document and permission immediately before upload',async()=>{
  rows=[{text:'A followed you',unread:'unknown'}];
  const result=await preparePrivateCloudRead('Tell me which notifications are unread',42,7,signal());
  expect(result?.kind).toBe('cloud');
  if(result?.kind!=='cloud')throw Error('fixture');
  granted=false;await expect(result.verify()).rejects.toThrow('persistent website access');
  granted=true;doc='changed';await expect(result.verify()).rejects.toThrow('Private page changed');
 });
 it('discards capture when access is revoked during capture',async()=>{
  rows=[{text:'A followed you',unread:'unknown'}];
  sendCommand.mockImplementationOnce(async()=>{optedIn=false;return {data:btoa('synthetic-image')}});
  await expect(preparePrivateCloudRead('Tell me which notifications are unread',42,7,signal())).rejects.toThrow('disabled');
  expect(drawImage).not.toHaveBeenCalled();expect(detach).toHaveBeenCalledTimes(1);
 });
});
