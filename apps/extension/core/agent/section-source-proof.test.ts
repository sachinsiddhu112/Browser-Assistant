import {describe,expect,it,vi} from 'vitest';
import {VerifiedObjectiveOutput} from '@browser-assistant/shared';
import {bindObjectiveAuthority,localObjectiveProposal} from './objective-authority';
import {ObjectiveOutputStore} from './objective-output-store';
import {referenceKey} from './item-catalog';
import {sectionContentKey,verifyInactiveSection} from './section-source-proof';
import type {BrowserAdapter} from './browser-adapter';

const command='Summarize the section about Storage limits in two points; then open a new tab; then search YouTube for tutorials about that section in this tab';
describe('typed public section and separate destination allocation',()=>{
 it('requires two distinct producers and rejects substituted tab or source receipts',()=>{
  const proposal=localObjectiveProposal(command);
  expect(proposal?.map(row=>row.capability)).toEqual(['summarize_page','tab','catalog_search']);
  const graph=bindObjectiveAuthority(proposal!,command,()=>undefined);
  expect(graph[2]).toMatchObject({dependsOn:['o2','o1'],authority:{query:'Storage limits tutorials',placement:'current',
   section:{producer:'o1',heading:'Storage limits',targetTabProducer:'o2'}},
   input:{objectiveId:'o1',outputKey:'read_page',revision:1},
   additionalInputs:[{objectiveId:'o2',outputKey:'tab',revision:1}]});
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),graph)).not.toThrow();
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),[...graph.slice(0,2),{...graph[2],additionalInputs:[]}])).toThrow();
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),[graph[0],{...graph[1],dependsOn:[]},graph[2]])).toThrow();
  expect(localObjectiveProposal(command.replace('Storage limits','my Gmail'))).toBeUndefined();
 });
 it('retains the prior verified section and tab across bounded non-adjacent steps',()=>{
  const bridged=command.replace('; then open', '; then find slots on this page; then open')
   .replace('; then search','; then mute this tab; then search');
  const proposal=localObjectiveProposal(bridged);
  expect(proposal?.map(row=>row.capability)).toEqual(['summarize_page','summarize_page','tab','tab','catalog_search']);
  const graph=bindObjectiveAuthority(proposal!,bridged,()=>undefined);
  expect(graph[4]).toMatchObject({dependsOn:['o4','o1','o3'],authority:{query:'Storage limits tutorials',
   section:{producer:'o1',heading:'Storage limits',targetTabProducer:'o3'}},
   input:{objectiveId:'o1',outputKey:'read_page',revision:1},
   additionalInputs:[{objectiveId:'o3',outputKey:'tab',revision:1}]});
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),graph)).not.toThrow();
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),graph.map(row=>row.id==='o3'?{...row,dependsOn:['o1']}:row))).toThrow();
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),graph.map(row=>row.id==='o4'?{...row,dependsOn:['o1']}:row))).toThrow();
  expect(localObjectiveProposal(bridged.replace('mute this tab','switch to the previous tab'))).toBeUndefined();
  expect(localObjectiveProposal(bridged.replace('find slots on this page','open GitHub in this tab'))).toBeUndefined();
  expect(localObjectiveProposal(bridged.replace('mute this tab','open another new tab'))).toBeUndefined();
  expect(localObjectiveProposal(bridged.replace('open a new tab; then ',''))).toBeUndefined();
 });
 it('proves the exact inactive source route, document, content, permission and distinct target',async()=>{
  const url='https://example.com/docs';
  const expected={status:'verified' as const,heading:'Storage limits',excerpts:['Accounts have ten slots.','Expired slots are reusable.']};
  const receipt=VerifiedObjectiveOutput.parse({outputKey:'read_page',taskId:crypto.randomUUID(),objectiveId:'o1',observationId:'observed',
   actionId:1,revision:1,page:{tabId:4,windowId:5,documentId:'original',sourceKey:await referenceKey(url)},
   read:{kind:'section_summary',count:2,topicKey:await referenceKey('public section:Storage limits'),contentKey:await sectionContentKey(expected)}});
  if(receipt.outputKey!=='read_page')throw Error('wrong test receipt');
  const tab={id:4,index:1,windowId:5,url,status:'complete',active:false};
  const getTab=vi.fn(async()=>tab),bindDocument=vi.fn(async()=>({tabId:4,documentIds:['original']}));
  const execute=vi.fn(async()=>[{documentId:'original',result:expected}]);
  const adapter={getTab,bindDocument,executeScript:execute as unknown as BrowserAdapter['executeScript']};
  const allowed=vi.fn(async()=>true);
  const verify=(target=8)=>verifyInactiveSection(adapter,receipt,'Storage limits',5,target,allowed,new AbortController().signal);
  await expect(verify()).resolves.toBe(true);
  bindDocument.mockResolvedValueOnce({tabId:4,documentIds:['original']})
   .mockResolvedValueOnce({tabId:4,documentIds:['same-url-replacement']});
  await expect(verify()).resolves.toBe(false);
  await expect(verify(4)).resolves.toBe(false);
  allowed.mockResolvedValueOnce(false);
  await expect(verify()).resolves.toBe(false);
  getTab.mockResolvedValueOnce({...tab,url:url+'?replaced'});
  await expect(verify()).resolves.toBe(false);
  bindDocument.mockResolvedValueOnce({tabId:4,documentIds:['same-url-replacement']});
  await expect(verify()).resolves.toBe(false);
  execute.mockResolvedValueOnce([{documentId:'original',result:{...expected,excerpts:['Changed source.']}}]);
  await expect(verify()).resolves.toBe(false);
  getTab.mockResolvedValueOnce(tab).mockResolvedValueOnce({...tab,active:true});
  await expect(verify()).resolves.toBe(false);
 });
});
