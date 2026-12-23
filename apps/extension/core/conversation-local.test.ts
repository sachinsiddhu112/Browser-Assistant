import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {LocalConversation} from './conversation-local';
import {captureMailPreviews} from './private-mail';
import {inspectProfileForm,ProfileValuesKey} from './profile';

vi.mock('./page-access',()=>({
 assertSiteAccess:async()=>{},paymentUrl:()=>false,
 requireWebTab:(tab:{id:number;url:string})=>tab,
 pageTarget:async({tabId,documentIds}:{tabId:number;documentIds?:string[]})=>({tabId,documentIds:documentIds??['document']}),
}));
const exec=vi.fn(),approve=vi.fn(async()=>true);
let url='https://mail.google.com/mail/u/0/#inbox';
const signal=()=>new AbortController().signal;
beforeEach(()=>{
 url='https://mail.google.com/mail/u/0/#inbox';vi.clearAllMocks();
 vi.stubGlobal('browser',{tabs:{get:async()=>({id:1,url,windowId:8})},permissions:{contains:async()=>true},
  storage:{local:{get:async()=>({[ProfileValuesKey]:{firstName:'Casey',lastName:'',email:'',phone:''}})}},
  scripting:{executeScript:exec}});
});
afterEach(()=>vi.unstubAllGlobals());
it('reads bounded private previews locally and keeps later references local',async()=>{
 const local=new LocalConversation(8,approve);
 expect(await local.handles('Read 1 email in my inbox',1)).toBe(true);
 exec.mockResolvedValue([{documentId:'document',result:[{sender:'Private sender',subject:'Private subject',snippet:'Private body'}]}]);
 expect(await local.run('Read 1 email in my inbox',1,signal())).toContain('Private subject');
 expect(exec).toHaveBeenCalledWith(expect.objectContaining({func:captureMailPreviews,args:[1,url]}));
 url='https://example.com/';
 expect(await local.handles('What about that?',1)).toBe(true);
 local.reset();expect(await local.handles('What about that?',1)).toBe(false);
});
it('fills only approved matched contact values and verifies the result',async()=>{
 url='https://example.com/form';
 const field={id:crypto.randomUUID(),formId:crypto.randomUUID(),label:'First name',slot:'firstName',action:url,method:'post'};
 exec.mockResolvedValueOnce([{documentId:'document',result:{kind:'profile-fields',fields:[field]}}])
  .mockResolvedValueOnce([{documentId:'document',result:{kind:'profile-filled',count:1}}])
  .mockResolvedValueOnce([{documentId:'document',result:{kind:'profile-verified',count:1}}]);
 const local=new LocalConversation(8,approve);
 expect(await local.run('Fill this form using my saved details',1,signal())).toContain('filled and verified 1');
 expect(approve).toHaveBeenCalledWith(expect.objectContaining({detail:expect.stringContaining('Casey')}),expect.any(AbortSignal));
 expect(exec.mock.calls[1][0]).toMatchObject({func:inspectProfileForm,args:[[expect.objectContaining({value:'Casey'})],'write',url]});
});
it('declined contact form review never writes data',async()=>{
 url='https://example.com/form';const field={id:crypto.randomUUID(),formId:crypto.randomUUID(),label:'First name',slot:'firstName',action:url,method:'post'};
 exec.mockResolvedValueOnce([{documentId:'document',result:{kind:'profile-fields',fields:[field]}}]);
 const local=new LocalConversation(8,async()=>false);
 expect(await local.run('Fill this form using my saved details',1,signal())).toContain('did not fill');
 expect(exec).toHaveBeenCalledTimes(1);
});
