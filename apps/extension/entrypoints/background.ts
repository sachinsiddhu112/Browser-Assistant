import {registerConversationRuntime} from '../core/conversation-runtime';
import {companionDraftKey,type CompanionDraft} from '../core/companion-draft';
import {sessionReadResumeKey} from '../core/context/session-read-resume';
import {readRouterReturn,routerReturnKey,routerReturnWitness} from '../core/context/router-return';
import {applicationDispatchKey,guidedSessionAttemptsKey,interruptedGuidedAttempts,playbackDispatchKey,playbackEffects,researchDispatchKey,routerSessionAttemptsKey,SessionAttempts,sessionAttemptsKey,siteLookupDispatchKey,type GuidedEffect,type RouterEffect} from '../core/context/session-attempts';
import type {JournalEvent} from '../core/context/contracts';
import {privateMailbox} from '../core/private-mail';
import {assertOriginAllowed,assertTabOriginAllowed,readBlockedOrigins,UNKNOWN_HISTORY,BLOCKED_ORIGINS_KEY} from '../core/blocked-origins';
import {clearNavigationReference,explicitNextGoal,requestedTab} from '../core/navigation-intent';
import {pageCatalogKey,visiblePageLinks} from '../core/page-links';
import {assertSiteAccess,pageTarget,requireWebTab} from '../core/page-access';
import {DraftContinuations} from '../core/context/draft-continuation';
import {SessionResources} from '../core/context/resource-registry';
import {sessionRelationshipsKey} from '../core/context/session-relationships';
import {navigationProvenanceKey} from '../core/context/navigation-provenance';
import {reversibleHistoryKey,reversibleKey} from '../core/context/reversible';
import {addChatNote,beginChatTurn,chatKey,freshChat,taskKey,WorkingChat,type VerifiedOutcome} from '../core/working-chat';
import {inspectYouTubePlayer,readYouTubeChoices,sameYouTubeDestination} from '../core/youtube';
import {inspectProfileForm,matchSavedDetails,Profile,ProfileTarget,ProfileValuesKey,emptyProfile} from '../core/profile';
import {parseFormIntent} from '../core/form-intent';
import {parseSiteIntent,siteLandingAllowed} from '../core/site-intent';
import {Request,Session,VideoApproval,cancel,possiblePlaybackEffect,settlePlaybackEffects,terminal} from '../core/session';
import {routeIntent,allowedNavigation,YOUTUBE_HOME} from '../core/intent';
import {Action} from '@browser-assistant/shared';
import {GUIDED_TIMEOUT_MS,splitCapture,MAX_GUIDED_STEPS,labelDraft} from '../core/guided-contract';
import {readGuidedViewport} from '../core/guided-page';
import {movePage} from '../core/scroll-motion';
import {nextZoom,tabOperation} from '../core/tab-operations';
export default defineBackground(()=>{
 // The restriction must succeed before serving any profile operation.
 const profileAccess=Promise.resolve().then(()=>Promise.all(
  [browser.storage.local,browser.storage.session].map(area=>
   (area as typeof area & {setAccessLevel(opts:{accessLevel:'TRUSTED_CONTEXTS'}):Promise<void>}).setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})),
 )).then(()=>true,()=>false);
 registerConversationRuntime(profileAccess);
 let queue:Promise<unknown>=Promise.resolve();
 function serial<T>(fn:()=>Promise<T>):Promise<T>{const next=queue.then(fn,fn);queue=next.catch(()=>{});return next}
 async function read(windowId:number){
  const key=taskKey(windowId);
  const p=Session.safeParse((await browser.storage.session.get(key))[key]);
  return p.success?p.data:null;
 }
 async function readChat(windowId:number){
  const key=chatKey(windowId);
  const parsed=WorkingChat.safeParse((await browser.storage.session.get(key))[key]);
  return parsed.success?parsed.data:freshChat();
 }
 async function write(s:Session,structural:Record<string,unknown>={}){
  if(s.windowId===undefined)throw new Error('Task has no browser window');
  const update:Record<string,unknown>={...structural,[taskKey(s.windowId)]:s};
  if(s.turnId&&terminal(s)&&s.phase!=='cancelled'){
   const before=await readChat(s.windowId);
   const after=addChatNote(before,s.turnId,{kind:s.phase==='needs-input'&&s.command==='Guided task'?'question':s.phase==='error'?'status':'result',result:s.message.slice(0,600),...(s.verified?.length?{verified:s.verified}:{}),...(s.followupPage?{page:s.followupPage}:{})});
   if(before!==after)update[chatKey(s.windowId)]=after;
  }
  await browser.storage.session.set(update);
  try{await assertTabOriginAllowed(await browser.tabs.get(s.tabId),true);await browser.tabs.sendMessage(s.tabId,{type:'STATE',phase:s.phase});}catch{}
  return s;
 }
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
 async function sendPage(tabId:number,documentId:string,message:Record<string,unknown>){
  const tab=await browser.tabs.get(tabId);
  const url=requireWebTab(tab).url;
  await assertTabOriginAllowed(tab,true);
  return browser.tabs.sendMessage(tabId,{...message,expectedOrigin:new URL(url).origin},{documentId});
 }
 async function step<T>(s:Session,fn:()=>Promise<T>):Promise<T>{return serial(async()=>{const c=await read(s.windowId!);if(c?.id!==s.id||terminal(c))throw new Error('Task stopped');const taskTab=await browser.tabs.get(c.tabId);await assertTabOriginAllowed(taskTab);if(taskTab.windowId!==s.windowId)throw new Error('The browser tab moved to another window. Start again.');return fn()})}
 const playbackAttempts=new Map<number,{id:string;ledger:SessionAttempts}>();
 const playbackUncertain='The reviewed video action may have run, but could not be verified. Check YouTube; nothing was replayed.';
 function finishPlaybackLedger(s:Session){
  const windowId=s.windowId!,entry=playbackAttempts.get(windowId);
  if(entry?.id!==s.id)return {};
  return {[playbackDispatchKey(windowId)]:entry.ledger.interrupt()};
 }
 async function finish(s:Session,phase:'success'|'error'|'needs-input',message:string,verified?:VerifiedOutcome[]){await serial(async()=>{
  const c=await read(s.windowId!);
  if(c?.id===s.id&&!terminal(c))await write({...c,phase,message,playbackEffects:settlePlaybackEffects(c.playbackEffects),
   ...(verified?{verified}:{}),videoApproval:undefined,guided:undefined,draft:undefined,review:undefined},finishPlaybackLedger(c));
 })}
 async function waitFor<T>(s:Session,fn:()=>Promise<T|undefined>,polls=40):Promise<T>{for(let i=0;i<polls;i++){const r=await step(s,fn);if(r!==undefined)return r;await new Promise(r=>setTimeout(r,250))}throw new Error('Timed out verifying browser state')}
 const routerAttempts=new Map<number,{id:string;ledger:SessionAttempts}>();
 const routerUncertain='The browser action may have run, but I couldn’t verify it. Nothing was replayed. Check Chrome before trying again.';
 function routeAccount(s:Session,source:{url?:string;windowId:number}){
  type RouterAttempt={kind:RouterEffect;issued:boolean;verified:boolean;settled:boolean};
  const attempts:RouterAttempt[]=[];
  const windowId=s.windowId!;
  const ledger=new SessionAttempts({taskId:s.id,conversationId:s.id,turnId:s.turnId??s.id});
  const scope=async(phase:JournalEvent['phase'])=>{
   const actionId=attempts.length,objectiveId='o'+actionId;
   ledger.record({taskId:s.id,actionId,objectiveId,operation:attempts[actionId-1].kind,phase,
    objectives:attempts.map(({kind},index)=>({id:'o'+(index+1),requirement:kind,dependsOn:index?['o'+index]:[]})),
    ...(phase==='verified'?{objectiveVerified:true as const}:{})});
   await browser.storage.session.set({[routerSessionAttemptsKey(windowId)]:ledger.snapshot()});
  };
  return {
   async issue(kind:RouterEffect,before:()=>Promise<void>,finalCheck?:()=>Promise<void>){
    const previous=attempts.at(-1);
    if(previous&&!(attempts.length===1&&previous.kind==='router_zoom_settings'&&previous.verified&&kind==='router_zoom'))
     throw new Error('This browser operation was already attempted.');
    const current:RouterAttempt={kind,issued:false,verified:false,settled:false};
    attempts.push(current);
    routerAttempts.set(windowId,{id:s.id,ledger});
    await scope('dispatching');
    await before();
    await exactRouterSource(s,source);
    if(finalCheck)await finalCheck();
    current.issued=true;
   },
   async settle(verified:boolean,noEffect=false){
    const current=attempts.at(-1);
    if(!current||current.settled)return;
    current.settled=true;
    const phase=noEffect?'not_dispatched':verified&&current.issued?'verified':current.issued?'uncertain':'not_dispatched';
    await scope(phase);
    current.verified=phase==='verified';
   },
   possible(){const current=attempts.at(-1);return !!current?.issued&&!current.settled},
  };
 }
 const routerDocumentPins=new WeakMap<object,string>();
 async function exactRouterSource(s:Session,original:{url?:string;windowId:number},useDocument=false){
  const read=async()=>{
   const live=await browser.tabs.get(s.tabId);
   if(!live.active||live.url!==original.url||live.windowId!==original.windowId||live.pendingUrl)
    throw new Error('The source tab changed before the browser action.');
   await assertTabOriginAllowed(live,useDocument);return live;
  };
  const before=await read();
  if(useDocument){
   const pinned=routerDocumentPins.get(original);
   const target=await pageTarget({tabId:s.tabId,...(pinned?{documentIds:[pinned]}:{})});
   await read();
   if(pinned&&target.documentIds[0]!==pinned)throw Error('The source document changed.');
   routerDocumentPins.set(original,target.documentIds[0]);
  }
  return before;
 }
 async function navigate(s:Session,url:string,account:ReturnType<typeof routeAccount>){
  if(!allowedNavigation(url))throw new Error('Navigation denied');
  const source=await step(s,async()=>{
   const t=await browser.tabs.get(s.tabId);
   await exactRouterSource(s,t,true);await assertSiteAccess(url);
   await account.issue('router_navigate',async()=>{await exactRouterSource(s,t,true);await assertSiteAccess(url)});
   await browser.tabs.update(s.tabId,{url});
   return t;
  });
  const destination=await waitFor(s,async()=>{
   const t=await browser.tabs.get(s.tabId);
   return t.active&&t.status==='complete'&&!t.pendingUrl&&(t.url===url||sameYouTubeDestination(t.url,url))?t:undefined;
  });
  // Only same-tab navigations with an independently verified source page can
  // offer a safe return. Saving provenance is not authorization for a click.
  if(source.status==='complete')await step(s,async()=>rememberRouterReturn(s,source.url,destination)).catch(()=>{});
 }
 async function rememberRouterReturn(s:Session,previousUrl:string|undefined,destination:{id?:number;url?:string;incognito?:boolean;windowId:number}){
  const key=routerReturnKey(s.windowId!);
  await browser.storage.session.remove(key);
  if(!previousUrl||!destination.url||destination.incognito||destination.id!==s.tabId||destination.windowId!==s.windowId)return;
  await assertSiteAccess(previousUrl);
  await assertSiteAccess(destination.url);
  await exactRouterSource(s,destination,true);
  const row=routerReturnWitness({windowId:s.windowId,tabId:s.tabId,previousUrl,destinationUrl:destination.url,
   documentId:routerDocumentPins.get(destination),savedAt:Date.now()});
  if(row)await browser.storage.session.set({[key]:row});
 }
 async function execute(s:Session,source:{url?:string;windowId:number}){
 const account=routeAccount(s,source);
 const done=async(phase:'success'|'error'|'needs-input',message:string,verified?:VerifiedOutcome[])=>{
  const possible=account.possible();
  await serial(async()=>{
   const live=await read(s.windowId!);
   if(live?.id===s.id&&!terminal(live))await account.settle(phase==='success');
  }).catch(()=>{});
  await finish(s,phase,phase==='error'&&possible?routerUncertain:message,verified);
 };
 try{
  const operation=tabOperation(s.command);
  if(operation){
   await step(s,async()=>write({...s,phase:'acting',message:'Changing the active tab'}));
   const message=await step(s,async()=>{
    const source=await browser.tabs.get(s.tabId);
    if(!source.active)throw new Error('The active tab changed. Run the command again.');
    if(operation.type==='new-tab'){
     await account.issue('router_tab_new',async()=>{await exactRouterSource(s,source)});
     const created=await browser.tabs.create({windowId:source.windowId,index:source.index+1,active:true});
     if(created.id===undefined||created.id===s.tabId||created.windowId!==source.windowId||!created.active)throw new Error('Could not verify the new tab.');
     await write({...s,tabId:created.id,phase:'acting',message:'Verified the blank tab'});
     return 'Opened a blank new tab';
    }
    await assertTabOriginAllowed(source,true);
    if(operation.type==='audio'){
     await exactRouterSource(s,source,true);
     await account.issue('router_mute',async()=>{await exactRouterSource(s,source,true)});
     const tab=await browser.tabs.update(s.tabId,{muted:operation.muted});
     await exactRouterSource(s,source,true);
     if(tab?.mutedInfo?.muted!==operation.muted)throw new Error('Could not verify the tab audio setting.');
     return operation.muted?'Tab muted':'Tab unmuted';
    }
    if(!/^https?:/.test(source.url??''))throw new Error('Select a regular website before zooming.');
    const pin=async()=>{await exactRouterSource(s,source,true)};
    await pin();
    const current=await browser.tabs.getZoom(s.tabId),target=nextZoom(current,operation.direction);
    const expectedSetting={mode:'automatic',scope:'per-tab'} as const;
    const perTabZoom=async()=>{
     const settings=await browser.tabs.getZoomSettings(s.tabId);
     return settings.mode===expectedSetting.mode&&settings.scope===expectedSetting.scope;
    };
    const sameFactor=(a:number,b:number)=>Math.abs(a-b)<0.001;
    const verifyPrerequisite=async(shouldBePerTab:boolean)=>{
     if(await perTabZoom()!==shouldBePerTab||!sameFactor(await browser.tabs.getZoom(s.tabId),current))
      throw new Error('The zoom setting or level changed. No zoom was sent.');
     await pin();
    };
    if(!sameFactor(target,current)){
     let settingsChanged=false;
     if(!await perTabZoom()){
      await account.issue('router_zoom_settings',pin,()=>verifyPrerequisite(false));
      try{await browser.tabs.setZoomSettings(s.tabId,expectedSetting)}catch{/* Verify independently; never replay an opaque failure. */}
      if(!await perTabZoom())throw new Error('Could not verify tab-scoped zoom settings.');
      await pin();
      await account.settle(true);
      settingsChanged=true;
     }
     try{
      await account.issue('router_zoom',pin,()=>verifyPrerequisite(true));
     }catch(e){
      if(settingsChanged)throw new Error('Tab-scoped zoom settings were applied, but the zoom level was not changed by the assistant.');
      throw e;
     }
     try{await browser.tabs.setZoom(s.tabId,target)}catch{/* Verify independently; never replay an opaque failure. */}
    }
    const actual=await browser.tabs.getZoom(s.tabId);
    if(!sameFactor(target,current)&&!await perTabZoom())throw new Error('Could not verify the scope of the zoom change.');
    await pin();
    if(!sameFactor(actual,target))throw new Error('Could not verify the page zoom.');
    return 'Page zoom is '+Math.round(actual*100)+'%';
   });
   await done('success',message);return;
  }
  const a=routeIntent(s.command);
  const site=!a&&parseSiteIntent(s.command);
  if(site){
   let sourceUrl:string|undefined;
   const opened=await step(s,async()=>{
    const source=await browser.tabs.get(s.tabId);
    if(!source.active)throw new Error('The active tab changed before opening the site');
    await assertTabOriginAllowed(source,site.tab==='current');
    await assertSiteAccess(site.url);await exactRouterSource(s,source,site.tab==='current');
    await account.issue('router_navigate',async()=>{await exactRouterSource(s,source,site.tab==='current');await assertSiteAccess(site.url)});
    if(site.tab==='current'&&source.status==='complete')sourceUrl=source.url;
    return site.tab==='current'?browser.tabs.update(s.tabId,{url:site.url}):
     browser.tabs.create({windowId:source.windowId,index:source.index+1,active:true,url:site.url});
   });
   if(opened?.id===undefined||(site.tab==='current'?opened.id!==s.tabId:opened.id===s.tabId)||opened.windowId!==s.windowId)throw new Error('The requested tab could not be verified');
   const id=opened.id;
   await step(s,async()=>write({...s,tabId:id,phase:'acting',message:'Opening the requested site'}));
   const destination=await waitFor(s,async()=>{
    const tab=await browser.tabs.get(id);
    await assertTabOriginAllowed(tab);
    if(tab.status!=='complete'||tab.pendingUrl)return;
    if(!tab.active)throw new Error('The active tab changed. Check the destination tab.');
    if(!tab.url)return;
    await assertSiteAccess(tab.url);
    if(!siteLandingAllowed(site,tab.url))throw new Error('The browser redirected to a different site. Check the tab before continuing.');
    return tab;
   });
   await step(s,async()=>write({...s,tabId:id,phase:'acting',message:'The requested tab loaded',verifiedSteps:1}));
   if(sourceUrl)await step(s,async()=>rememberRouterReturn(s,sourceUrl,destination)).catch(()=>{});
   const placement=site.tab==='current'?' in this tab':' in a new tab';
   await done('success','Opened '+site.origin+placement);return;
  }
  if(!a)throw new Error('Unsupported command; try Open YouTube, Search Google for ..., Play ... on YouTube, or Scroll down');
  const action=Action.parse(a);
  await step(s,async()=>write({...s,phase:'acting',message:'Executing local skill'}));
  if(action.type==='open_youtube_tab'){
   const opened=await step(s,async()=>{
    const source=await browser.tabs.get(s.tabId);
    if(!source.active)throw new Error('Active tab changed before opening YouTube');
    await assertOriginAllowed(YOUTUBE_HOME);
    await account.issue('router_navigate',async()=>{await exactRouterSource(s,source);await assertSiteAccess(YOUTUBE_HOME)});
    return browser.tabs.create({windowId:source.windowId,index:source.index+1,active:true,url:YOUTUBE_HOME});
   });
   if(opened.id===undefined||opened.id===s.tabId||opened.windowId!==s.windowId)throw new Error('The new tab could not be verified');
   const openedId=opened.id;
   await waitFor(s,async()=>{
    const tab=await browser.tabs.get(openedId);
    await assertTabOriginAllowed(tab,true);
    if(tab.status!=='complete'||tab.pendingUrl)return;
    if(!tab.active||tab.windowId!==s.windowId||tab.url!==YOUTUBE_HOME)throw new Error('A new tab opened, but it did not load the YouTube home page. Check that tab.');
    return true;
   });
   await done('success','Opened YouTube in a new tab');return;
  }
  if(action.type==='navigate'){
   const query=new URL(action.url).searchParams.get('search_query');
   if(query&&new URL(action.url).pathname==='/results'&&!/^search youtube for /i.test(s.command.trim())){
    await navigate(s,action.url,account);
    await step(s,()=>account.settle(true));
    let searchSeen=false;
    try{
     const result=await waitFor(s,async()=>{
      const t=await browser.tabs.get(s.tabId);
      if(!t.active)throw new Error('The active tab changed. Switch back to YouTube and run the task again.');
      if(!sameYouTubeDestination(t.url,action.url))return;
      searchSeen=true;
      const bound=await pageTarget({tabId:s.tabId});
      const [r]=await browser.scripting.executeScript({target:bound,func:readYouTubeChoices,args:[query]});
      if(r?.documentId!==bound.documentIds[0])return;
      const after=await browser.tabs.get(s.tabId);
      if(!after.active||!sameYouTubeDestination(after.url,action.url))throw new Error('The search changed. Start a new task.');
      return r?.result?.length&&after.url?{choices:r.result,sourceUrl:after.url,documentId:bound.documentIds[0]}:undefined;
     },68);
     await step(s,async()=>write({...s,phase:'waiting-confirmation',message:'Choose a YouTube result to play.',videoApproval:VideoApproval.parse({...result,expiresAt:Date.now()+120_000})}));
    }catch(e){
     if(searchSeen&&e instanceof Error&&e.message==='Timed out verifying browser state')
      await done('needs-input','YouTube search is open, but I could not find a playable result. Choose the video on YouTube. Nothing started playing.');
     else if(e instanceof Error&&e.message==='Timed out verifying browser state')
      await done('error','Could not verify that the requested YouTube search loaded. Check the YouTube tab; no video was selected.');
     else throw e;
    }
    return;
   }
   await navigate(s,action.url,account);
   const destination=new URL(action.url),googleQuery=destination.hostname==='www.google.com'&&destination.pathname==='/search'?destination.searchParams.get('q'):null;
   const label=googleQuery??query;
   await done('success',label?(googleQuery?'Google':'YouTube')+' search results opened':'Page opened',
    label?[{action:'search_results_opened',label:label.trim().slice(0,160)||'Search'}]:undefined);return;
  }
  if(action.type==='go_back'){
   const returning=await step(s,async()=>{
    if((await readBlockedOrigins()).length)throw new Error(UNKNOWN_HISTORY);
    const before=await browser.tabs.get(s.tabId),key=routerReturnKey(s.windowId!);
    if(before.incognito)throw new Error(UNKNOWN_HISTORY);
    await exactRouterSource(s,before,true);
    const saved=readRouterReturn((await browser.storage.session.get(key))[key],
     {windowId:before.windowId,tabId:s.tabId,url:before.url,documentId:routerDocumentPins.get(before)??''});
    if(!saved)throw new Error(UNKNOWN_HISTORY);
    await assertSiteAccess(saved.previousUrl);
    await browser.storage.session.remove(key);
    await account.issue('router_history',async()=>{
     await exactRouterSource(s,before,true);
     await assertSiteAccess(saved.previousUrl);
     if((await readBlockedOrigins()).length)throw new Error(UNKNOWN_HISTORY);
    });
    // Never traverse unverified browser history. Reopen only the exact
    // previously observed, allowed address in the same tab.
    await browser.tabs.update(s.tabId,{url:saved.previousUrl});
    return saved;
   });
   await waitFor(s,async()=>{
    const t=await browser.tabs.get(s.tabId);
    return t.active&&t.windowId===s.windowId&&t.status==='complete'&&!t.pendingUrl&&t.url===returning.previousUrl?true:undefined;
   });
   await assertSiteAccess(returning.previousUrl);
   await done('success','Returned to the previously verified page');return;
  }
  if(action.type==='switch_tab'){
   await step(s,async()=>{
    const source=await browser.tabs.get(s.tabId);
    const needsDocument=(url?:string)=>/^https?:/.test(url??'');
    await exactRouterSource(s,source,needsDocument(source.url));
    const relativeTarget=async()=>{
     const tabs=(await browser.tabs.query({windowId:source.windowId})).sort((a,b)=>a.index-b.index);
     const index=tabs.findIndex(tab=>tab.id===s.tabId);
     if(index<0||tabs.length<2)throw new Error('No other tab');
     return tabs[(index+(action.direction==='next'?1:tabs.length-1))%tabs.length];
    };
    const target=await relativeTarget(),targetId=target.id;
    if(targetId===undefined||!target.url)throw new Error('The target tab address could not be verified.');
    let targetDocument:string|undefined;
    const verifyTarget=async(active:boolean)=>{
     const read=async()=>{
      const live=await browser.tabs.get(targetId);
      if(live.windowId!==source.windowId||live.url!==target.url||live.pendingUrl||live.active!==active)
       throw new Error('The target tab changed.');
      await assertTabOriginAllowed(live,true);
     };
     await read();
     if(needsDocument(target.url)){
      const doc=await pageTarget({tabId:targetId,...(targetDocument?{documentIds:[targetDocument]}:{})});
      if(targetDocument&&doc.documentIds[0]!==targetDocument)throw new Error('The target document changed.');
      targetDocument=doc.documentIds[0];
      await read();
     }
    };
    // Bind the originally selected target, then revalidate both the relative
    // placement and the document after writing the durable dispatch marker.
    await verifyTarget(false);
    await account.issue('router_switch',async()=>{
     await exactRouterSource(s,source,needsDocument(source.url));
     if((await relativeTarget()).id!==targetId)throw new Error('The neighboring tab changed.');
    },()=>verifyTarget(false));
    try{await browser.tabs.update(targetId,{active:true})}catch{/* Lost acknowledgments may only be reconciled by observing the bound target. */}
    await verifyTarget(true);
    await write({...s,tabId:targetId,phase:'acting',message:'Verified the tab switch'});
   });
   await done('success','Switched tab');return;
  }
  if(action.type==='type'){
   await step(s,async()=>{
    const target=await pageTarget({tabId:s.tabId});
    await browser.scripting.executeScript({target,files:['/executor.js']});
    const r=await sendPage(s.tabId,target.documentIds[0],{type:'OBSERVE_PAGE'});
    if(!r?.ok||!Array.isArray(r.result?.elements))throw new Error('Observation failed');
    const candidates=r.result.elements.filter((e:{inputType?:string})=>e.inputType==='search');
    if(candidates.length!==1)throw new Error('Exactly one visible search input is required');
    const source=await browser.tabs.get(s.tabId);
    await account.issue('router_type',async()=>{
     await exactRouterSource(s,source);await pageTarget(target);await exactRouterSource(s,source);
    });
    const result=await sendPage(s.tabId,target.documentIds[0],{type:'EXECUTE_ACTION',action:{...action,elementId:candidates[0].id,snapshotId:r.result.snapshotId}});
    if(!result?.ok||!result.result?.ok)throw new Error(result?.error??'Typing not verified');
    await pageTarget(target);await exactRouterSource(s,source);
   });
   await done('success','Search input filled without submitting');return;
  }
  if(action.type==='observe'){
   const count=await step(s,async()=>{const target=await pageTarget({tabId:s.tabId});
    await browser.scripting.executeScript({target,files:['/executor.js']});const r=await sendPage(s.tabId,target.documentIds[0],{type:'OBSERVE_PAGE'});if(!r?.ok||!Array.isArray(r.result?.elements))throw new Error('Observation failed');return r.result.elements.length});
   await done('success','Observed '+count+' interactive elements');return;
  }
  if(action.type==='scroll'||action.type==='press_key'){
   const scroll=await step(s,async()=>{
    const start=await browser.tabs.get(s.tabId);
    if(!start.active)throw new Error('The active tab changed before scrolling');
    const target=await pageTarget({tabId:s.tabId});
    await browser.scripting.executeScript({target,files:['/executor.js']});
    await account.issue('router_scroll',async()=>{
     await exactRouterSource(s,start);await pageTarget(target);await exactRouterSource(s,start);
    });
    const r=await sendPage(s.tabId,target.documentIds[0],{type:'EXECUTE_ACTION',action});
    const end=await browser.tabs.get(s.tabId);
    if(!end.active||end.url!==start.url)throw new Error('The page changed while scrolling');
    await pageTarget(target);await exactRouterSource(s,start);
    if(!r?.ok||!r.result?.ok)throw new Error(r?.error??'Scroll failed');
    return r.result.scroll;
   });
   if(scroll==='interrupted')throw new Error('Scrolling was interrupted.');
   if(scroll!=='edge'&&scroll!=='moved')throw new Error('Scrolling could not be verified.');
   if(scroll==='edge')await step(s,()=>account.settle(false,true));
   await done('success',scroll==='edge'?'Already at the edge of the page':'Page scrolled');return;
  }
  throw new Error('Unsupported action');
 }catch(e){await done('error',e instanceof Error?e.message:'Task failed')}
 }
 async function playVideo(s:Session,url:string,sourceUrl:string,sourceDocument:string,title:string,verifySelected:()=>Promise<unknown>){
  // The caller consumed the one-shot review. Reserve navigation and playback
  // separately in the session ledger, with playback depending on verified
  // arrival at the authorized video. Keep the existing UI session statuses.
  const windowId=s.windowId!;
  const ledger=new SessionAttempts({taskId:s.id,conversationId:s.id,turnId:s.turnId??s.id});
  const objectives=playbackEffects.map((requirement,index)=>({id:'o'+(index+1),requirement,dependsOn:index?['o1']:[]}));
  async function account(operation:'navigate'|'play',phase:'dispatching'|'not_dispatched'|'verified'){
   const current=await read(s.windowId!);
   if(current?.id!==s.id||terminal(current)||
      (phase==='dispatching'?!!current.playbackEffects?.[operation]:current.playbackEffects?.[operation]!=='dispatching'))
    throw new Error('The reviewed playback action was already attempted or stopped.');
   const actionId=operation==='navigate'?1:2;
   ledger.record({taskId:s.id,actionId,objectiveId:'o'+actionId,operation:playbackEffects[actionId-1],phase,objectives,
    ...(phase==='verified'?{objectiveVerified:true as const}:{})});
   playbackAttempts.set(windowId,{id:s.id,ledger});
   await write({...current,playbackEffects:{...current.playbackEffects,[operation]:phase}},{[playbackDispatchKey(windowId)]:ledger.snapshot()});
  }
  try{
   if(!allowedNavigation(url))throw new Error('Navigation denied');
   const id=new URL(url).searchParams.get('v')!;
   await step(s,async()=>{
    const assertSource=async()=>{
     const tab=await browser.tabs.get(s.tabId);
     if(!tab.active||tab.windowId!==s.windowId||tab.pendingUrl||
       tab.url!==sourceUrl&&!sameYouTubeDestination(tab.url,sourceUrl))throw new Error('The source page changed before playback.');
     await pageTarget({tabId:s.tabId,documentIds:[sourceDocument]});
    };
    await assertSource();await assertSiteAccess(url);
    await account('navigate','dispatching');
    try{
     await assertSiteAccess(url);
     await verifySelected();
     await assertSource();
    }catch(error){await account('navigate','not_dispatched');throw error}
    try{await browser.tabs.update(s.tabId,{url})}catch{/* Independently verify the exact landing, never repeat this navigation. */}
   });
   let documentId:string|undefined,lastTime:number|undefined,attempted=false;
   try{
    const result=await waitFor(s,async()=>{
     const tab=await browser.tabs.get(s.tabId);
     if(!tab.active||tab.windowId!==s.windowId)throw new Error('The active tab changed');
     if(tab.pendingUrl)return;
     if(!sameYouTubeDestination(tab.url,url)){
      if(documentId)throw new Error('The video page changed during playback verification.');
      return;
     }
     const bound=await pageTarget({tabId:s.tabId,...(documentId?{documentIds:[documentId]}:{})});
     const [probe]=await browser.scripting.executeScript({target:bound,func:inspectYouTubePlayer,args:[id,false]});
     if(probe?.documentId!==bound.documentIds[0]||!probe.result||probe.result.state==='changed')return;
     await pageTarget(bound);
     const latest=await browser.tabs.get(s.tabId);
     if(!latest.active||latest.windowId!==s.windowId||latest.pendingUrl||!sameYouTubeDestination(latest.url,url))
      throw new Error('The video page changed during playback verification.');
     if(!documentId){
      documentId=bound.documentIds[0];
      await account('navigate','verified');
     }
     const state=probe.result;
     if(state.state==='paused'&&!attempted){
      await account('play','dispatching');
      attempted=true;
      try{await pageTarget(bound)}catch(error){await account('play','not_dispatched');throw error}
      const fresh=await browser.tabs.get(s.tabId);
      if(!fresh.active||fresh.windowId!==s.windowId||fresh.pendingUrl||!sameYouTubeDestination(fresh.url,url)){
       await account('play','not_dispatched');
       throw new Error('The video page changed before playback.');
      }
      const effects=await browser.scripting.executeScript({target:bound,func:inspectYouTubePlayer,args:[id,true]}).catch(()=>[]);
      const [effect]=effects;
      if(effect?.documentId===documentId&&effect.result?.state==='blocked')return 'blocked';
      // Never retry after sending Chrome the media call, even if no result
      // arrived. Subsequent probes are strictly read-only.
      return;
     }
     if(state.state==='running'){
      const advanced=lastTime!==undefined&&state.time>lastTime+0.05;
      lastTime=state.time;
      if(advanced){
       if(attempted)await account('play','verified');
       return state.muted||latest.mutedInfo?.muted?'muted':'playing';
      }
     }else lastTime=undefined;
    });
    if(result==='playing')await finish(s,'success','Selected YouTube video is playing',title?[{action:'reviewed_video_playing',label:title}]:undefined);
    else if(result==='muted')await finish(s,'needs-input','The video is playing muted. Unmute it on YouTube to listen.');
    else await finish(s,'needs-input','The video opened, but Chrome blocked autoplay. Press Play on YouTube.');
   }catch(e){
    if(!(e instanceof Error)||e.message!=='Timed out verifying browser state')throw e;
    if(documentId)await finish(s,'needs-input','Opened the selected video, but playback was not verified. Press Play on YouTube if needed.');
    else await finish(s,'error','Could not verify that the selected video opened. Check the YouTube tab.');
   }
  }catch(e){
   const current=await read(s.windowId!);
   const possible=current?.id===s.id&&possiblePlaybackEffect(current.playbackEffects);
   await finish(s,'error',possible?playbackUncertain:
    e instanceof Error?e.message:'Could not open the selected video');
  }
 }
 async function guidedCapture(target:{tabId:number;documentIds?:string[]},url:string){
  const bound=await pageTarget(target);
  const [r]=await browser.scripting.executeScript({target:bound,func:readGuidedViewport});
  if(!r?.documentId||r.documentId!==bound.documentIds[0])throw new Error('The page changed while reading it');
  const capture=splitCapture(r.result);
  capture.links=await visiblePageLinks(bound,url,capture.links);
  capture.snapshot.links=capture.links.map(link=>link.label);
  return {...capture,documentId:r.documentId};
 }
 // These legacy review lanes share the unified session ledger. Reserving
 // and consuming the review are one storage write, before any browser call.
 const guidedAttempts=new Map<number,{id:string;ledger:SessionAttempts}>();
 const guidedEffectFailure='The action may have affected the page, but I couldn’t verify it. Nothing was replayed. Check the page before trying again.';
 async function guidedAction(s:Session,operation:GuidedEffect,message:string,next:Partial<Session>={}){
  const g=s.guided!,windowId=s.windowId!,actionId=g.steps+1;
  let entry=guidedAttempts.get(windowId);
  if(entry?.id!==s.id){
   entry={id:s.id,ledger:new SessionAttempts({taskId:s.id,conversationId:s.id,turnId:s.turnId??s.id})};
   guidedAttempts.set(windowId,entry);
  }
  const {ledger}=entry,objectiveId='o'+actionId;
  const event={taskId:s.id,actionId,objectiveId,operation,objectives:[{id:objectiveId,requirement:operation,dependsOn:[]}]};
  const record=async(value:Session,phase:JournalEvent['phase'])=>{
   ledger.record({...event,phase,...(phase==='verified'?{objectiveVerified:true as const}:{})});
   return await write(value,{[guidedSessionAttemptsKey(windowId)]:ledger.snapshot()});
  };
  const active=await record({...s,...next,phase:'acting',message,review:undefined,draft:undefined},'dispatching');
  let issued=false,recorded=false;
  return {active,
   issue(){issued=true},
   async complete(value:Session){recorded=true;return await record(value,'verified')},
   async fail(noEffect?:string){
    const value={...active,phase:'error' as const,review:undefined,draft:undefined,guided:undefined,
     message:noEffect??(issued?guidedEffectFailure:'The reviewed page changed. The action was not sent to Chrome.')};
    if(recorded)return await write(value,{[guidedSessionAttemptsKey(windowId)]:ledger.snapshot()});
    return await record(value,issued&&!noEffect?'uncertain':'not_dispatched');
   },
  };
 }
 async function boundGuidedSource(s:Session){
  const g=s.guided!;
  const check=async()=>{
   const tab=await browser.tabs.get(s.tabId);
   if((!tab.active&&!(g.backgroundProfile&&s.review?.type==='profile'))||tab.incognito||tab.windowId!==s.windowId||tab.url!==g.url||tab.pendingUrl||Date.now()>=g.expiresAt)
    throw new Error('The reviewed page changed.');
  };
  await check();
  const document=await pageTarget({tabId:s.tabId,documentIds:[g.documentId]});
  await check();
  if(document.documentIds[0]!==g.documentId)throw new Error('The reviewed document changed.');
  return document;
 }
 async function recheckLink(s:Session,item:NonNullable<Session['guided']>['links'][number],index?:number){
  const g=s.guided!;
  const page=await pageTarget({tabId:s.tabId,documentIds:[g.documentId]});
  const links=await visiblePageLinks(page,g.url);
  const matches=(link:typeof item)=>link.kind===item.kind&&link.label===item.label&&link.url===item.url&&(!!item.kind||link.id===item.id);
  if(index===undefined?!links.some(matches):!links[index]||!matches(links[index]))
   throw new Error('The selected item changed or is no longer visible.');
  const tab=await browser.tabs.get(s.tabId);
  if(!tab.active||tab.windowId!==s.windowId||tab.url!==g.url||tab.pendingUrl||Date.now()>=g.expiresAt)throw new Error('The active page changed before opening the link.');
  await assertSiteAccess(item.url);
  return links;
 }
 async function openBoundLink(s:Session,item:NonNullable<Session['guided']>['links'][number],continueAfter:boolean,tabMode:'current'|'new',index?:number){
  const g=s.guided!;
  const effect=await guidedAction(s,'guided_open_link','Opening the selected link',{
   guided:{...g,followed:continueAfter||g.followed,steps:g.steps+1,visited:[...(g.visited??[g.url]),item.url]}});
  let selected=effect.active;
  try{
   const origin=new URL(item.url).origin;
   if((tabMode==='new'||origin!==new URL(g.url).origin)&&!await browser.permissions.contains({origins:[origin+'/*']}))
    throw new Error('Chrome no longer grants access to the reviewed destination.');
   const source=await browser.tabs.get(s.tabId);
   await boundGuidedSource(s);
   await recheckLink(s,item,index);
   if(tabMode==='new'){
    effect.issue();
    const opened=await browser.tabs.create({windowId:s.windowId,index:source.index+1,active:true,url:item.url});
    if(opened.id===undefined||opened.id===s.tabId||opened.windowId!==s.windowId||opened.incognito!==source.incognito)
     throw new Error('Could not verify the new tab.');
    selected=await write({...selected,tabId:opened.id});
   }else{
    effect.issue();
    // The current tab is already pinned. If Chrome loses the acknowledgment,
    // independently inspect the exact landing; never repeat the navigation.
    try{await browser.tabs.update(s.tabId,{url:item.url})}catch{/* Reconcile using the original tab only. */}
   }
  }catch{return await effect.fail()}
  setTimeout(()=>{void verifyReviewedLink(selected,item.url,item.label,continueAfter,tabMode,effect).catch(console.error)},0);
  return selected;
 }
 async function verifyReviewedLink(s:Session,url:string,label:string,continueAfter:boolean,tabMode:'current'|'new',effect:Awaited<ReturnType<typeof guidedAction>>){
  try{
   const g=s.guided;
   if(continueAfter&&privateMailbox(url))throw new Error('Inbox previews stay on this device.');
   if(!g)throw new Error('Missing previous page');
   const fresh=await waitFor(s,async()=>{
    if(Date.now()>=g.expiresAt)throw new Error('Time limit elapsed');
    const t=await browser.tabs.get(s.tabId);
    if(!t.active||t.windowId!==s.windowId)throw new Error('Active tab changed');
    if(t.status!=='complete'||t.pendingUrl||t.url===g.url)return;
    if(t.url!==url)throw new Error('The site redirected');
    const landing=await pageTarget({tabId:s.tabId});
    if(landing.documentIds[0]===g.documentId)return;
    const fresh=continueAfter?await guidedCapture(landing,url):true as const;
    const after=await browser.tabs.get(s.tabId);
    if(!after.active||after.windowId!==s.windowId||after.url!==url||after.pendingUrl||after.status!=='complete')
     throw new Error('Page changed while reading it');
    if(fresh!==true&&fresh.documentId!==landing.documentIds[0])throw new Error('The destination document changed.');
    return fresh;
   });
   if(fresh===true){
    await step(s,async()=>effect.complete({...s,phase:'success',message:'Opened '+label+(tabMode==='new'?' in a new tab':''),guided:undefined,
     verified:[...(s.verified??[]),{action:'reviewed_link_opened' as const,label}].slice(-4),verifiedSteps:(s.verifiedSteps??0)+1}));
    return;
   }
   await step(s,async()=>effect.complete({...s,phase:'thinking',message:'Link opened. Checking the next page.',verified:[...(s.verified??[]),{action:'reviewed_link_opened' as const,label}].slice(-4),verifiedSteps:(s.verifiedSteps??0)+1,
    guided:{...g,documentId:fresh.documentId,url,fields:fresh.fields,links:fresh.links,disclosures:fresh.disclosures,
     canScrollUp:fresh.snapshot.canScrollUp,canScrollDown:fresh.snapshot.canScrollDown}}));
  }catch{
   await serial(async()=>{
    const current=await read(s.windowId!);
    if(current?.id===s.id&&!terminal(current))await effect.fail();
   });
  }
 }
 void serial(async()=>{
  const all=await browser.storage.session.get(null);
  for(const [key,value] of Object.entries(all)){
   if(!key.startsWith('assistant.session.'))continue;
   const parsed=Session.safeParse(value);
   if(parsed.success&&!terminal(parsed.data)){
    const s=parsed.data;
    // Review data can survive idle worker restarts; approval re-checks the live document and expiry.
    if(s.phase==='waiting-confirmation')continue;
    const routerKey=s.windowId===undefined?undefined:routerSessionAttemptsKey(s.windowId);
    const playbackKey=s.windowId===undefined?undefined:playbackDispatchKey(s.windowId);
    const interruptedPlayback=playbackKey?interruptedGuidedAttempts(all[playbackKey],s.id,'playback'):undefined;
    if(playbackKey&&interruptedPlayback){
     await write({...s,phase:'error',videoApproval:undefined,message:playbackUncertain,playbackEffects:settlePlaybackEffects(s.playbackEffects)},
      {[playbackKey]:interruptedPlayback});
     continue;
    }
    const interruptedRouter=routerKey?interruptedGuidedAttempts(all[routerKey],s.id,'router'):undefined;
    if(routerKey&&interruptedRouter){
     await write({...s,phase:'error',videoApproval:undefined,message:routerUncertain},{[routerKey]:interruptedRouter});
     continue;
    }
    const dispatchKey=s.windowId===undefined?undefined:guidedSessionAttemptsKey(s.windowId);
    const interrupted=dispatchKey?interruptedGuidedAttempts(all[dispatchKey],s.id):undefined;
    if(dispatchKey&&interrupted){
     await write({...s,phase:'error',guided:undefined,draft:undefined,review:undefined,message:guidedEffectFailure},{[dispatchKey]:interrupted});
     continue;
    }
    await write({...s,phase:'error',playbackEffects:settlePlaybackEffects(s.playbackEffects),
     message:possiblePlaybackEffect(s.playbackEffects)?'The reviewed video action may have run before the browser worker restarted. Check YouTube; nothing was replayed.':
      'The browser worker restarted. Run the next step again.',videoApproval:undefined,guided:undefined,draft:undefined,review:undefined});
   }
  }
 }).catch(()=>{});
 const resources=new SessionResources(browser.storage.session);
 browser.tabs.onRemoved.addListener(tabId=>{
  void resources.invalidate(p=>p.tabId===tabId,'closed').catch(()=>{});
  void browser.storage.session.remove(companionKey(tabId)).catch(()=>{});
 });
 browser.tabs.onUpdated.addListener((tabId,change)=>{
  if(change.status==='complete')void restoreCompanion(tabId).catch(()=>{});
  if(change.url!==undefined||change.status==='loading')void resources.invalidate(p=>p.tabId===tabId,'navigated').catch(()=>{});
 });
 async function removeCompanions(predicate:(tab:{url?:string})=>Promise<boolean>){
  const tabs=await browser.tabs.query({});
  for(const tab of tabs)if(tab.id!==undefined&&await readCompanion(tab.id)&&await predicate(tab))
   await browser.tabs.sendMessage(tab.id,{type:'PAGE_COMPANION_REMOVE'}).catch(()=>{});
 }
 browser.permissions.onRemoved.addListener(removed=>{
  if(!removed.origins?.length)return;
  void resources.invalidate(()=>true,'invalidated').catch(()=>{});
  void removeCompanions(async tab=>!!tab.url&&/^https?:\/\//.test(tab.url)&&
   !await browser.permissions.contains({origins:[new URL(tab.url).origin+'/*']})).catch(()=>{});
 });
 browser.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local'||!(BLOCKED_ORIGINS_KEY in changes))return;
  const blocked:unknown=changes[BLOCKED_ORIGINS_KEY]?.newValue;
  void resources.invalidate(p=>!Array.isArray(blocked)||blocked.includes(p.origin),'invalidated').catch(()=>{});
  void removeCompanions(async tab=>!Array.isArray(blocked)||!!tab.url&&blocked.includes(new URL(tab.url).origin)).catch(()=>{});
 });
 browser.windows.onRemoved.addListener(windowId=>{guidedAttempts.delete(windowId);routerAttempts.delete(windowId);playbackAttempts.delete(windowId);void serial(async()=>{await browser.storage.session.remove([companionDraftKey(windowId),taskKey(windowId),chatKey(windowId),sessionAttemptsKey(windowId),guidedSessionAttemptsKey(windowId),routerSessionAttemptsKey(windowId),sessionRelationshipsKey(windowId),navigationProvenanceKey(windowId),sessionReadResumeKey(windowId),routerReturnKey(windowId),researchDispatchKey(windowId),applicationDispatchKey(windowId),playbackDispatchKey(windowId),siteLookupDispatchKey(windowId)]);await resources.clear(windowId)}).catch(()=>{})});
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
    if(!await profileAccess)throw Error('Could not protect the draft.');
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
  if(!raw||typeof raw!=='object')return false;
  const {windowId:requestedWindow,taskTurnId:requestedTurn,...payload}=raw as Record<string,unknown>;
  const p=Request.safeParse(payload);if(!p.success)return false;
  if(requestedWindow!==undefined&&(!Number.isInteger(requestedWindow)||Number(requestedWindow)<0))return false;
  if(requestedTurn!==undefined&&(typeof requestedTurn!=='string'||!/^[-0-9a-f]{36}$/i.test(requestedTurn)))return false;
  void serial(async()=>{
   const req=p.data;
   const windowId=typeof requestedWindow==='number'?requestedWindow:sender.tab?.windowId??(await browser.windows.getLastFocused()).id;
   if(windowId===undefined||(sender.tab&&sender.tab.windowId!==windowId))throw new Error('The Chrome window is unavailable');
   const turnId=typeof requestedTurn==='string'?requestedTurn:undefined;
   if(req.type==='CHAT_GET'||req.type==='CHAT_BEGIN'||req.type==='CHAT_NOTE'||req.type==='CHAT_RESET'){
    if(!await profileAccess)throw new Error('Chrome could not protect chat storage.');
    const window=await browser.windows.get(windowId);
    if(window.incognito){
     if(req.type==='CHAT_GET')return {chat:freshChat()};
     throw new Error('Temporary chat context is unavailable in incognito.');
    }
    if(req.type==='CHAT_RESET'){
    guidedAttempts.delete(windowId);routerAttempts.delete(windowId);playbackAttempts.delete(windowId);
     const before=await readChat(windowId);
     await new DraftContinuations(browser.storage.session).clear(windowId+':'+before.id);
     await browser.storage.session.remove([chatKey(windowId),taskKey(windowId),reversibleKey(windowId),reversibleHistoryKey(windowId),sessionAttemptsKey(windowId),guidedSessionAttemptsKey(windowId),routerSessionAttemptsKey(windowId),sessionRelationshipsKey(windowId),navigationProvenanceKey(windowId),sessionReadResumeKey(windowId),routerReturnKey(windowId),researchDispatchKey(windowId),applicationDispatchKey(windowId),playbackDispatchKey(windowId),siteLookupDispatchKey(windowId)]);
     await resources.clear(windowId);
     return {chat:freshChat()};
    }
    const chat=await readChat(windowId);
    if(req.type==='CHAT_GET')return {chat};
    if(req.type==='CHAT_BEGIN'){
     const started=beginChatTurn(chat,req.input);
     await browser.storage.session.set({[chatKey(windowId)]:started.chat});
     return {chat:started.chat,past:started.past,turn:started.turn};
    }
    const next=addChatNote(chat,req.turnId,req.note,req.resumes);
    if(next!==chat)await browser.storage.session.set({[chatKey(windowId)]:next});
    return {chat:next};
   }
   if(req.type==='GET_STATE')return read(windowId);
   if(req.type==='GET_PROFILE'||req.type==='SAVE_PROFILE'||req.type==='DELETE_PROFILE'||req.type==='DRAFT_PROFILE'){
    if(!await profileAccess)throw new Error('Chrome could not protect local profile storage.');
    const background=req.type==='DRAFT_PROFILE'&&req.backgroundProfile===true;
    if(background&&req.type==='DRAFT_PROFILE'&&!req.expectedTab?.documentId)
     throw new Error('Background form review requires a verified task document.');
    const tabId=background&&req.type==='DRAFT_PROFILE'?req.expectedTab!.id:await activeTab(windowId,false);
    const tab=await browser.tabs.get(tabId);
    if(tab.windowId!==windowId||tab.incognito)throw new Error('Saved details are unavailable in incognito.');
    if(req.type==='SAVE_PROFILE'){await browser.storage.local.set({[ProfileValuesKey]:req.profile});return {profile:req.profile}}
    if(req.type==='DELETE_PROFILE'){
     await browser.storage.local.remove(ProfileValuesKey);
     const pending=await read(windowId);if(pending?.review?.type==='profile')await write(cancel(pending));
     return {profile:emptyProfile};
    }
    const profile=Profile.safeParse((await browser.storage.local.get(ProfileValuesKey))[ProfileValuesKey]);
    if(req.type==='GET_PROFILE')return {profile:profile.success?profile.data:emptyProfile};
    const old=await read(windowId);if(old&&!terminal(old))throw new Error('Stop the current task first.');
    if(!profile.success||!Object.values(profile.data).some(Boolean))throw new Error('Add your contact details under Saved details first.');
    if(!tab.url?.startsWith('https:')||(req.expectedTab&&(tabId!==req.expectedTab.id||tab.url!==req.expectedTab.url)))throw new Error('The approved page is not active.');
    const expectedDocument=req.expectedTab?.documentId;
    const formTarget=async()=>{
     if(!expectedDocument)return pageTarget({tabId});
     try{
      const bound=await pageTarget({tabId,documentIds:[expectedDocument]});
      if(bound.documentIds[0]===expectedDocument)return bound;
     }catch{/* An unavailable old document cannot authorize reading another form. */}
     throw Error('The approved form document changed. No draft was created.');
    };
    const target=await formTarget();
    const [r]=await browser.scripting.executeScript({target,func:inspectProfileForm});
    if(expectedDocument)await formTarget();
    const after=await browser.tabs.get(tabId);
    if(r?.documentId!==target.documentIds[0]||expectedDocument&&r.documentId!==expectedDocument||
     after.windowId!==windowId||(!background&&!after.active)||after.pendingUrl||after.url!==tab.url||r.result?.kind!=='profile-fields')
     throw new Error('The page changed while reading the form.');
    const fields=ProfileTarget.array().max(30).parse(r.result.fields);
    const items=matchSavedDetails(profile.data,fields);
    if(!items.length)throw new Error('No unambiguous empty contact fields were found in a supported form. The page is open for manual entry.');
    return {session:await write({id:crypto.randomUUID(),windowId,turnId,tabId,command:'Saved details draft',phase:'waiting-confirmation',
     message:'Review the saved details before filling. Nothing has been entered.',
     guided:{...(background?{backgroundProfile:true as const}:{}),documentId:r.documentId,url:tab.url,expiresAt:Date.now()+90_000,steps:0,mode:'local',fields:[],links:[],canScrollDown:false,canScrollUp:false},
     draft:items.map(({label,value})=>({label,value})),review:{type:'profile',items}})};
   }
   if(req.type==='STOP'){
    const s=await read(windowId);if(!s)return null;
    const routerAccounting=routerAttempts.get(windowId);
    if(!terminal(s)&&routerAccounting?.id===s.id&&routerAccounting.ledger.snapshot().attempts.some(row=>row.phase==='dispatching'))
     return write({...cancel(s),message:'Stopped by user. '+routerUncertain},{[routerSessionAttemptsKey(windowId)]:routerAccounting.ledger.interrupt()});
    const accounting=guidedAttempts.get(windowId);
    if(!terminal(s)&&accounting?.id===s.id&&accounting.ledger.snapshot().attempts.some(row=>row.phase==='dispatching'))
     return write({...cancel(s),message:'Stopped by user. '+guidedEffectFailure},{[guidedSessionAttemptsKey(windowId)]:accounting.ledger.interrupt()});
    return write(cancel(s),finishPlaybackLedger(s));
   }
   if(req.type==='COMPANION_DRAFT_TAKE'){
    if(!await profileAccess)throw Error('Could not protect the draft.');
    const key=companionDraftKey(windowId);
    const draft=(await browser.storage.session.get(key))[key] as CompanionDraft|undefined;
    if(!draft)return {draft:null};
    await browser.storage.session.remove(key);
    if(Date.now()>draft.expiresAt)return {draft:null};
    const [tab]=await browser.tabs.query({active:true,windowId});
    if(tab?.id!==draft.tabId||tab.url!==draft.url||tab.incognito)return {draft:null};
    await pageTarget({tabId:draft.tabId,documentIds:[draft.documentId]});
    return {draft:draft.text};
   }
   if(req.type==='SHOW_OVERLAY'){
    const tab=await activeTab(windowId),origin=new URL(requireWebTab(await browser.tabs.get(tab)).url).origin;
    const existing=await readCompanion(tab);
    const prefs=existing?.origin===origin?{...existing,launcherHidden:false}:{origin,visible:false};
    await browser.storage.session.set({[companionKey(tab)]:prefs});
    await inject(tab);
    await browser.tabs.sendMessage(tab,{type:'PAGE_COMPANION_SHOW_LAUNCHER'}).catch(()=>{});
    const s=await read(windowId);if(s?.tabId===tab)await browser.tabs.sendMessage(tab,{type:'STATE',phase:s.phase}).catch(()=>{});return s}
   if(req.type==='START'&&parseFormIntent(req.command)){
    const old=await read(windowId);
    if(old&&!terminal(old))throw new Error('Stop the current task first');
    const tabId=await activeTab(windowId),tab=await browser.tabs.get(tabId);
    if(!tab.url?.startsWith('https:'))throw new Error('Form review is limited to HTTPS pages');
    const [r]=await browser.scripting.executeScript({target:await pageTarget({tabId}),func:readGuidedViewport});
    const after=await browser.tabs.get(tabId);
    if(!r?.documentId||!after.active||after.url!==tab.url)throw new Error('The page changed while reading it');
    const {snapshot,fields,links}=splitCapture(r.result);
    const items=parseFormIntent(req.command)!.map(({label,value})=>{
     const matches=fields.filter(f=>f.label.toLowerCase()===label.toLowerCase());
     if(matches.length!==1)throw new Error('Could not find exactly one eligible, empty field named '+label);
     return {...matches[0],value};
    });
    return write({id:crypto.randomUUID(),windowId,turnId,tabId,command:'Form draft',phase:'waiting-confirmation',message:'Draft ready. Nothing was entered or submitted.',
     guided:{documentId:r.documentId,url:tab.url,expiresAt:Date.now()+90_000,steps:0,mode:'local',fields,links,
      canScrollDown:snapshot.canScrollDown,canScrollUp:snapshot.canScrollUp},
     draft:items.map(({label,value})=>({label,value})),review:{type:'fill',items}});
   }
   if(req.type==='START_GUIDED'||req.type==='START_CLOUD'){
    const old=await read(windowId);
    if(old&&!terminal(old))throw new Error('Stop the current task first');
    const tabId=await activeTab(windowId);
    const tab=await browser.tabs.get(tabId);
    if(req.expectedTab&&(req.expectedTab.id!==tabId||req.expectedTab.url!==tab.url||!tab.active)){
     throw new Error('The active page changed. Start the task again.');
    }
    if(!tab.url?.startsWith('https:'))throw new Error('The reader is limited to HTTPS pages');
    if(privateMailbox(tab.url))throw new Error('Inbox previews are available locally in the side panel only.');
    if(req.mode==='cloud'&&tab.incognito)throw new Error('Online assistance is disabled in incognito tabs.');
    const bound=req.resumePage;
    if(bound&&(bound.tabId!==tabId||bound.url!==tab.url))throw new Error('Return to the original tab to continue this request.');
    const captured=await guidedCapture({tabId,...(bound?{documentIds:[bound.documentId]}:{})},tab.url);
    const after=await browser.tabs.get(tabId);
    if(!captured?.documentId||(bound&&captured.documentId!==bound.documentId)||!after.active||after.url!==tab.url)throw new Error('The page changed while reading it; start again');
    const {snapshot,fields,links,disclosures}=captured;
    if(req.catalogKey&&req.catalogKey!==await pageCatalogKey(captured.documentId,links))
     throw new Error('The visible items changed while planning. Run the command again.');
    const {canScrollDown,canScrollUp}=snapshot;
    const previous=await read(windowId);
    const verifiedSteps=bound?.completedSteps??(turnId&&previous?.turnId===turnId&&previous?.tabId===tabId&&previous?.phase==='success'?previous.verifiedSteps:0)??0;
    const session=await write({id:crypto.randomUUID(),windowId,turnId,tabId,command:'Guided task',phase:'thinking',message:bound?'Continuing from the verified page':'Reading this page',verifiedSteps,
     guided:{documentId:captured.documentId,url:tab.url,goal:req.goal,expiresAt:Date.now()+GUIDED_TIMEOUT_MS,steps:0,visited:[tab.url],fields,links,disclosures,mode:req.mode,canScrollDown,canScrollUp}});
    return {session,snapshot};
   }
   if(req.type==='RESUME_GUIDED'){
    const s=await read(windowId);
    if(!s||s.id!==req.sessionId||!s.guided||s.phase!=='thinking')throw new Error('The reviewed task cannot continue');
    const g=s.guided,t=await browser.tabs.get(s.tabId);
    if(t.windowId!==s.windowId||!t.active||t.url!==g.url||Date.now()>=g.expiresAt)throw new Error('The active page or time limit changed');
    const {snapshot,fields,links,disclosures}=await guidedCapture({tabId:s.tabId,documentIds:[g.documentId]},g.url);
    const after=await browser.tabs.get(s.tabId);
    if(!after.active||after.url!==g.url)throw new Error('The active page changed');
    return {session:await write({...s,guided:{...g,fields,links,disclosures,canScrollUp:snapshot.canScrollUp,canScrollDown:snapshot.canScrollDown}}),snapshot};
   }
   if(req.type==='APPROVE_GUIDED'){
    const s=await read(windowId);
    if(!s||s.id!==req.sessionId||s.phase!=='waiting-confirmation'||!s.guided||!s.review)throw new Error('No matching action to approve');
    const {review,guided:g}=s;
    const clear={guided:undefined,review:undefined,draft:undefined};
    const failure=(message:string)=>write({...s,...clear,phase:'error',message});
    try{
     const t=await browser.tabs.get(s.tabId);
     if(t.windowId!==s.windowId||t.incognito||(!t.active&&!(g.backgroundProfile&&review.type==='profile'))||t.url!==g.url||t.pendingUrl||Date.now()>=g.expiresAt)return failure('The page or review expired. Start again.');
     const target={tabId:s.tabId,documentIds:[g.documentId]};
     if(req.values&&review.type!=='fill'&&review.type!=='profile')return failure('This review cannot accept field values.');
     if(review.type==='expand'){
      if(g.mode!=='local')return failure('Only local mode can expand a disclosure');
      const effect=await guidedAction(s,'guided_expand','Expanding the reviewed disclosure');
      try{
       const document=await boundGuidedSource(s);
       effect.issue();
       const [r]=await browser.scripting.executeScript({target:document,func:readGuidedViewport,args:[{type:'expand',...review.target}]});
       await boundGuidedSource(s);
       if(r?.documentId!==g.documentId||r.result?.kind!=='expanded'||!r.result.opened)return await effect.fail();
       return await effect.complete({...effect.active,phase:'thinking',message:'Disclosure opened. Checking what changed.',
        verifiedSteps:(s.verifiedSteps??0)+1,guided:{...g,steps:g.steps+1}});
      }catch{return await effect.fail()}
     }
     if(review.type==='fill'||review.type==='profile'){
      if(g.mode!=='local')return failure('Cloud mode cannot enter form data');
      if(req.values&&req.values.length!==review.items.length)return failure('The edited draft no longer matches the reviewed fields.');
      const values=req.values??review.items.map(item=>item.value);
      const expected=values.filter(v=>v!==null).length;
      if(!expected)return failure('No fields selected. Nothing was entered.');
      const effect=await guidedAction(s,review.type==='profile'?'guided_profile_fill':'guided_fill','Entering only the reviewed fields');
      try{
       const document=await boundGuidedSource(s);
       effect.issue();
       const count=await (async()=>{
        if(review.type==='profile'){
         const items=review.items.flatMap((item,i)=>values[i]===null?[]:[{...item,value:values[i]!}]);
         const [r]=await browser.scripting.executeScript({target:document,func:inspectProfileForm,args:[items,'write',g.url]});
         if(r?.documentId!==g.documentId||r.result?.kind!=='profile-filled'||r.result.count!==expected)return 0;
         // The page may undo an earlier input in a later input handler, or swap
         // the reviewed form without changing its route. Observe all exact
         // reviewed nodes after the mutation, rather than trusting its count.
         const confirmed=await boundGuidedSource(s);
         const [check]=await browser.scripting.executeScript({target:confirmed,func:inspectProfileForm,args:[items,'verify',g.url]});
         return check?.documentId===g.documentId&&check.result?.kind==='profile-verified'?check.result.count:0;
        }
        const items=review.items.flatMap((item,i)=>values[i]===null?[]:[{...item,value:values[i]!}]);
        const [r]=await browser.scripting.executeScript({target:document,func:readGuidedViewport,args:[{type:'fill',items,expectedHref:g.url}]});
        if(r?.documentId!==g.documentId||r.result?.kind!=='filled'||r.result.count!==expected)return 0;
        const confirmed=await boundGuidedSource(s);
        const [check]=await browser.scripting.executeScript({target:confirmed,func:readGuidedViewport,args:[{type:'verify_fill',items,expectedHref:g.url}]});
        return check?.documentId===g.documentId&&check.result?.kind==='fill-verified'?check.result.count:0;
       })();
       await boundGuidedSource(s);
       if(count!==expected)return await effect.fail();
       return await effect.complete({...effect.active,...clear,phase:'success',
        message:'Filled '+count+' reviewed fields. You control file uploads and submission on the website.'});
      }catch{return await effect.fail()}
     }
     const destination=new URL(review.target.url);
     if((review.tab==='new'||destination.origin!==new URL(g.url).origin)&&!await browser.permissions.contains({origins:[destination.origin+'/*']}))
      return failure('Chrome did not grant access to the reviewed destination.');
     const item=review.target;
     await recheckLink(s,item);
     if(review.play){
      if(item.kind!=='youtube_video'||!allowedNavigation(item.url))return failure('Playback is not supported for this item.');
      if(review.tab==='new')return failure('This reviewed playback cannot open in another tab. No video was opened.');
      const next=await write({...s,...clear,phase:'acting',message:'Opening the reviewed video'});
      setTimeout(()=>{void playVideo(next,item.url,g.url,g.documentId,item.label,()=>recheckLink(s,item)).catch(console.error)},0);
      return next;
     }
     return await openBoundLink(s,item,review.continueAfter===true,review.tab??'current');
    }catch{return failure('The reviewed action could not be verified. Check the page before retrying.')}
   }
   if(req.type==='STEP_GUIDED'||req.type==='FAIL_GUIDED'){
    const s=await read(windowId);
    if(!s||s.id!==req.sessionId||terminal(s)||!s.guided||(req.type==='STEP_GUIDED'&&s.phase!=='thinking'))throw new Error('The guided task is no longer active');
    const stop=(message:string)=>write({...s,phase:'error',message,guided:undefined,draft:undefined,review:undefined});
    if(req.type==='FAIL_GUIDED')return stop('The guided task ended without a result');
    const g=s.guided;
    const tab=await browser.tabs.get(s.tabId);
    if(Date.now()>=g.expiresAt||g.steps>=MAX_GUIDED_STEPS||!tab.active||tab.url!==g.url){
     await stop('The page, active tab, or time limit changed. Start again.');throw new Error('The page changed or the guided task expired');
    }
    const target={tabId:s.tabId,documentIds:[g.documentId]};
    const decision=req.decision;
    if(decision.type==='scroll'){
     if(!(decision.direction==='down'?g.canScrollDown:g.canScrollUp))throw new Error('There is no more page in that direction');
     const effect=await guidedAction(s,'guided_scroll','Scrolling to check the next part of the page');
     try{
      const document=await boundGuidedSource(s);
      effect.issue();
      const [changed]=await browser.scripting.executeScript({target:document,func:movePage,args:[decision.direction]});
      if(changed?.documentId===g.documentId&&changed.result==='edge')return await effect.fail('There is no more page in that direction. Nothing scrolled.');
      if(changed?.documentId!==g.documentId||changed.result!=='moved')return await effect.fail();
      await boundGuidedSource(s);
      const {snapshot,fields,links,disclosures}=await guidedCapture(target,g.url);
      const {canScrollUp,canScrollDown}=snapshot;
      const session=await effect.complete({...effect.active,phase:'thinking',message:'Checking the latest view',
       verifiedSteps:(s.verifiedSteps??0)+1,guided:{...g,steps:g.steps+1,fields,links,disclosures,canScrollUp,canScrollDown}});
      return {session,snapshot};
     }catch{return await effect.fail()}
    }
    // Verify the original document still exists before showing a model result.
    await browser.scripting.executeScript({target:await pageTarget(target),func:()=>true});
    if(decision.type==='draft'){
     if(g.mode!=='local')throw new Error('Only local mode can propose form fields');
     const draft=labelDraft(g.fields.map(f=>f.label),decision.entries);
     const items=decision.entries.map((entry,i)=>({...g.fields[entry.field],value:draft[i].value}));
     return write({...s,phase:'waiting-confirmation',message:'Draft ready. Nothing was entered or submitted.',draft,
      guided:{...g,expiresAt:Date.now()+90_000},review:{type:'fill',items}});
    }
    if(decision.type==='expand'){
     const disclosure=g.disclosures?.[decision.disclosure];
     if(g.mode!=='local'||!disclosure||g.steps>=MAX_GUIDED_STEPS-1)throw new Error('No supported disclosure can be opened at this step');
     return write({...s,phase:'waiting-confirmation',message:'Review the disclosure before expanding it.',review:{type:'expand',target:disclosure}});
    }
    if(decision.type==='open_link'||decision.type==='follow_link'||decision.type==='play_link'){
     const link=g.links[decision.link];
     if(!link)throw new Error('The model did not select a visible link');
     if(decision.type==='play_link'&&link.kind!=='youtube_video')throw new Error('Playback is not supported for this item.');
     await assertSiteAccess(link.url);
     if(g.visited?.includes(link.url))throw new Error('That page was already visited in this task');
     if(g.followed)throw new Error('The requested destination is already open. Start a new command to open another link.');
     const continueAfter=decision.type==='follow_link';
     if(continueAfter&&privateMailbox(link.url))throw new Error('For privacy, open Gmail and request a local inbox preview separately.');
     if(continueAfter&&(g.steps>=MAX_GUIDED_STEPS-1||!explicitNextGoal(g.goal??'',decision.after)))
      throw new Error('No further link was authorized in this request.');
     const tabMode=requestedTab(g.goal??'',decision.type==='play_link'?undefined:decision.tab);
     if(decision.type==='play_link'&&tabMode==='new')return stop('This reviewed playback cannot open in another tab. No video was opened.');
     if(decision.type==='open_link'&&clearNavigationReference(g.goal??'',decision.reference,decision.link,g.links)){
      const origin=new URL(link.url).origin;
      if((tabMode==='current'&&origin===new URL(g.url).origin)||await browser.permissions.contains({origins:[origin+'/*']})){
       const current=await recheckLink(s,link,decision.link);
       if(clearNavigationReference(g.goal??'',decision.reference,decision.link,current))
        return await openBoundLink(s,link,false,tabMode,decision.link);
      }
     }
     return write({...s,phase:'waiting-confirmation',message:'Review the destination before opening it.',
      guided:g,review:{type:'link',target:link,tab:tabMode,...(decision.type==='play_link'?{play:true as const}:{}),...(continueAfter?{continueAfter:true as const}:{})}});
    }
    return write({...s,phase:decision.type==='ask'?'needs-input':'answered',message:decision.type==='ask'?decision.question:decision.answer,followupPage:decision.type==='ask'?{tabId:s.tabId,url:g.url,documentId:g.documentId,completedSteps:Math.min(s.verifiedSteps??0,5)}:undefined,guided:undefined});
   }
   if(req.type==='PLAY_VIDEO'){
    const s=await read(windowId);
    const approval=s?.videoApproval;
    if(s?.id!==req.sessionId||s.phase!=='waiting-confirmation'||!approval)throw new Error('There is no matching pending choice');
    const tab=await browser.tabs.get(s.tabId);
    if(approval.expiresAt<=Date.now()||tab.windowId!==s.windowId||!sameYouTubeDestination(tab.url,approval.sourceUrl)||!tab.active){
     return write({...s,videoApproval:undefined,phase:'error',message:'The search changed or the choice expired. Start a new task.'});
    }
    const choice=approval.choices.find(c=>c.id===req.videoId);
    if(!choice)throw new Error('That video was not offered for this task');
    const verifySelected=async()=>{
     if(!approval.documentId||approval.expiresAt<=Date.now())throw new Error('The reviewed video choice expired.');
     const target=await pageTarget({tabId:s.tabId,documentIds:[approval.documentId]});
     const query=new URL(approval.sourceUrl).searchParams.get('search_query');
     if(!query)throw new Error('No approved search');
     const [current]=await browser.scripting.executeScript({target,func:readYouTubeChoices,args:[query]});
     const latest=await browser.tabs.get(s.tabId);
     if(current?.documentId!==approval.documentId||!current.result?.some(row=>row.id===choice.id&&row.title===choice.title)||
        latest.windowId!==s.windowId||!latest.active||!sameYouTubeDestination(latest.url,approval.sourceUrl))
      throw new Error('The reviewed video choice changed. No video was opened.');
    };
    try{await verifySelected()}catch{
     return write({...s,videoApproval:undefined,phase:'error',message:'The reviewed video choice changed. No video was opened.'});
    }
    const next=await write({...s,videoApproval:undefined,phase:'acting',message:'Opening the selected video'});
    const url='https://www.youtube.com/watch?v='+req.videoId;
    setTimeout(()=>{void playVideo(next,url,approval.sourceUrl,approval.documentId!,choice.title,verifySelected).catch(console.error)},0);
    return next;
   }
   const old=await read(windowId);if(old&&!terminal(old))throw new Error('Stop the current task first');
   const operation=tabOperation(req.command);
   const route=routeIntent(req.command);
   const needsPage=!operation&&route?.type!=='open_youtube_tab'&&
    !(route?.type==='navigate'&&allowedNavigation(route.url))&&!parseSiteIntent(req.command);
   const tabId=await activeTab(windowId,needsPage);
   const tab=await browser.tabs.get(tabId);
   if(req.expectedTab){
    if(req.expectedTab.id!==tabId||req.expectedTab.url!==tab.url||!tab.active)throw new Error('The active page changed. Run the command again.');
   }
   const s=await write({id:crypto.randomUUID(),windowId,turnId,tabId,command:req.command,phase:'thinking',message:'Routing local command'});
   setTimeout(()=>{void execute(s,tab).catch(console.error)},0);return s;
  }).then(result=>respond(result&&('session' in result||'profile' in result||'chat' in result)?{ok:true,...result}:{ok:true,session:result}),e=>respond({ok:false,error:e instanceof Error?e.message:'Request failed'}));return true;
 });
});
