import {describe,expect,it,vi} from 'vitest';
import {bindPageProof} from './browser-adapter';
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
