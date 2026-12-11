import {assertSiteAccess,pageTarget} from './page-access';
import {publicResearchUrl} from './research';
import {applicationDispatchKey,interruptedGuidedAttempts,researchDispatchKey,SessionAttempts,type ApplicationEffect,type ResearchEffect} from './context/session-attempts';
import type {JournalEvent,ObjectiveSpec} from './context/contracts';

export class ResearchEffectUncertain extends Error {
 constructor(lane:'research'|'application'='research'){super('A '+(lane==='application'?'job application':'research')+' tab may have opened or navigated. No action was replayed. Check the open tabs before trying again.')}
}
export type PublicLanding={tabId:number;documentId:string;url:string;active:boolean};
type ResearchSlot={url:string;active:boolean;slot:number};
type Storage=Pick<typeof browser.storage.session,'get'|'set'>;
type EffectLock=<T>(key:string,run:()=>Promise<T>)=>Promise<T>;
const lockEffects:EffectLock=async(key,run)=>navigator.locks.request(key,{ifAvailable:true},async lock=>{
 if(!lock)throw Error('Another research or application browser operation is active in this window. No new action ran.');
 return run();
});
export class ResearchDispatch {
 private readonly id=crypto.randomUUID();
 private readonly ledger=new SessionAttempts({taskId:this.id,conversationId:this.id,turnId:this.id});
 private readonly used=new Set<number>();
 private readonly graph:ObjectiveSpec[]=[];
 private readonly applicationUrls=new Set<string>();
 private claimed=false;
 private readonly search?:ResearchSlot;
 private sources?:ResearchSlot[];
 constructor(private readonly windowId:number, query?:string,private readonly storage:Storage=browser.storage.session,private readonly lane:'research'|'application'='research',private readonly lock:EffectLock=lockEffects,private readonly placement:'foreground'|'background'='foreground'){
  if(query)this.search={url:'https://www.google.com/search?q='+encodeURIComponent(query),active:this.placement==='foreground',slot:0};
 }
 approveSources(urls:readonly string[]){
  if(this.lane!=='research'||this.sources||!urls.length||urls.length>3||new Set(urls).size!==urls.length||
    urls.some(url=>publicResearchUrl(url)!==url))throw Error('The reviewed sources are no longer eligible.');
  this.sources=urls.map((url,i)=>({url,active:false,slot:i+1}));
 }
 openSearch(signal:AbortSignal,before:()=>Promise<void>){
  if(!this.search)throw Error('No public search was requested.');
  return this.open(this.search,signal,before);
 }
 openSource(index:number,signal:AbortSignal,before:()=>Promise<void>){
  const approved=this.sources?.[index];if(!approved)throw Error('This research source was not approved.');
  return this.open(approved,signal,before);
 }
 openApprovedApplication(url:string,signal:AbortSignal,before:()=>Promise<void>){
  if(this.lane!=='application'||publicResearchUrl(url)!==url)throw Error('The approved application address is not eligible.');
  if(this.applicationUrls.has(url))throw Error('That page was already attempted. Review its tab or choose a different result.');
  if(this.applicationUrls.size>=10)throw Error('The application lookup limit was reached. Use the verified tabs to continue.');
  this.applicationUrls.add(url);
  return this.open({url,active:this.placement==='foreground',slot:this.applicationUrls.size},signal,before);
 }
 async verifyPage(target:PublicLanding){
  const check=async()=>{
   const tab=await browser.tabs.get(target.tabId);
   if(tab.windowId!==this.windowId||tab.incognito||tab.url!==target.url||tab.pendingUrl||
    tab.status!=='complete'||target.active&&!tab.active)throw Error('The '+this.lane+' page changed.');
   await assertSiteAccess(target.url);
  };
  await check();
  const bound=await pageTarget({tabId:target.tabId,documentIds:[target.documentId]});
  if(bound.documentIds[0]!==target.documentId)throw Error('The '+this.lane+' document changed.');
  await check();
  return bound;
 }
 private async record(actionId:number,operation:ResearchEffect|ApplicationEffect,phase:JournalEvent['phase']){
  this.ledger.record({taskId:this.id,actionId,operation,objectiveId:'o'+actionId,objectives:this.graph,phase,
   ...(phase==='verified'?{objectiveVerified:true as const}:{})});
  const key=(this.lane==='application'?applicationDispatchKey:researchDispatchKey)(this.windowId);
  const previous=(await this.storage.get(key))[key] as ReturnType<SessionAttempts['snapshot']>|undefined;
  if(this.claimed&&previous?.taskId!==this.id)throw Error('The '+this.lane+' task was cleared or replaced.');
  const interrupted=!this.claimed&&previous&&typeof previous.taskId==='string'&&interruptedGuidedAttempts(previous,previous.taskId,this.lane);
  if(interrupted){
   // The side panel may have disappeared while a browser call was in flight.
   // On the next invocation acknowledge the old uncertainty without granting a replay.
   await this.storage.set({[key]:interrupted});
   throw new ResearchEffectUncertain(this.lane);
  }
  await this.storage.set({[key]:this.ledger.snapshot()});
  this.claimed=true;
 }
 private async run<T>(operation:ResearchEffect|ApplicationEffect,preflight:()=>Promise<void>,dispatch:()=>Promise<T>,dependsOn:readonly string[]=[]){
  const actionId=this.graph.length+1;
  this.graph.push({id:'o'+actionId,requirement:operation,dependsOn});
  await this.record(actionId,operation,'dispatching');
  try{
   await preflight();
   const key=(this.lane==='application'?applicationDispatchKey:researchDispatchKey)(this.windowId);
   const owner=(await this.storage.get(key))[key] as ReturnType<SessionAttempts['snapshot']>|undefined;
   const last=owner?.attempts?.at(-1);
   if(owner?.taskId!==this.id||last?.actionId!==actionId||last.operation!==operation||last.phase!=='dispatching')
    throw Error('The reserved browser operation was cleared or replaced.');
  }catch(error){await this.record(actionId,operation,'not_dispatched');throw error}
  let outcome:T;
  try{outcome=await dispatch()}catch{
   // Once a Chrome API may have been called, never classify an opaque failure as safe to retry.
   await this.record(actionId,operation,'uncertain').catch(()=>{});
   throw new ResearchEffectUncertain(this.lane);
  }
  try{await this.record(actionId,operation,'verified')}catch{throw new ResearchEffectUncertain(this.lane)}
  return {outcome,objectiveId:'o'+actionId};
 }
 private open(slot:ResearchSlot,signal:AbortSignal,before:()=>Promise<void>){
  // The lock spans both physical effects and their terminal receipts, not
  // just the storage write. A concurrent panel cannot replace a live owner.
  return this.lock('browser-assistant-research-effects-'+this.windowId,()=>{
   signal.throwIfAborted();
   return this.openLocked(slot,signal,before);
  });
 }
 private async openLocked({url,active,slot}:ResearchSlot,signal:AbortSignal,before:()=>Promise<void>){
  if(this.used.has(slot))throw Error('This '+this.lane+' tab has already been attempted.');
  this.used.add(slot);
  const stage=browser.runtime.getURL('/research-staging.html')+'#'+crypto.randomUUID();
  const permission=async()=>{
   await assertSiteAccess(url);
   if(!await browser.permissions.contains({origins:[new URL(url).origin+'/*']}))throw Error('Website access is no longer granted.');
  };
  const boundTab=async(tabId:number,expected:string)=>{
   const tab=await browser.tabs.get(tabId);
   if(tab.windowId!==this.windowId||tab.incognito||tab.active!==active||
    tab.pendingUrl&&tab.pendingUrl!==expected||tab.url&&tab.url!==stage&&tab.url!==expected)
    throw Error('The research tab changed before verification.');
   return tab;
  };
  const staged=async(tabId:number)=>{
   // Older Chrome versions redact extension-owned tab URLs without the broad
   // tabs permission. The packaged page can verify its own exact nonce and
   // returning browser-tab identity without requesting that permission.
   const proof=await browser.runtime.sendMessage({type:'RESEARCH_STAGE_PROBE',stage}).catch(()=>null);
   return proof?.stage===stage&&proof.tabId===tabId&&proof.windowId===this.windowId&&
    proof.active===active&&proof.incognito===false;
  };
  const waitFor=async(tabId:number,expected:string)=>{
   for(let i=0;i<70;i++){
    signal.throwIfAborted();
    const tab=await boundTab(tabId,expected);
    if(tab.status==='complete'&&!tab.pendingUrl&&
     (expected===stage?await staged(tabId):tab.url===expected))return;
    await new Promise(resolve=>setTimeout(resolve,140));
   }
   throw Error('The expected research page did not load.');
  };
  const tab=await this.run(this.lane==='application'?'application_tab_create':'research_tab_create',async()=>{
   await before();
   const win=await browser.windows.get(this.windowId);
   if(win.incognito||win.type!=='normal')throw Error('Research requires its original regular Chrome window.');
   await permission();signal.throwIfAborted();
  },async()=>{
   const created=await browser.tabs.create({windowId:this.windowId,active,url:stage});
   if(created.id===undefined||created.windowId!==this.windowId||created.incognito)throw Error('No new research tab was verified.');
   await waitFor(created.id,stage);
   return created.id;
  });
  let landing;
  try{
   landing=await this.run(this.lane==='application'?'application_navigate':'research_navigate',async()=>{
    await permission();
    const fresh=await boundTab(tab.outcome,stage);
    if(fresh.status!=='complete'||fresh.pendingUrl||!await staged(tab.outcome))
     throw Error('The new research tab changed.');
    signal.throwIfAborted();
   },async()=>{
    try{await browser.tabs.update(tab.outcome,{url})}catch{/* Observe this exact known tab; do not send another navigation. */}
    await waitFor(tab.outcome,url);
    const doc=await pageTarget({tabId:tab.outcome});
    const target={tabId:tab.outcome,documentId:doc.documentIds[0],url,active};
    await this.verifyPage(target);
    return target;
   },[tab.objectiveId]);
  }catch(error){
   if(error instanceof ResearchEffectUncertain)throw error;
   throw Error('A '+this.lane+' tab opened but the approved navigation was not sent. Check that tab.',{cause:error});
  }
  return landing.outcome;
 }
}
