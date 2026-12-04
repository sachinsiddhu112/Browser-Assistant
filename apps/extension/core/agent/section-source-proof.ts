import {publicResearchUrl} from '../research';
import {privateInferenceSurface} from './data-policy';
import type {BrowserAdapter} from './browser-adapter';
import {referenceKey} from './item-catalog';
import {captureSectionEvidence,type SectionEvidence} from './section-evidence';
import type {VerifiedObjectiveOutput} from '@browser-assistant/shared';

type ReadReceipt=Extract<VerifiedObjectiveOutput,{outputKey:'read_page'}>;
export const sectionContentKey=(section:Extract<SectionEvidence,{status:'verified'}>)=>
 referenceKey(JSON.stringify(['verified public section',section.heading,section.excerpts.slice(0,16).map(text=>text.slice(0,450))]));

/** Resolve a source receipt without activating its tab. Valid only when the
 * caller has separately bound the user-authorized destination TabRef. */
export async function verifyInactiveSection(
 adapter:Pick<BrowserAdapter,'getTab'|'bindDocument'|'executeScript'>,
 source:ReadReceipt,heading:string,windowId:number,targetTabId:number,
 allowed:(url:string)=>Promise<boolean>,signal:AbortSignal,
){
 const {tabId,documentId,sourceKey}=source.page;
 if(tabId===targetTabId||source.page.windowId!==windowId||source.read.kind!=='section_summary'||
    !source.read.contentKey||source.read.topicKey!==await referenceKey('public section:'+heading))return false;
 try{
  signal.throwIfAborted();
  const original=await adapter.getTab(tabId),url=original.url;
  if(!url||publicResearchUrl(url)!==url||privateInferenceSurface(url)||sourceKey!==await referenceKey(url))return false;
  const matches=(tab:typeof original)=>tab.id===tabId&&tab.windowId===windowId&&tab.url===url&&
   !tab.active&&!tab.pendingUrl&&tab.status==='complete';
  if(!matches(original)||!await allowed(url))return false;
  const target=await adapter.bindDocument({tabId,documentIds:[documentId]});
  if(target.tabId!==tabId||target.documentIds.length!==1||target.documentIds[0]!==documentId)return false;
  const [capture]=await adapter.executeScript({target,func:captureSectionEvidence,args:[url,heading,false]});
  signal.throwIfAborted();
  return capture?.documentId===documentId&&capture.result?.status==='verified'&&
   await sectionContentKey(capture.result)===source.read.contentKey&&matches(await adapter.getTab(tabId))&&await allowed(url);
 }catch{signal.throwIfAborted();return false}
}
