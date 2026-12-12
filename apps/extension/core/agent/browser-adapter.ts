import {pageTarget} from '../page-access';

/** Trusted local transport. Tool handlers retain authorization and verification. */
export type BrowserTab={id?:number;windowId?:number;index:number;active:boolean;url?:string;title?:string;pendingUrl?:string;status?:string;mutedInfo?:{muted:boolean}};
export type BoundDocument={tabId:number;documentIds:string[]};
export interface BrowserAdapter {
 listTabs(query:{windowId?:number;active?:boolean}):Promise<BrowserTab[]>;
 getTab(tabId:number):Promise<BrowserTab>;
 createTab(windowId:number,url?:string,active?:boolean):Promise<BrowserTab>;
 navigateTab(tabId:number,url:string):Promise<BrowserTab|undefined>;
 activateTab(tabId:number):Promise<BrowserTab|undefined>;
 closeTab(tabId:number):Promise<void>;
 setMuted(tabId:number,muted:boolean):Promise<BrowserTab|undefined>;
 getZoom(tabId:number):Promise<number>;
 getZoomSettings(tabId:number):Promise<{mode?:string;scope?:string}>;
 setZoom(tabId:number,zoom:number):Promise<void>;
 enablePerTabZoom(tabId:number):Promise<void>;
 bindDocument(target:{tabId:number;documentIds?:string[]}):Promise<BoundDocument>;
 /** Compatibility boundary for trusted isolated-world functions, never model code. */
 executeScript:typeof browser.scripting.executeScript;
}
export function createChromeBrowserAdapter():BrowserAdapter{
 return {
  listTabs:query=>browser.tabs.query(query),
  getTab:id=>browser.tabs.get(id),
  createTab:(windowId,url,active=true)=>browser.tabs.create({windowId,active,...(url===undefined?{}:{url})}),
  navigateTab:(id,url)=>browser.tabs.update(id,{url}),
  activateTab:id=>browser.tabs.update(id,{active:true}),
  closeTab:id=>browser.tabs.remove(id),
  setMuted:(id,muted)=>browser.tabs.update(id,{muted}),
  getZoom:id=>browser.tabs.getZoom(id),
  getZoomSettings:id=>browser.tabs.getZoomSettings(id),
  setZoom:(id,zoom)=>browser.tabs.setZoom(id,zoom),
  enablePerTabZoom:id=>browser.tabs.setZoomSettings(id,{mode:'automatic',scope:'per-tab'}),
  bindDocument:pageTarget,
  get executeScript(){return browser.scripting.executeScript.bind(browser.scripting)},
 };
}

export type PageProof={tabId:number;url:string;documentId:string};
/** Pin a newly verified landing, or recheck that same proof. Never substitute a
 * new document at the same URL when consuming evidence from a prior action. */
export async function bindPageProof(adapter:Pick<BrowserAdapter,'bindDocument'>,
 current:()=>Promise<{id:number;url?:string}>,id:number,signal:AbortSignal,known?:PageProof):Promise<PageProof|undefined>{
 if(known&&known.tabId!==id)return;
 try{
  signal.throwIfAborted();
  const tab=await current();
  if(tab.id!==id||!tab.url?.startsWith('https:')||known&&tab.url!==known.url)return;
  const doc=await adapter.bindDocument({tabId:id,...(known?{documentIds:[known.documentId]}:{})});
  const reached=await current();
  signal.throwIfAborted();
  const documentId=doc.documentIds[0];
  if(doc.tabId===id&&reached.id===id&&reached.url===tab.url&&documentId&&(!known||known.documentId===documentId))
   return {tabId:id,url:tab.url,documentId};
 }catch{signal.throwIfAborted()}
}


// A login screen is only a reason to pause. Only the approved landing can resume execution.
export function isSignInRedirect(destination:string,landed:string){
 try{
  const expected=new URL(destination),actual=new URL(landed);
  if(expected.protocol!=='https:'||actual.protocol!=='https:'||actual.username||actual.password||
     expected.href===actual.href)return false;
  // Pause on an identity redirect without authorizing access to that origin.
  // Only the original task tab's approved destination can end the pause.
  return /(?:^|\/)(?:login|log-in|signin|sign-in|authenticate|authorize|oauth2?|sso|challenge)(?:\/|$)/i.test(actual.pathname)||
   /^(?:accounts|login|auth|sso)\./i.test(actual.hostname);
 }catch{return false}
}
/** A manual step can satisfy an existing landing predicate, never create a new
 * destination. Waiting performs only tab reads and stops when the bound tab leaves. */
export async function waitForTaskTabReturn(adapter:Pick<BrowserAdapter,'getTab'>,options:{
 tabId:number;windowId:number;allowInactive:boolean;accept(url:string):boolean;signal:AbortSignal;
},pause:()=>Promise<void>=()=>new Promise(resolve=>setTimeout(resolve,300))){
 const {tabId,windowId,allowInactive,accept,signal}=options;
 for(;;){
  signal.throwIfAborted();
  const tab=await adapter.getTab(tabId).catch(()=>undefined);
  signal.throwIfAborted();
  if(tab?.id!==tabId||tab.windowId!==windowId)return false;
  if((tab.active||allowInactive)&&tab.status==='complete'&&!tab.pendingUrl&&tab.url&&accept(tab.url))
   return true;
  await pause();
 }
}
