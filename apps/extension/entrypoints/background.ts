import {registerConversationRuntime} from '../core/conversation-runtime';
import {companionDraftKey,type CompanionDraft} from '../core/companion-draft';
import {assertTabOriginAllowed,BLOCKED_ORIGINS_KEY,matchesBlockedRule} from '../core/blocked-origins';
import {pageTarget,requireWebTab} from '../core/page-access';
import {PanelUtilityRequest} from '@browser-assistant/shared';
export default defineBackground(()=>{
 // Restrict private extension settings and drafts to trusted contexts.
 const trustedAccess=Promise.resolve().then(()=>Promise.all(
  [browser.storage.local,browser.storage.session].map(area=>
   (area as typeof area & {setAccessLevel(opts:{accessLevel:'TRUSTED_CONTEXTS'}):Promise<void>}).setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})),
 )).then(()=>true,()=>false);
 registerConversationRuntime(trustedAccess);
 let queue:Promise<unknown>=Promise.resolve();
 function serial<T>(fn:()=>Promise<T>):Promise<T>{const next=queue.then(fn,fn);queue=next.catch(()=>{});return next}
 async function activeTab(windowId:number,needsPage=true){
  const [t]=await browser.tabs.query({active:true,windowId});
  if(needsPage)requireWebTab(t);
  if(t?.id===undefined)throw new Error('No active Chrome tab is available');
  await assertTabOriginAllowed(t,needsPage);
  return t.id;
 }
 async function inject(tabId:number){await browser.scripting.executeScript({target:await pageTarget({tabId}),files:['/overlay.js']})}
 const companionKey=(tabId:number)=>'assistant.companion.'+tabId;
 type CompanionPrefs={origin:string;visible:boolean;launcherHidden?:boolean;editorToken?:string;editorDocumentId?:string;x?:number;y?:number};
 async function readCompanion(tabId:number):Promise<CompanionPrefs|undefined>{
  const key=companionKey(tabId);
  return (await browser.storage.session.get(key))[key] as CompanionPrefs|undefined;
 }
 async function restoreCompanion(tabId:number){
  const prefs=await readCompanion(tabId);
  if(!prefs)return;
  const tab=await browser.tabs.get(tabId);
  const origin=new URL(requireWebTab(tab).url).origin;
  if(prefs.origin!==origin)return;
  await assertTabOriginAllowed(tab,true);
  if(await browser.permissions.contains({origins:[origin+'/*']}))await inject(tabId);
 }
 browser.tabs.onRemoved.addListener(tabId=>{
  void browser.storage.session.remove(companionKey(tabId)).catch(()=>{});
 });
 browser.tabs.onUpdated.addListener((tabId,change)=>{
  if(change.status==='complete')void restoreCompanion(tabId).catch(()=>{});
 });
 async function removeCompanions(predicate:(tab:{url?:string})=>Promise<boolean>){
  const tabs=await browser.tabs.query({});
  for(const tab of tabs)if(tab.id!==undefined&&await readCompanion(tab.id)&&await predicate(tab))
   await browser.tabs.sendMessage(tab.id,{type:'PAGE_COMPANION_REMOVE'}).catch(()=>{});
 }
 browser.permissions.onRemoved.addListener(removed=>{
  if(!removed.origins?.length)return;
  void removeCompanions(async tab=>!!tab.url&&/^https?:\/\//.test(tab.url)&&
   !await browser.permissions.contains({origins:[new URL(tab.url).origin+'/*']})).catch(()=>{});
 });
 browser.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local'||!(BLOCKED_ORIGINS_KEY in changes))return;
  const blocked:unknown=changes[BLOCKED_ORIGINS_KEY]?.newValue;
  void removeCompanions(async tab=>!Array.isArray(blocked)||!!tab.url&&blocked.some(rule=>typeof rule==='string'&&matchesBlockedRule(rule,tab.url!))).catch(()=>{});
 });
 browser.windows.onRemoved.addListener(windowId=>{void serial(()=>browser.storage.session.remove(companionDraftKey(windowId))).catch(()=>{})});
 // Chrome's automatic side-panel toggle intentionally skips the activeTab grant.
 // Use the normal action click, then open the panel during that same gesture.
 const canOpenPanel=typeof browser.sidePanel.open==='function';
 if(canOpenPanel)browser.action.onClicked.addListener(tab=>{
  void browser.sidePanel.open({windowId:tab.windowId}).catch(console.error);
 });
 // Clear the automatic toggle left by earlier versions. Keep a fallback for Chrome 114–115.
 void browser.sidePanel.setPanelBehavior({openPanelOnActionClick:!canOpenPanel}).catch(console.error);
 browser.runtime.onMessage.addListener((raw,sender,respond)=>{
  if(raw?.type==='COMPANION_EDITOR_DRAFT'){
   const tab=sender.tab;
   const text=typeof raw.text==='string'&&raw.text.length<=1000?raw.text.trim():'';
   if(sender.id!==browser.runtime.id||sender.origin!==browser.runtime.getURL('/').replace(/\/$/,'')||
      sender.url!==browser.runtime.getURL('/companion-editor.html')+'#editor='+raw.token||
      typeof raw.token!=='string'||!/^[-a-f0-9]{36}$/.test(raw.token)||!sender.frameId||
      tab?.id===undefined||!tab.active||tab.incognito||!tab.url||!text)return false;
   const tabId=tab.id,windowId=tab.windowId,url=tab.url;
   // Request the panel during the click gesture. Keep a valid draft even if
   // Chrome rejects opening the panel (for example, when activation is lost).
   const opened=canOpenPanel?browser.sidePanel.open({windowId}).then(()=>true,()=>false):Promise.resolve(false);
   void serial(async()=>{
    if(!await trustedAccess)throw Error('Could not protect the draft.');
    const prefs=await readCompanion(tabId);
    const latest=await browser.tabs.get(tabId);
    if(!prefs||prefs.editorToken!==raw.token||!prefs.editorDocumentId||prefs.origin!==new URL(url).origin||
       !latest.active||latest.url!==url||latest.windowId!==windowId)throw Error('The companion page is unavailable.');
    const documentId=prefs.editorDocumentId;
    await pageTarget({tabId,documentIds:[documentId]});
    const draft:CompanionDraft={text,tabId,url,documentId,expiresAt:Date.now()+60_000};
    await browser.storage.session.set({[companionDraftKey(windowId)]:draft});
    return {accepted:true,opened:await opened};
   }).then(respond,()=>respond({accepted:false}));
   return true;
  }
  if(raw?.type==='PAGE_COMPANION'){
   const tab=sender.tab;
   if(sender.id!==browser.runtime.id||sender.frameId!==0||tab?.id===undefined||raw.action!=='get'&&!tab.active||!sender.url||sender.url!==tab.url||
      !/^https?:\/\//.test(sender.url)||!['get','open','show','hide','position','dismiss-launcher'].includes(raw.action))return false;
   const tabId=tab.id;
   if(raw.action==='open'){
    if(!canOpenPanel)return false;
    void browser.sidePanel.open({windowId:tab.windowId}).then(()=>respond({opened:true}),()=>respond({opened:false}));
    return true;
   }
   void serial(async()=>{
    await assertTabOriginAllowed(tab,true);
    const prefs=await readCompanion(tabId);
    if(!prefs||prefs.origin!==new URL(sender.url!).origin)return null;
    if(raw.action==='get'){
     if(sender.documentId&&prefs.editorDocumentId!==sender.documentId){
      prefs.editorToken=crypto.randomUUID();
      prefs.editorDocumentId=sender.documentId;
      await browser.storage.session.set({[companionKey(tabId)]:prefs});
     }
     return {visible:prefs.visible,launcherHidden:prefs.launcherHidden,x:prefs.x,y:prefs.y,editorToken:prefs.editorToken};
    }
    if(raw.action==='hide')prefs.visible=false;
    else if(raw.action==='dismiss-launcher')prefs.launcherHidden=true;
    else{
     if(typeof raw.x!=='number'||typeof raw.y!=='number'||![raw.x,raw.y].every(n=>Number.isFinite(n)&&n>=0&&n<=32768))return null;
     prefs.x=raw.x;prefs.y=raw.y;
     if(raw.action==='show')prefs.visible=true;
    }
    await browser.storage.session.set({[companionKey(tabId)]:prefs});
    return prefs;
   }).then(respond,()=>respond(null));
   return true;
  }
  if(sender.id!==browser.runtime.id||sender.url!==browser.runtime.getURL('/sidepanel.html'))return false;
  const parsed=PanelUtilityRequest.safeParse(raw);
  if(!parsed.success)return false;
  void serial(async()=>{
   if(!await trustedAccess)throw new Error('Could not protect extension storage.');
   const {windowId,type}=parsed.data;
   const window=await browser.windows.get(windowId);
   if(window.incognito||(sender.tab&&sender.tab.windowId!==windowId))throw new Error('The Chrome window is unavailable.');
   if(type==='COMPANION_DRAFT_TAKE'){
    const key=companionDraftKey(windowId);
    const draft=(await browser.storage.session.get(key))[key] as CompanionDraft|undefined;
    if(!draft)return {ok:true,draft:null};
    await browser.storage.session.remove(key);
    if(Date.now()>draft.expiresAt)return {ok:true,draft:null};
    const [tab]=await browser.tabs.query({active:true,windowId});
    if(tab?.id!==draft.tabId||tab.url!==draft.url||tab.incognito)return {ok:true,draft:null};
    await pageTarget({tabId:draft.tabId,documentIds:[draft.documentId]});
    return {ok:true,draft:draft.text};
   }
   const tabId=await activeTab(windowId);
   const origin=new URL(requireWebTab(await browser.tabs.get(tabId)).url).origin;
   const existing=await readCompanion(tabId);
   const prefs=existing?.origin===origin?{...existing,launcherHidden:false}:{origin,visible:false};
   await browser.storage.session.set({[companionKey(tabId)]:prefs});
   await inject(tabId);
   await browser.tabs.sendMessage(tabId,{type:'PAGE_COMPANION_SHOW_LAUNCHER'}).catch(()=>{});
   return {ok:true};
  }).then(respond,e=>respond({ok:false,error:e instanceof Error?e.message:'Could not use the page launcher.'}));
  return true;
 });
});
