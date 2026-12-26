import {z} from 'zod';
import {inspectProfileForm,matchSavedDetails,Profile,ProfileTarget,ProfileValuesKey} from './profile';
import {conversationTools,type ToolCall,type ToolResult,type Observation} from '@browser-assistant/shared';
import {allowedConversationTab,captureContext,describeSnapshot,performDocument,readSnapshot,pointTarget,nativePointer,sameVisiblePage,type PageSnapshot} from './conversation-perception';
import {readRenderedPage} from './conversation-research';
import {pageTarget,assertSiteAccess} from './page-access';
import {assertTabOriginAllowed} from './blocked-origins';
import {nextZoom} from './tab-operations';
import {readConversationSection,pauseConversationVideo,inspectVisibleMedia} from './conversation-public';
import {inspectYouTubePlayer} from './youtube';
import {maskCloudText} from './cloud-client';
import {ConversationCollections,boundScript} from './conversation-collections';
import {inspectCatalogPage,nextCatalogPage,verifiesAdjacentCatalog} from './agent/catalog-pagination';
import {ConversationComposer,aiComposerSite} from './conversation-composer';
import {publicSearchDestination} from './agent/public-search';
import {verifiedDestination,waitForTabUpdate,matchesDestination,safeNavigationUrl} from './conversation-navigation';
import {automaticallyNavigate,automaticallyClick,automaticallyMedia,automaticallyTab,requestsSameTab,automaticallySearchInput,namedSearchProvider,matchesExplicitSearchQuery} from './conversation-authorization';

type TabReceipt={turn:number;tab:number;url:string;documentId:string;property:'mute'|'zoom';before:boolean|number;after:boolean|number};

export type Review={id:string;title:string;detail:string;site:string};
type Approval=(review:Review,signal:AbortSignal)=>Promise<boolean>;
const message=(error:unknown)=>error instanceof Error?error.message.slice(0,300):'Browser operation could not complete.';
const reply=(id:string,status:ToolResult['status'],text:string):ToolResult=>({id,status,observation:{text}});
export class ConversationExecutor{
 private tabId:number|undefined;
 private snapshot:PageSnapshot|undefined;
 private uncertain=false;
 private uncertainWrite=false;
 private pendingNavigation:{tab:number;url:string;from?:string;operationId:string}|undefined;
 private navigated=false;
 private openedTaskTab=false;
 private replyDraft:{tab:number;documentId:string;url:string;element:PageSnapshot['elements'][number];text:string}|undefined;
 private searchInput:{documentId:string;ref:string;value:string}|undefined;
 private reconciled:string|undefined;
 private mediaTarget:{tab:number;id:string;channelName?:string;channelUrl?:string}|undefined;
 private receipts:TabReceipt[]=[];
 private turn=0;
 private goal='';
 private collections=new ConversationCollections();
 private composer=new ConversationComposer();
 private previous:{tab:number;from:string;to:string}[]=[];
 private denied=false;
 private seen=new Set<string>();
 private visual:{snapshot:PageSnapshot;full:boolean}|undefined;
 private researchSources=new Map<string,{snapshot:PageSnapshot;urls:Set<string>}>();
 private dispatchedOperations=new Set<string>();
 constructor(private readonly windowId:number,private readonly approve:Approval){}
 async startTurn(useActive=false,goal=''){
  this.turn++;this.goal=goal;this.visual=undefined;this.replyDraft=undefined;
  this.snapshot=undefined;this.uncertain=false;this.uncertainWrite=false;this.pendingNavigation=undefined;this.reconciled=undefined;this.navigated=false;this.openedTaskTab=false;this.searchInput=undefined;this.denied=false;this.seen.clear();this.dispatchedOperations.clear();
  if(useActive||this.tabId===undefined){
   const [tab]=await browser.tabs.query({windowId:this.windowId,active:true});
   this.tabId=tab?.id;
  }
 }
 resetTarget(){this.tabId=undefined;this.snapshot=undefined}
 resetConversation(){this.resetTarget();this.receipts=[];this.previous=[];this.collections.reset();this.researchSources.clear();this.composer.reset();this.mediaTarget=undefined}
 async chosenTab(){return this.target()}
 async checkObservationAccess(){if(this.snapshot)await allowedConversationTab(this.snapshot.tabId)}
 publicCheckpoint(){
  const safe=(url:string)=>safeNavigationUrl(url);
  return {tab:this.tabId,previous:this.previous.filter(p=>safe(p.from)&&safe(p.to)).slice(-12)};
 }
 async restorePublicCheckpoint(value:{tab?:number;previous:{tab:number;from:string;to:string}[]}){
  if(value.tab===undefined)return;
  try{const tab=await allowedConversationTab(value.tab);if(tab.windowId!==this.windowId)return;
   this.tabId=value.tab;
   this.previous=value.previous.filter(p=>p.tab===value.tab&&safeNavigationUrl(p.from)&&safeNavigationUrl(p.to));
  }catch{/* Fresh observation required. */}
 }

 selectLocalTab(id:number){this.tabId=id;this.snapshot=undefined}
 private async boundPublic(){
  const tab=await this.target(),snapshot=await readSnapshot(tab);
  const target=await pageTarget({tabId:tab,documentIds:[snapshot.documentId]});
  return {tab,snapshot,target};
 }
 private remember(receipt:TabReceipt){this.receipts.push(receipt);this.receipts=this.receipts.slice(-16)}
 private async target(){
  if(this.tabId===undefined)throw new Error('No task tab selected.');
  const tab=await browser.tabs.get(this.tabId);
  if(tab.windowId!==this.windowId||tab.incognito)throw new Error('Task tab is no longer available.');
  return this.tabId;
 }
 private async observe(vision=false,region?:{x:number;y:number;width:number;height:number},signal=new AbortController().signal):Promise<Observation>{
  const tab=await this.target();
  this.snapshot=await readSnapshot(tab);this.visual=undefined;
  if(this.pendingNavigation?.tab===tab&&await verifiedDestination(this.pendingNavigation.url,this.snapshot.url)){
   const pending=this.pendingNavigation;
   this.pendingNavigation=undefined;this.uncertain=false;this.reconciled=pending.operationId;
   if(pending.from&&pending.from!==this.snapshot.url)this.previous.push({tab,from:pending.from,to:this.snapshot.url});
  }
  if(!vision)return describeSnapshot(this.snapshot);
  const context=await captureContext(this.snapshot,region);if(context.image)this.visual={snapshot:this.snapshot,full:!region};return context;
 }
 // tabs.update acknowledges dispatch, not commit. Large public sites may
 // keep the load event pending for several seconds after the exact document
 // is usable. Verify the actual committed document, never retry the action.
 private async waitForDestination(tabId:number,url:string,signal:AbortSignal):Promise<'loaded'|'committed'|undefined>{
  const deadline=Date.now()+15000;
  while(Date.now()<deadline){
   signal.throwIfAborted();
   const tab=await browser.tabs.get(tabId);
   if(tab.windowId!==this.windowId||tab.incognito)throw Error('Task tab is no longer available.');
   if(tab.url&&!tab.pendingUrl&&await verifiedDestination(url,tab.url)){
    if(tab.status==='complete')return 'loaded';
    try{
     const snapshot=await readSnapshot(tabId);
     const latest=await browser.tabs.get(tabId);
     signal.throwIfAborted();
     if(matchesDestination(url,snapshot.url)&&snapshot.body.trim()&&latest.url===snapshot.url&&!latest.pendingUrl&&latest.windowId===this.windowId&&!latest.incognito){
      this.snapshot=snapshot;return 'committed';
     }
    }catch{signal.throwIfAborted()}
   }
   await waitForTabUpdate(tabId,signal);
  }
 }
 async initialObservation():Promise<Observation|undefined>{
  if(/\b(?:new|another|background|separate|fresh)\s+(?:browser\s+)?tab\b/i.test(this.goal)&&!requestsSameTab(this.goal))return undefined;
  try{return await this.observe(false)}catch{return undefined}
 }
 private async review(call:ToolCall,title:string,detail:string,site:string,signal:AbortSignal,authorized=false){
  if(authorized){signal.throwIfAborted();return true}
  const allowed=await this.approve({id:call.id,title,detail,site},signal);
  signal.throwIfAborted();
  if(!allowed){this.denied=true;return false}
  return true;
 }
 async execute(call:ToolCall,signal:AbortSignal):Promise<ToolResult>{
  if(this.seen.has(call.id))return reply(call.id,'blocked','Duplicate operation. It was not executed again.');
  this.seen.add(call.id);
  const args=conversationTools[call.name].safeParse(call.args);
  if(!args.success)return reply(call.id,'error','Invalid tool arguments. Use the tool schema.');
  signal.throwIfAborted();
  let effect:ToolResult['effect'];
  const result=(observation:Observation,status:ToolResult['status']='ok'):ToolResult=>{const reconciled=this.reconciled;this.reconciled=undefined;return {id:call.id,status,observation:{...observation,text:observation.text.slice(0,36000)},...(effect?{effect}:{}),...(reconciled?{reconciled}: {})}};
  let dispatched=false;
  try{
   if(call.name==='task_progress')return reply(call.id,'ok','Objective evidence submitted to the orchestrator.');
   if(call.name==='task_plan')return reply(call.id,'ok','Remaining objectives recorded. Continue the requested task.');
   if(call.name==='observe'){const observation=await this.observe(false,undefined,signal);return result(this.reconciled?{text:'Earlier navigation independently verified. '+observation.text}:observation)}
   if(call.name==='capture'){
    const {region}=conversationTools.capture.parse(args.data);
    return result(await this.observe(true,region,signal));
   }
   if(call.name==='tabs'){
    const tabs=await browser.tabs.query({windowId:this.windowId});
    const visible=[];
    for(const tab of tabs.slice(0,30)){
     if(tab.id===undefined||!tab.url||!tab.url.startsWith('https://')||tab.incognito)continue;
     try{
      await allowedConversationTab(tab.id);
      visible.push({tab:tab.id,origin:new URL(tab.url).origin,title:maskCloudText(tab.title??''),active:tab.active,task:tab.id===this.tabId});
     }catch{/* Do not disclose ungranted destinations. */}
    }
    return result({text:JSON.stringify(visible)});
   }
   if(call.name==='select_tab'){
    const {tab}=conversationTools.select_tab.parse(args.data);
    const target=await allowedConversationTab(tab);
    if(target.windowId!==this.windowId)throw new Error('Tab is outside this conversation window.');
    this.tabId=tab;this.snapshot=undefined;
    return result(await this.observe());
   }
   if(call.name==='read_page'){
    const {snapshot}=await this.boundPublic();
    const page=await readRenderedPage(snapshot);
    this.researchSources.set(snapshot.id,{snapshot,urls:new Set(page.links.map(l=>l.url))});
    if(this.researchSources.size>12)this.researchSources.delete(this.researchSources.keys().next().value!);
    // The complete URL list stays in the source registry; bound the model payload.
    const projection={snapshot:snapshot.id,...page};
    while(JSON.stringify(projection).length>35000&&projection.links.length)projection.links.pop();
    return result({text:JSON.stringify(projection)});
   }
   if(call.name==='inspect_links'){
    const {snapshot,urls}=conversationTools.inspect_links.parse(args.data),source=this.researchSources.get(snapshot);
    if(!source||source.snapshot.tabId!==await this.target())return reply(call.id,'stale','Read the source page again before opening its links.');
    const current=await readSnapshot(source.snapshot.tabId);
    if(current.documentId!==source.snapshot.documentId||current.url!==source.snapshot.url)return reply(call.id,'stale','Source page changed; read the source again.');
    const fresh=await readRenderedPage(current),currentUrls=new Set(fresh.links.map(l=>l.url));
    if(urls.some(url=>!source.urls.has(url)||!currentUrls.has(url)||!safeNavigationUrl(url)))return reply(call.id,'blocked','Only exact current observed read-only links may be inspected.');
    const pages:{url:string;status:string;title?:string;text?:string;headings?:string[];reason?:string}[]=[];
    let temporary:number|undefined;
    try{
     for(const url of [...new Set(urls)]){
      signal.throwIfAborted();
      try{
       await assertSiteAccess(url);
       if(temporary===undefined){const tab=await browser.tabs.create({windowId:this.windowId,url,active:false});temporary=tab.id}
       else {await assertTabOriginAllowed(await browser.tabs.get(temporary),true);await browser.tabs.update(temporary,{url})}
       if(temporary===undefined||!await this.waitForDestination(temporary,url,signal))throw Error('Destination not verified.');
       const page=await readRenderedPage(await readSnapshot(temporary),Math.floor(26000/urls.length));
       pages.push({url:page.url,status:'ok',title:page.title,text:page.text,headings:page.headings.slice(0,16)});
      }catch(error){signal.throwIfAborted();pages.push({url,status:'error',reason:message(error)})}
     }
    }finally{if(temporary!==undefined)await browser.tabs.remove(temporary).catch(()=>{});this.snapshot=current}
    for(const page of pages)if(page.status==='ok')try{await assertSiteAccess(page.url)}catch{page.status='blocked';delete page.text;delete page.headings;delete page.title}
    let serialized=JSON.stringify({pages});
    while(serialized.length>35000){const largest=pages.filter(p=>p.text?.length).sort((a,b)=>(b.text?.length??0)-(a.text?.length??0))[0];if(!largest){for(const p of pages)delete p.headings;break}largest.text=largest.text!.slice(0,Math.floor(largest.text!.length*.8));serialized=JSON.stringify({pages})}
    return result({text:JSON.stringify({pages})});
   }
   if(call.name==='read_section'||call.name==='video_results'||call.name==='media'&&conversationTools.media.parse(args.data).operation==='inspect'){
    const {tab,snapshot,target}=await this.boundPublic();
    signal.throwIfAborted();
    if(call.name==='read_section'){
     const {heading,offset}=conversationTools.read_section.parse(args.data);
     const [r]=await browser.scripting.executeScript({target,func:readConversationSection,args:[snapshot.url,heading,offset??0]});
     if(r?.documentId!==snapshot.documentId||!r.result|| (await browser.tabs.get(tab)).url!==snapshot.url)return reply(call.id,'stale','Heading was not uniquely observed or the page changed.');
     return result({text:maskCloudText(JSON.stringify(r.result))});
    }
    const url=new URL(snapshot.url);
    if(url.origin!=='https://www.youtube.com'){
     if(call.name!=='media')return reply(call.id,'error','Use read_page or list_items for a generic results page.');
     const [r]=await browser.scripting.executeScript({target,func:inspectVisibleMedia,args:['inspect']});
     return result({text:JSON.stringify(r?.result??{state:'unknown'})});
    }
    if(call.name==='video_results'){
     const query=url.searchParams.get('search_query');
     if(url.pathname!=='/results'||!query)return reply(call.id,'error','Select a YouTube results page.');
     return result({text:JSON.stringify(await this.collections.list(snapshot,24,signal))});
    }
    const id=url.searchParams.get('v');
    if(url.pathname!=='/watch'||!id||!/^[-\w]{11}$/.test(id))return reply(call.id,'error','Select an exact YouTube video.');
    const [r]=await browser.scripting.executeScript({target,func:inspectYouTubePlayer,args:[id,false]});
    if(r?.documentId!==snapshot.documentId||(await browser.tabs.get(tab)).url!==snapshot.url)return reply(call.id,'stale','Player changed.');
    return result({text:JSON.stringify(r.result??{state:'unknown'})});
   }
   if(call.name==='youtube_latest'){
    const {snapshot}=await this.boundPublic();const {channel}=conversationTools.youtube_latest.parse(args.data);
    return result({text:JSON.stringify(await this.collections.latest(snapshot,channel,signal))});
   }
   if(call.name==='list_items'||call.name==='repositories'||call.name==='rank_catalog'){
    const {snapshot}=await this.boundPublic();
    const evidence=call.name==='list_items'?await this.collections.list(snapshot,conversationTools.list_items.parse(args.data).count,signal,conversationTools.list_items.parse(args.data).group):
     call.name==='repositories'?await this.collections.repositories(snapshot,conversationTools.repositories.parse(args.data).pairOnly??false,signal):
     await this.collections.ranking(snapshot,conversationTools.rank_catalog.parse(args.data).metric,signal);
    return result({text:JSON.stringify(evidence)});
   }
   if(call.name==='verify_response'){
    const proof=await this.composer.verify(await this.target(),signal);
    return reply(call.id,proof.status,proof.text);
   }
   if(this.uncertain){
    try{await this.observe();this.uncertain=false;this.pendingNavigation=undefined}catch{return reply(call.id,'stale','Page is still transitioning. Observe again before acting.')}
   }
   if(this.denied||this.uncertainWrite)return reply(call.id,'blocked',this.denied?'A review was declined. Do not attempt another mutation this turn.':'An earlier mutation has an uncertain outcome. Observe or ask the user; do not dispatch another mutation this turn.');
   if(call.name==='fill_saved_profile'){
    if(!/\b(?:fill|complete|populate)\b/i.test(this.goal)||! /\b(?:saved|profile|my details)\b/i.test(this.goal))return reply(call.id,'blocked','The user has not requested saved contact details.');
    const {snapshot,target}=await this.boundPublic();
    const parsed=Profile.safeParse((await browser.storage.local.get(ProfileValuesKey))[ProfileValuesKey]);
    if(!parsed.success||!Object.values(parsed.data).some(Boolean))return reply(call.id,'blocked','No saved contact details are configured.');
    const [capture]=await browser.scripting.executeScript({target,func:inspectProfileForm,args:[null,'write',snapshot.url]});
    const fields=capture?.result?.kind==='profile-fields'?z.array(ProfileTarget).safeParse(capture.result.fields):undefined;
    const items=fields?.success?matchSavedDetails(parsed.data,fields.data):[];
    if(!items.length)return reply(call.id,'blocked','No unique eligible contact fields were found.');
    if(!await this.review(call,'Fill saved contact details',items.map(i=>i.label+': '+i.value).join('\n')+'\nThis does not submit the form.',new URL(snapshot.url).origin,signal))return reply(call.id,'blocked','User declined.');
    await pageTarget(target);signal.throwIfAborted();
    dispatched=true;this.uncertainWrite=true;
    const [write]=await browser.scripting.executeScript({target,func:inspectProfileForm,args:[items,'write',snapshot.url]});
    const [verify]=await browser.scripting.executeScript({target,func:inspectProfileForm,args:[items,'verify',snapshot.url]});
    if(write?.result?.kind==='profile-filled'&&verify?.result?.kind==='profile-verified'&&write.result.count===items.length&&verify.result.count===items.length){this.uncertainWrite=false;return reply(call.id,'ok','Filled and verified '+items.length+' contact fields. Form was not submitted.')}
    return reply(call.id,'uncertain','Approved fields could not all be verified. Check the form before retrying.');
   }
   if(call.name==='draft_prompt'||call.name==='submit_prompt'){
    const {snapshot}=await this.boundPublic();
    const site=new URL(snapshot.url).origin;
    // Once the reviewed editor or send operation begins, exceptions are
    // uncertain. Neither an ordinary click nor a retry is a send fallback.
    const approval=async(title:string,detail:string)=>{
     const allow=await this.review(call,title,detail,site,signal);
     if(allow)dispatched=true;return allow;
    };
    const response=call.name==='draft_prompt'?
     await this.composer.prepare(snapshot,conversationTools.draft_prompt.parse(args.data).text,this.goal,()=>approval('Enter prompt without sending',conversationTools.draft_prompt.parse(args.data).text),signal):
     await this.composer.submit(snapshot,text=>approval('Submit exact prompt',text),signal);
    if(response.status==='uncertain'){this.uncertain=true;this.uncertainWrite=true};
    return reply(call.id,response.status,response.text);
   }
   if(call.name==='undo_tab_change'){
    const {scope='last'}=conversationTools.undo_tab_change.parse(args.data);
    const last=this.receipts.at(-1);
    const selected=scope==='turn'?this.receipts.filter(r=>r.turn===last?.turn).reverse():
     scope==='mute'||scope==='zoom'?this.receipts.filter(r=>r.property===scope).slice(-1):this.receipts.slice(-1);
    if(!selected.length)return reply(call.id,'blocked','No verified reversible tab change is available.');
    const read=async(r:TabReceipt)=>r.property==='mute'?(await browser.tabs.get(r.tab)).mutedInfo?.muted:await browser.tabs.getZoom(r.tab);
    const bound=async(r:TabReceipt)=>{
     const page=await readSnapshot(r.tab);
     return page.url===r.url&&page.documentId===r.documentId&&(await browser.tabs.get(r.tab)).windowId===this.windowId;
    };
    const preflight=async()=>{
     const expected=new Map<string,boolean|number>();
     for(const r of selected){
      if(!await bound(r))return false;
      const key=r.tab+':'+r.property,value=expected.has(key)?expected.get(key):await read(r);
      if(value!==r.after)return false;expected.set(key,r.before);
     }
     return true;
    };
    if(!await preflight())return reply(call.id,'stale','The original tab, document, or value changed.');
    if(!await this.review(call,selected.length===1?'Undo '+selected[0].property:'Undo previous tab changes',selected.map(r=>r.property+' → '+String(r.before)).join('\n'),new URL(selected[0].url).origin,signal))return reply(call.id,'blocked','User declined.');
    if(!await preflight())return reply(call.id,'stale','The original state changed during review.');
    let restored=0;
    for(const r of selected){
     if(!await bound(r)||await read(r)!==r.after){this.uncertain=restored>0;return reply(call.id,restored?'uncertain':'stale','Verified '+restored+' restorations; remaining state changed.')}
     signal.throwIfAborted();dispatched=true;this.receipts=this.receipts.filter(x=>x!==r);
     if(r.property==='mute')await browser.tabs.update(r.tab,{muted:r.before as boolean});else await browser.tabs.setZoom(r.tab,r.before as number);
     if(await read(r)!==r.before){this.uncertain=true;return reply(call.id,'uncertain','Restoration dispatched but not verified.')}
     restored++;
    }
    return reply(call.id,'ok','Previous '+selected.map(r=>r.property).join(' and ')+' restored and verified.');
   }
   if(call.name==='return_to_previous'){
    const target=await this.target(),previous=this.previous.filter(r=>r.tab===target).at(-1);
    if(!previous)return reply(call.id,'blocked','No verified previous page is available for the current task tab.');
    const before=await readSnapshot(previous.tab);
    if(before.url!==previous.to)return reply(call.id,'stale','The task tab left the recorded destination.');
    await assertSiteAccess(previous.from);
    if(!await this.review(call,'Return to previous page',previous.from,new URL(previous.from).origin,signal,/\b(?:back|return|previous)\b/i.test(this.goal)))return reply(call.id,'blocked','User declined.');
    const latest=await readSnapshot(previous.tab);
    if(latest.documentId!==before.documentId||latest.url!==before.url)return reply(call.id,'stale','Page changed during review.');
    await assertSiteAccess(previous.from);signal.throwIfAborted();this.previous=this.previous.filter(r=>r!==previous);dispatched=true;
    await browser.tabs.update(previous.tab,{url:previous.from});
    const verified=await this.waitForDestination(previous.tab,previous.from,signal);
    if(verified){
     const label=verified==='loaded'?'Previous page loaded. ':'Previous destination committed; some resources may still be loading. ';
     try{const observation=await this.observe(false,undefined,signal);return result({...observation,text:label+observation.text})}catch{return result({text:label+'Page context is not available.'})}
    }
    this.uncertain=true;return reply(call.id,'uncertain','Return dispatched, destination not verified.');
   }
   if(call.name==='next_catalog_page'){
    const {snapshot}=await this.boundPublic(),first=await boundScript(snapshot,inspectCatalogPage,[snapshot.url,true],signal);
    const next=first&&nextCatalogPage(snapshot.url,first);
    if(!first||!next)return reply(call.id,'blocked','No uniquely observed adjacent catalog page.');
    await assertSiteAccess(next);
    if(!await this.review(call,'Open next catalog page',next,new URL(next).origin,signal,/\b(?:next|continue)\b/i.test(this.goal)))return reply(call.id,'blocked','User declined.');
    const fresh=await boundScript(snapshot,inspectCatalogPage,[snapshot.url,true],signal);
    if(!fresh||JSON.stringify(first)!==JSON.stringify(fresh))return reply(call.id,'stale','Catalog or its Next control changed.');
    await assertSiteAccess(next);signal.throwIfAborted();dispatched=true;
    await browser.tabs.update(snapshot.tabId,{url:next});
    for(let i=0;i<20;i++){
     signal.throwIfAborted();await new Promise(r=>setTimeout(r,250));
     try{
      const current=await readSnapshot(snapshot.tabId);
      if(current.url!==next)continue;
      const proof=await boundScript(current,inspectCatalogPage,[current.url,true],signal);
      if(proof&&verifiesAdjacentCatalog(snapshot.url,first,proof)){
       this.previous.push({tab:snapshot.tabId,from:snapshot.url,to:current.url});this.previous=this.previous.slice(-24);
       return result({text:'Adjacent catalog page verified. '+(await this.observe()).text});
      }
     }catch{signal.throwIfAborted()}
    }
    this.uncertain=true;return reply(call.id,'uncertain','Catalog navigation dispatched; adjacent page not verified. Do not repeat automatically.');
   }
   if(call.name==='media'){
    const {operation}=conversationTools.media.parse(args.data),{tab,snapshot,target}=await this.boundPublic();
    const url=new URL(snapshot.url),id=url.searchParams.get('v');
    if(url.origin!=='https://www.youtube.com'){
     if(!await this.review(call,operation==='play'?'Play media':'Pause media',snapshot.title,url.origin,signal,automaticallyMedia(this.goal,operation)))return reply(call.id,'blocked','User declined.');
     await pageTarget(target);signal.throwIfAborted();dispatched=true;
     const [r]=await browser.scripting.executeScript({target,func:inspectVisibleMedia,args:[operation]});
     if(r?.result?.state!=='observed')return reply(call.id,'blocked','No unique visible player or playback is blocked. Use the observed player control.');
     if(operation==='pause'&&r.result.paused)return reply(call.id,'ok','Video pause verified.');
     await waitForTabUpdate(tab,signal,500);
     const [v]=await browser.scripting.executeScript({target,func:inspectVisibleMedia,args:['inspect']});
     if(v?.result?.state==='observed'&&!v.result.paused&&v.result.time>r.result.time+.05)return reply(call.id,'ok','Playback progress verified.');
     return reply(call.id,'uncertain','Playback progression could not be verified.');
    }
    if(url.pathname!=='/watch'||!id||!/^[-\w]{11}$/.test(id))return reply(call.id,'error','Select the exact video first.');
    if(!await this.review(call,operation==='play'?'Play video':'Pause video',snapshot.title,url.origin,signal,automaticallyMedia(this.goal,operation)))return reply(call.id,'blocked','User declined.');
    const latest=await readSnapshot(tab);
    if(latest.documentId!==snapshot.documentId||latest.url!==snapshot.url)return reply(call.id,'stale','Player changed during review.');
    const chosen=this.mediaTarget?.tab===tab?this.mediaTarget:undefined;
    if(chosen&&chosen.id!==id)return reply(call.id,'blocked','The selected video changed. Re-open the exact requested item.');
    const expected=chosen?{name:chosen.channelName,url:chosen.channelUrl}:undefined;
    signal.throwIfAborted();dispatched=true;
    if(operation==='pause'){
     const [r]=await browser.scripting.executeScript({target,func:pauseConversationVideo,args:[id]});
     if(r?.documentId===snapshot.documentId&&r.result)return reply(call.id,'ok','Video pause verified.');
    }else{
     let last:number|undefined,attempted=false;
     for(let i=0;i<48;i++){
      signal.throwIfAborted();if((await browser.tabs.get(tab)).url!==snapshot.url)break;
      const [r]=await browser.scripting.executeScript({target,func:inspectYouTubePlayer,args:expected?[id,!attempted,expected]:[id,!attempted]});
      if(r?.documentId!==snapshot.documentId)break;
      if(r.result?.state==='wrong-channel')return reply(call.id,'blocked','The player channel does not match the requested video.');
      if(r.result?.state==='blocked')return reply(call.id,'blocked','Chrome blocked autoplay. Use the player manually.');
      if(r.result?.state==='attempted')attempted=true;
      if(r.result?.state==='running'){
       if(last!==undefined&&r.result.time>last+.05)return reply(call.id,'ok','Playback progress verified. '+(r.result.muted||(await browser.tabs.get(tab)).mutedInfo?.muted?'Audio muted.':'Audio not muted.'));
       last=r.result.time;
      }
      await new Promise(r=>setTimeout(r,220));
     }
    }
    this.uncertain=true;return reply(call.id,'uncertain','Media operation could not be verified.');
   }
   if(call.name==='tab_action'){
    const {operation,tab,background}=conversationTools.tab_action.parse(args.data);
    if(operation==='open'){
     if(!await this.review(call,'Open a blank tab',background?'Background tab':'Active tab','Chrome',signal,automaticallyTab(this.goal,operation)))return reply(call.id,'blocked','User declined.');
     signal.throwIfAborted();dispatched=true;
     const created=await browser.tabs.create({windowId:this.windowId,active:!background});
     this.tabId=created.id;this.snapshot=undefined;this.openedTaskTab=true;
     return reply(call.id,created.id===undefined?'uncertain':'ok','Blank tab created'+(background?' in background.':'.'));
    }
    const target=tab??await this.target();
    const before=await browser.tabs.get(target);
    if(before.windowId!==this.windowId||before.incognito)throw new Error('Tab unavailable in this window.');
    if(tab!==undefined&&tab!==this.tabId)await allowedConversationTab(tab);
    await assertTabOriginAllowed(before,true);
    if(before.url&&/^https?:/.test(before.url))await assertSiteAccess(before.url);
    const site=before.url&&/^https?:/.test(before.url)?new URL(before.url).origin:'Chrome tab';
    if(!await this.review(call,operation.replace('_',' '),site+' · tab '+target,site,signal,automaticallyTab(this.goal,operation)))return reply(call.id,'blocked','User declined.');
    const latest=await browser.tabs.get(target);
    if(latest.url!==before.url||latest.windowId!==before.windowId||latest.pendingUrl)throw new Error('Tab changed during review.');
    await assertTabOriginAllowed(latest,true);signal.throwIfAborted();
    let bound:PageSnapshot|undefined;
    if(['mute','unmute','zoom_in','zoom_out','zoom_reset'].includes(operation))try{bound=await readSnapshot(target)}catch{}
    signal.throwIfAborted();dispatched=true;
    if(operation==='close'){
     await browser.tabs.remove(target);if(target===this.tabId)this.resetTarget();
     try{await browser.tabs.get(target);this.uncertain=true;return reply(call.id,'uncertain','Tab close was not verified.')}catch{return reply(call.id,'ok','The reviewed tab was closed.')}
    }
    if(operation==='activate'){
     await browser.tabs.update(target,{active:true});this.tabId=target;this.snapshot=undefined;
     const after=await browser.tabs.get(target);if(after.active)return reply(call.id,'ok','Tab activated and selected.');
    }else if(operation==='mute'||operation==='unmute'){
     await browser.tabs.update(target,{muted:operation==='mute'});
     const after=await browser.tabs.get(target);
     if(after.mutedInfo?.muted===(operation==='mute')){
      if(bound&&typeof latest.mutedInfo?.muted==='boolean'&&latest.mutedInfo.muted!==after.mutedInfo.muted)this.remember({turn:this.turn,tab:target,url:bound.url,documentId:bound.documentId,property:'mute',before:latest.mutedInfo.muted,after:after.mutedInfo.muted});
      return reply(call.id,'ok','Tab audio state verified: '+operation+'.');
     }
    }else{
     const current=await browser.tabs.getZoom(target),zoom=nextZoom(current,operation==='zoom_in'?'in':operation==='zoom_out'?'out':'reset');
     signal.throwIfAborted();await browser.tabs.setZoom(target,zoom);
     if(Math.abs(await browser.tabs.getZoom(target)-zoom)<0.001){
      if(bound&&current!==zoom)this.remember({turn:this.turn,tab:target,url:bound.url,documentId:bound.documentId,property:'zoom',before:current,after:zoom});
      return reply(call.id,'ok','Zoom verified: '+Math.round(zoom*100)+'%.');
     }
    }
    this.uncertain=true;return reply(call.id,'uncertain','Tab operation was dispatched but its effect was not verified.');
   }
   if(call.name==='navigate'||call.name==='search'||call.name==='open_item'){
    let url:string,newTab=false,background=true;
    let selected: {collection:string;position:number}|undefined;
    let mediaItem:{url:string;channelName?:string;channelUrl?:string}|undefined;
    if(call.name==='navigate'){
     const navigation=conversationTools.navigate.parse(args.data);
     url=navigation.url;newTab=!!navigation.newTab;background=navigation.background??false;
    }else if(call.name==='search'){
     const search=conversationTools.search.parse(args.data);
     const query=search.query.trim();
     const requestedProvider=namedSearchProvider(this.goal);
     if(!matchesExplicitSearchQuery(this.goal,query))return reply(call.id,'blocked','Query differs from the latest explicitly requested search subject. Use the current user request.');
     if(requestedProvider&&search.provider!==requestedProvider)return reply(call.id,'blocked','The latest user turn requires '+requestedProvider+' search. Use that provider, not the previous task.');
     if(!query||search.provider==='github'&&(!/^[\p{L}\p{M}\p{N}_.+#-]+(?: +[\p{L}\p{M}\p{N}_.+#-]+)*$/u.test(query)||/\b(?:or|and|not)\b/i.test(query)))throw Error('Use a plain public repository search query.');
     url=search.provider==='github'?'https://github.com/search?type=repositories&q='+encodeURIComponent(query+' is:public'):publicSearchDestination(search.provider,query).url;
     newTab=search.placement!=='current';background=search.placement==='background';
    }else{
     const item=conversationTools.open_item.parse(args.data);
     selected=item;
     mediaItem=await this.collections.resolve(item.collection,item.position,await this.target(),signal);url=mediaItem.url;
     newTab=!!item.placement&&item.placement!=='current';background=item.placement==='background';
    }
    if(!this.navigated&&call.name!=='open_item'){
     if(requestsSameTab(this.goal))newTab=false;
     else if(/\b(?:new|another|background|separate|fresh)\s+(?:browser\s+)?tab\b/i.test(this.goal))newTab=true;
    }
    if(this.openedTaskTab&&call.name!=='open_item')newTab=false;
    if(newTab&&/\bbackground\b/i.test(this.goal))background=true;
    else if(newTab&&/\b(?:new|another|separate|fresh)\s+(?:browser\s+)?tab\b/i.test(this.goal))background=false;
    const destination=new URL(url);
    if(destination.protocol!=='https:'||destination.username||destination.password)throw new Error('Destination is not supported by the cloud agent.');
    const navigationKey=JSON.stringify(['navigation',this.tabId,destination.href,newTab]);
    if(this.dispatchedOperations.has(navigationKey))return reply(call.id,'blocked','This navigation already dispatched. Observe its current outcome.');
    await assertSiteAccess(url);
    const observed=call.name==='navigate'&&this.snapshot?.tabId===this.tabId&&this.snapshot?.elements.find(e=>e.href===url);
    const permitted=automaticallyNavigate(this.goal,url,call.name,this.navigated,this.snapshot?.url)||!!(observed&&this.snapshot&&automaticallyClick(this.goal,observed,this.snapshot.url));
    if(!await this.review(call,'Open website',destination.href,destination.origin,signal,permitted))return reply(call.id,'blocked','User declined the destination.');
    await assertSiteAccess(url);
    if(selected&&(await this.collections.resolve(selected.collection,selected.position,await this.target(),signal)).url!==url)return reply(call.id,'stale','The reviewed rank changed.');
    signal.throwIfAborted();
    this.dispatchedOperations.add(navigationKey);
    let previousSource:string|undefined;
    if(!newTab&&this.tabId!==undefined)try{previousSource=(await readSnapshot(this.tabId)).url}catch{}
    if(newTab||this.tabId===undefined){dispatched=true;const tab=await browser.tabs.create({windowId:this.windowId,url,active:!background});this.tabId=tab.id;this.openedTaskTab=true}
    else{const tab=await this.target();await assertTabOriginAllowed(await browser.tabs.get(tab),true);signal.throwIfAborted();dispatched=true;await browser.tabs.update(tab,{url})}
    this.snapshot=undefined;
    const target=await this.target();this.navigated=true;this.pendingNavigation={tab:target,url:destination.href,from:previousSource,operationId:call.id};
    const verified=await this.waitForDestination(target,destination.href,signal);
    if(verified){
     this.pendingNavigation=undefined;
     const videoId=destination.origin==='https://www.youtube.com'&&destination.pathname==='/watch'?destination.searchParams.get('v'):null;
     this.mediaTarget=mediaItem&&videoId?{tab:target,id:videoId,channelName:mediaItem.channelName,channelUrl:mediaItem.channelUrl}:undefined;
     if(previousSource&&previousSource!==destination.href){this.previous.push({tab:target,from:previousSource,to:(await browser.tabs.get(target)).url??destination.href});this.previous=this.previous.slice(-24)}
     const label=(verified==='loaded'?'Destination loaded. ':'Exact destination committed; some resources may still be loading. ')+(selected&&this.collections.isLatest(selected.collection)?'Latest verified channel upload. ':'');
     try{const observation=await this.observe(false,undefined,signal);return result({...observation,text:label+observation.text})}
     catch{return result({text:label+'Page context is not available; do not claim any page actions.'})}
    }
    this.uncertain=true;return reply(call.id,'uncertain','Navigation was dispatched; the exact requested destination was not verified. Observe before any further action.');
   }
   if(call.name==='pointer'){
    const {snapshot,x,y,purpose}=conversationTools.pointer.parse(args.data),visual=this.visual;
    if(!visual?.full||visual.snapshot.id!==snapshot||visual.snapshot.tabId!==await this.target())return reply(call.id,'stale','Capture a fresh full screenshot of the task tab first.');
    const v=visual.snapshot;this.visual=undefined;
    if(x>=v.viewport.width||y>=v.viewport.height)return reply(call.id,'stale','Point is outside the captured viewport.');
    const current=await readSnapshot(v.tabId);
    // Coordinates are re-checked again after debugger attachment.
    if(current.documentId!==v.documentId||current.url!==v.url)return reply(call.id,'stale','Page changed; capture again.');
    const point=await pointTarget(current,x,y,signal),element=point.target;
    if(!point.verified||!element)return reply(call.id,'stale','Target no longer reachable. Capture again.');
    for(const url of [element.href,element.formDestination])if(url)await assertSiteAccess(url);
    const authorized=purpose!=='write'&&automaticallyClick(this.goal,{...element,purpose},current.url);effect=authorized?'routine':'reviewed';
    if(/^(?:send|publish|submit|post)(?:\b|$)/i.test(element.name)&&this.replyDraft)return reply(call.id,'blocked','Use the exact DOM submit control to review the verified draft text before sending.');
    if(!await this.review(call,'Click visual control',element.role+' · '+element.name,new URL(v.url).origin,signal,authorized))return reply(call.id,'blocked','User declined.');
    const key=JSON.stringify([v.documentId,'pointer',x,y,element.fingerprint]);
    if(this.dispatchedOperations.has(key))return reply(call.id,'blocked','The same visual input was already dispatched; inspect the result.');
    this.dispatchedOperations.add(key);dispatched=true;if(!authorized)this.uncertainWrite=true;
    if(!await nativePointer(v,x,y,element,signal)){dispatched=false;this.dispatchedOperations.delete(key);this.uncertainWrite=false;return reply(call.id,'stale','Visual geometry changed; capture again.')}
    await waitForTabUpdate(v.tabId,signal,400);
    const after=await readSnapshot(v.tabId);this.snapshot=after;
    if(after.url!==v.url){this.previous.push({tab:v.tabId,from:v.url,to:after.url});this.uncertainWrite=false;return result({text:'Link destination verified. '+describeSnapshot(after).text})}
    if(!sameVisiblePage(v,after)||after.body!==v.body){this.uncertainWrite=false;return result({text:'Native click dispatched and page changed. Verify requested effect. '+describeSnapshot(after).text})}
    return result({text:'Native click dispatched; requested effect not verified. '+describeSnapshot(after).text},'uncertain');
   }
   const tabId=await this.target();
   const prior=this.snapshot;
   const fresh=await readSnapshot(tabId);
   if(call.name==='scroll'){
    const {direction,pixels,x,y}=conversationTools.scroll.parse(args.data);
    dispatched=true;const actual=await performDocument(fresh,{type:'scroll',direction,pixels:pixels??Math.round(fresh.viewport.height*.75),x,y},signal);
    const current=await this.observe();
    return result({...current,text:(actual.reason??'Scroll sent.')+'\n'+current.text},actual.dispatched?'ok':'stale');
   }
   if(call.name==='press'){
    const {key}=conversationTools.press.parse(args.data);
    const focus=fresh.elements.find(el=>el.ref===fresh.focused);
    if(!focus)return reply(call.id,'stale','No supported focused element. Observe and select the control.');
    if(key==='Enter'&&focus.searchField){
     const input=this.searchInput,origin=new URL(fresh.url).origin;
     const provider=origin==='https://www.google.com'?'google':origin==='https://www.youtube.com'?'youtube':undefined;
     if(provider&&input?.documentId===fresh.documentId&&input.ref===focus.ref&&automaticallySearchInput(this.goal,focus,input.value)){
      const search=await this.execute({id:call.id+'-search',name:'search',args:{provider,query:input.value,placement:'current'}},signal);
      return {...search,id:call.id};
     }
     if(!input||input.documentId!==fresh.documentId||!automaticallySearchInput(this.goal,focus,input.value))return reply(call.id,'blocked','No current search input verified.');
    }
    if(!await this.review(call,'Press '+key,focus.name,new URL(fresh.url).origin,signal,key!=='Enter'||!!focus.searchField))return reply(call.id,'blocked','User declined the keyboard operation.');
    dispatched=true;const action=await performDocument(fresh,{type:'press',key,focus},signal);
    if(!action.dispatched)return reply(call.id,'stale',action.reason??'Key was not dispatched.');
    await waitForTabUpdate(tabId,signal,400);const after=await this.observe(false,undefined,signal);const changed=!!this.snapshot&&(this.snapshot.url!==fresh.url||this.snapshot.focused!==fresh.focused||this.snapshot.body!==fresh.body||this.snapshot.viewport.scrollY!==fresh.viewport.scrollY);
    return result({text:(this.snapshot?.url!==fresh.url?'Key destination verified. ':changed?'Key dispatched and page changed. ':'Key dispatched; effect not verified. ')+after.text},changed?'ok':'uncertain');
   }
   if(call.name!=='click'&&call.name!=='type')return reply(call.id,'error','Unsupported operation.');
   const targetArgs=call.name==='click'?conversationTools.click.parse(args.data):conversationTools.type.parse(args.data);
   if(!prior||prior.id!==targetArgs.snapshot||prior.documentId!==fresh.documentId||prior.url!==fresh.url){
    this.snapshot=fresh;return result({text:'Snapshot is stale. Refresh using this observation:\n'+describeSnapshot(fresh).text},'stale');
   }
   const old=prior.elements.find(el=>el.ref===targetArgs.ref);
   const exact=fresh.elements.find(el=>el.ref===targetArgs.ref&&el.fingerprint===old?.fingerprint);
   const same=old?fresh.elements.filter(el=>el.fingerprint===old.fingerprint):[];
   const element=exact??(old?.href&&same.length===1?same[0]:undefined);
   if(!old||!element){
    this.snapshot=fresh;return result({text:'Element changed. Observe again:\n'+describeSnapshot(fresh).text},'stale');
   }
   const destinations=[element.href,element.formDestination].filter((value):value is string=>!!value);
   for(const destination of destinations){
    const url=new URL(destination);
    if(url.protocol!=='https:'||url.username||url.password)throw new Error('Control destination is not supported.');
    await assertSiteAccess(destination);
   }
   if(aiComposerSite(fresh.url)&&(call.name==='type'||/\b(?:send|submit|generate)\b/i.test(element.name)))return reply(call.id,'blocked','Use the reviewed draft_prompt and submit_prompt tools on this AI composer.');
   const value=call.name==='type'?conversationTools.type.parse(args.data).text:undefined;
   if(value!==undefined&&!element.editable)return reply(call.id,'error','Target is not editable.');
   const draftIntent=/\b(?:reply|draft|compose|write|comment|message)\b/i.test(this.goal);
   const draftField=call.name==='type'&&draftIntent&&element.editable&&!element.searchField&&/\b(?:reply|comment|message|write a post|compose)\b/i.test(element.name)&&!/\b(?:password|email|phone|payment|card|code|token|secret)\b/i.test(element.name);
   const publication=call.name==='click'&&/^(?:send|publish|post|reply|submit|comment)(?:\s+(?:reply|comment|message|post))?$/i.test(element.name.trim())&&!!this.replyDraft;
   const draft=this.replyDraft;
   const verifyDraft=async()=>{
    if(!draft||draft.tab!==tabId||draft.documentId!==fresh.documentId||draft.url!==fresh.url)return false;
    return !!(await performDocument(fresh,{type:'verify_type',element:draft.element,text:draft.text},signal)).verified;
   };
   if(publication&&(!/\b(?:reply|send|publish|post)\b/i.test(this.goal)||!await verifyDraft()))return reply(call.id,'blocked','Draft content or explicit publication intent could not be verified.');
   const detail=element.role+' · '+element.name+(destinations.length?'\nDestination: '+destinations.join('\n'):'')+(value!==undefined?'\nText: '+value:'')+(publication&&draft?'\nExact reply/message to publish: '+draft.text:'');
   const operationKey=JSON.stringify([fresh.documentId,element.href??element.ref,element.fingerprint,call.name,value]);
   if(this.dispatchedOperations.has(operationKey))return reply(call.id,'blocked','This same mutation was already dispatched this turn. Verify the resulting page; do not repeat it.');
   if(call.name==='click'&&element.searchSubmit&&(!this.searchInput||this.searchInput.documentId!==fresh.documentId||!matchesExplicitSearchQuery(this.goal,this.searchInput.value)))return reply(call.id,'blocked','No current-turn search value verified. Use the dedicated search tool for the requested query.');
   const authorized=publication?false:draftField?true:call.name==='click'?automaticallyClick(this.goal,{...element,purpose:call.name==='click'?conversationTools.click.parse(args.data).purpose:undefined},fresh.url):automaticallySearchInput(this.goal,element,value);
   effect=authorized?'routine':'reviewed';
   if(!await this.review(call,call.name==='type'?'Enter text':'Click control',detail,new URL(fresh.url).origin,signal,authorized))return reply(call.id,'blocked','User declined the operation.');
   for(const destination of destinations)await assertSiteAccess(destination);
   if(publication&&!await verifyDraft())return reply(call.id,'stale','Draft changed during publication review.');
   signal.throwIfAborted();
   this.dispatchedOperations.add(operationKey);
   if(publication)this.replyDraft=undefined;
   if(!authorized&&call.name==='click')this.uncertainWrite=true;
   dispatched=true;
   const direct=call.name==='click'&&authorized&&element.href&&(element.opensNewTab||new URL(element.href).origin!==new URL(fresh.url).origin)&&['link','tab'].includes(element.role)&&!element.formDestination;
   const action=direct?(await browser.tabs.update(tabId,{url:element.href}),{dispatched:true,verified:false,reason:'Observed destination dispatched.'}):await performDocument(fresh,call.name==='type'?{type:'type',element,text:value}:{type:'click',element},signal);
   if(!action.dispatched){this.dispatchedOperations.delete(operationKey);dispatched=false;this.uncertainWrite=false;return reply(call.id,'stale',action.reason??'Target could not be reached; no action was dispatched. Observe again.')}
   const before=fresh;
   if(call.name==='click'&&element.href&&element.href!==fresh.url){
    this.pendingNavigation={tab:tabId,url:element.href,from:fresh.url,operationId:call.id};
    if(await this.waitForDestination(tabId,element.href,signal)){
     this.pendingNavigation=undefined;this.uncertainWrite=false;this.previous.push({tab:tabId,from:fresh.url,to:(await browser.tabs.get(tabId)).url??element.href});
     try{const observation=await this.observe(false,undefined,signal);return result({...observation,text:'Link destination verified. '+observation.text})}catch{return reply(call.id,'ok','Link destination verified; page context unavailable.')}
    }
    this.uncertain=true;return {...reply(call.id,'uncertain','Link dispatched; destination not yet verified. Observe before continuing; do not repeat it.'),...(effect?{effect}:{})};
   }
   let after:PageSnapshot|undefined,changed=false;
   const deadline=Date.now()+3000;
   do{
    signal.throwIfAborted();
    try{
     after=await readSnapshot(tabId);
     changed=after.url!==before.url||after.documentId!==before.documentId||
      JSON.stringify(after.elements.map(e=>[e.ref,e.fingerprint]))!==JSON.stringify(before.elements.map(e=>[e.ref,e.fingerprint]));
     // A verified local field write or meaningful document/control transition
     // can settle immediately; unrelated live text updates are not proof.
     if(changed||call.name==='type'&&action.verified||call.name==='click'&&element.searchField&&after.focused===element.ref||after.body!==before.body)break;
    }catch{signal.throwIfAborted()}
    // For generic buttons never retry the action. A bounded read-only wait.
    if(Date.now()<deadline)await waitForTabUpdate(tabId,signal);
   }while(Date.now()<deadline);
   if(!after){this.uncertain=true;return {...reply(call.id,'uncertain','Operation dispatched; the page could not be inspected. Do not repeat it.'),...(effect?{effect}:{})}}
   this.snapshot=after;
   if(after.url!==before.url){this.previous.push({tab:tabId,from:before.url,to:after.url});this.previous=this.previous.slice(-24)}
   if(call.name==='type'&&action.verified&&before.documentId===after.documentId){
    if(draftField&&value!==undefined)this.replyDraft={tab:tabId,documentId:before.documentId,url:before.url,element,text:value};
    if(element.searchField&&value!==undefined&&authorized)this.searchInput={documentId:before.documentId,ref:element.ref,value};
    return result({text:'Field value matched immediately after input. Check the later page state before claiming submission.\n'+describeSnapshot(after).text});
   }
   if(call.name==='click'&&element.searchField&&after.focused===element.ref)return result({text:'Search field focused. '+describeSnapshot(after).text});
   if(call.name==='click'&&(changed||after.body!==before.body)){
    this.uncertainWrite=false;
    const observation=describeSnapshot(after);
    return result({...observation,text:'Click dispatched and page state changed. Verify the new state.\n'+observation.text});
   }
   this.uncertain=true;
   return result({text:'Operation was dispatched but no reliable effect was verified. Do not repeat it.\n'+describeSnapshot(after).text},'uncertain');
  }catch(error){
   if(dispatched){this.uncertain=true;return {...reply(call.id,'uncertain','Operation may have been dispatched; do not retry automatically. '+message(error)),...(effect?{effect}:{})}}
   return reply(call.id,'error',message(error));
  }
 }
}
