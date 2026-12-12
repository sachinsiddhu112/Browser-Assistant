import {describe,expect,it,vi} from 'vitest';
import {bindPageProof,isSignInRedirect,waitForTaskTabReturn} from './browser-adapter';
const url='https://example.com/results';
const current=async()=>({id:7,url});
const signal=new AbortController().signal;
const proof={tabId:7,url,documentId:'original'};
describe('landing proof',()=>{
 it('captures and later revalidates only the verified document',async()=>{
  const bindDocument=vi.fn(async()=>({tabId:7,documentIds:['original']}));
  const pending=await bindPageProof({bindDocument},current,7,signal);
  expect(pending).toEqual(proof);
  expect(await bindPageProof({bindDocument},current,7,signal,pending)).toEqual(proof);
  expect(bindDocument.mock.calls).toEqual([[{tabId:7}],[{tabId:7,documentIds:['original']}]]);
 });
 it('rejects a same-URL replacement and an unavailable old frame without falling back',async()=>{
  const bindDocument=vi.fn(async()=>({tabId:7,documentIds:['replacement']}));
  expect(await bindPageProof({bindDocument},current,7,signal,proof)).toBeUndefined();
  bindDocument.mockRejectedValueOnce(Error('Document no longer exists'));
  expect(await bindPageProof({bindDocument},current,7,signal,proof)).toBeUndefined();
  expect(bindDocument.mock.calls).toEqual(Array.from({length:2},()=>[{tabId:7,documentIds:['original']}]));
 });
 it('rejects a changed tab or route while capturing a landing',async()=>{
  const bindDocument=vi.fn(async()=>({tabId:7,documentIds:['original']}));
  const changed=vi.fn(current).mockResolvedValueOnce({id:7,url}).mockResolvedValueOnce({id:7,url:url+'/other'});
  expect(await bindPageProof({bindDocument},changed,7,signal)).toBeUndefined();
  expect(await bindPageProof({bindDocument},async()=>({id:8,url}),7,signal)).toBeUndefined();
  expect(bindDocument).toHaveBeenCalledTimes(1);
 });
});


describe('manual sign-in continuation',()=>{
 const task={id:7,windowId:3,index:1,active:false,status:'complete'};
 const options={tabId:7,windowId:3,allowInactive:true,accept:(landing:string)=>landing===url,signal};
 it('waits through an unrelated URL and a loading document, then resumes in the same background tab',async()=>{
  const getTab=vi.fn()
   .mockResolvedValueOnce({...task,url:'https://example.com/sign-in'})
   .mockResolvedValueOnce({...task,url,pendingUrl:url,status:'loading'})
   .mockResolvedValueOnce({...task,url:'https://example.com/other'})
   .mockResolvedValueOnce({...task,url});
  expect(await waitForTaskTabReturn({getTab},options,async()=>{})).toBe(true);
  expect(getTab.mock.calls).toEqual([[7],[7],[7],[7]]);
 });
 it('stops if the task tab moves to another window or closes',async()=>{
  const pause=vi.fn(async()=>{});
  const getTab=vi.fn().mockResolvedValueOnce({...task,windowId:4,url}).mockRejectedValueOnce(new Error('Tab closed'));
  expect(await waitForTaskTabReturn({getTab},options,pause)).toBe(false);
  expect(await waitForTaskTabReturn({getTab},options,pause)).toBe(false);
  expect(pause).not.toHaveBeenCalled();
 });
 it('does not return when the task has been cancelled during sign-in',async()=>{
  const controller=new AbortController();
  const getTab=vi.fn(async()=>({...task,url:'https://example.com/sign-in'}));
  await expect(waitForTaskTabReturn({getTab},{...options,signal:controller.signal},
   async()=>controller.abort())).rejects.toThrow();
  expect(getTab).toHaveBeenCalledOnce();
 });
});

it('recognizes HTTPS identity handoffs without accepting arbitrary redirects',()=>{
 const url='https://example.org/home';
 expect(isSignInRedirect(url,'https://id.example.com/oauth2/authorize')).toBe(true);
 expect(isSignInRedirect(url,'https://accounts.example.org/start')).toBe(true);
 expect(isSignInRedirect(url,'https://example.org/home?next=/login')).toBe(false);
 expect(isSignInRedirect(url,'http://example.org/login')).toBe(false);
 expect(isSignInRedirect(url,'https://example.org/document')).toBe(false);
});
