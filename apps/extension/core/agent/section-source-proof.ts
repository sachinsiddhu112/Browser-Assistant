import {publicResearchUrl} from '../research';
import {privateInferenceSurface} from './data-policy';
import type {BrowserAdapter} from './browser-adapter';
import {referenceKey} from './item-catalog';
import {captureSectionEvidence,type SectionEvidence} from './section-evidence';
import type {VerifiedObjectiveOutput} from '@browser-assistant/shared';

type ReadReceipt=Extract<VerifiedObjectiveOutput,{outputKey:'read_page'}>;
export const sectionContentKey=(section:Extract<SectionEvidence,{status:'verified'}>)=>
 referenceKey(JSON.stringify(['verified public section',section.heading,section.excerpts.slice(0,16).map(text=>text.slice(0,450))]));

/** Reobserve a verified section without activating or navigating its tab. */
export async function readVerifiedSection(
 adapter:Pick<BrowserAdapter,'getTab'|'bindDocument'|'executeScript'>,
 source:ReadReceipt,selector:string|number,windowId:number,binding:{role:'active'|'inactive_source';targetTabId:number},
 allowed:(url:string)=>Promise<boolean>,signal:AbortSignal,
){
 const {tabId,documentId,sourceKey}=source.page;
 const active=binding.role==='active';
 if((tabId===binding.targetTabId)!==active||source.page.windowId!==windowId||source.read.kind!=='section_summary'||
    !source.read.contentKey||!source.read.topicKey||
    (typeof selector==='number'?source.read.sectionPosition!==selector:
     source.read.topicKey!==await referenceKey('public section:'+selector)))return;
 try{
  signal.throwIfAborted();
  const original=await adapter.getTab(tabId),url=original.url;
  if(!url||publicResearchUrl(url)!==url||privateInferenceSurface(url)||sourceKey!==await referenceKey(url))return;
  const matches=(tab:typeof original)=>tab.id===tabId&&tab.windowId===windowId&&tab.url===url&&
   tab.active===active&&!tab.pendingUrl&&tab.status==='complete';
  if(!matches(original)||!await allowed(url))return;
  const target=await adapter.bindDocument({tabId,documentIds:[documentId]});
  if(target.tabId!==tabId||target.documentIds.length!==1||target.documentIds[0]!==documentId)return;
  const [capture]=await adapter.executeScript({target,func:captureSectionEvidence,args:[url,selector,false]});
  signal.throwIfAborted();
  if(capture?.documentId!==documentId||capture.result?.status!=='verified'||
     await sectionContentKey(capture.result)!==source.read.contentKey||
     (typeof selector==='number'&&source.read.topicKey!==await referenceKey('public section:'+capture.result.heading))||!matches(await adapter.getTab(tabId))||!await allowed(url))return;
  // The route alone cannot distinguish a same-address reload that happened
  // while the content digest or permission check was awaiting completion.
  const current=await adapter.bindDocument(target);
  signal.throwIfAborted();
  if(current.tabId===tabId&&current.documentIds.length===1&&current.documentIds[0]===documentId&&
     matches(await adapter.getTab(tabId)))return capture.result;
 }catch{signal.throwIfAborted()}
}

export function readVerifiedInactiveSection(
 adapter:Parameters<typeof readVerifiedSection>[0],source:ReadReceipt,selector:string|number,windowId:number,targetTabId:number,
 allowed:Parameters<typeof readVerifiedSection>[5],signal:AbortSignal,
){
 return readVerifiedSection(adapter,source,selector,windowId,{role:'inactive_source',targetTabId},allowed,signal);
}

export async function verifyInactiveSection(...args:Parameters<typeof readVerifiedInactiveSection>){
 return !!await readVerifiedInactiveSection(...args);
}
