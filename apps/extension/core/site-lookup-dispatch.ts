import {assertTabOriginAllowed} from './blocked-origins';
import {assertSiteAccess,pageTarget} from './page-access';
import {interruptedGuidedAttempts,SessionAttempts,siteLookupDispatchKey} from './context/session-attempts';
import type {JournalEvent,TaskScope} from './context/contracts';

type LookupTab={id:number;url:string;documentId:string};
type SourceTab={id:number;windowId:number;url?:string};
const objectives=[
 {id:'o1',requirement:'site_lookup_open',dependsOn:[]},
 {id:'o2',requirement:'site_lookup_close',dependsOn:['o1']},
] as const;
export class SiteLookupDispatch {
 private readonly ledger:SessionAttempts;
 private readonly scope:TaskScope;
 private readonly key:string;
 private claimed=false;
 private attempted=false;
 private closing=false;
 private tab?:LookupTab;
 constructor(private readonly source:SourceTab,private readonly query:string,relation?:Pick<TaskScope,'conversationId'|'turnId'>){
  const taskId=crypto.randomUUID();
  this.scope={taskId,...(relation??{conversationId:taskId,turnId:taskId})};
  this.ledger=new SessionAttempts(this.scope);
  this.key=siteLookupDispatchKey(source.windowId);
 }
 private async record(actionId:1|2,phase:JournalEvent['phase']){
  const {taskId}=this.scope;
  await navigator.locks.request(this.key,async()=>{
   const previous=(await browser.storage.session.get(this.key))[this.key];
   const owner=previous&&typeof previous==='object'&&'taskId' in previous&&typeof previous.taskId==='string'?previous.taskId:undefined;
   if(this.claimed&&owner!==taskId)throw Error('This lookup was cleared or replaced.');
   const interrupted=!this.claimed&&owner&&interruptedGuidedAttempts(previous,owner,'site_lookup');
   if(interrupted){
    await browser.storage.session.set({[this.key]:interrupted});
    throw Error('A previous address lookup may have opened or closed a tab. Check your tabs before trying again.');
   }
   const objective=objectives[actionId-1];
   this.ledger.record({taskId,actionId,objectiveId:objective.id,operation:objective.requirement,objectiveRevision:1,
    objectives,phase,...(phase==='verified'?{objectiveVerified:true as const}:{})});
   await browser.storage.session.set({[this.key]:this.ledger.snapshot()});
   this.claimed=true;
  });
 }
 private isLookup(url?:string){
  try{
   const raw=new URL(url??'');
   return raw.origin==='https://www.google.com'&&raw.pathname==='/search'&&raw.searchParams.getAll('q').length===1&&
    raw.searchParams.get('q')===this.query;
  }catch{return false}
 }
 private async verifySource(needsPage:boolean){
  const live=await browser.tabs.get(this.source.id);
  if(!live.active||live.incognito||live.windowId!==this.source.windowId||live.url!==this.source.url||live.pendingUrl)
   throw Error('The source tab changed before address lookup.');
  await assertTabOriginAllowed(live,needsPage);
 }
 private async read(tabId:number,expected?:LookupTab){
  const current=await browser.tabs.get(tabId);
  if(current.windowId!==this.source.windowId||current.active||current.incognito)
   throw Error('The lookup tab changed. No lookup tab was closed.');
  if(current.pendingUrl||current.status!=='complete'||!current.url||current.url==='about:blank')return;
  if(!this.isLookup(current.url)||expected&&expected.url!==current.url)
   throw Error('Website lookup redirected or changed. Paste the official address instead.');
  const target=await pageTarget({tabId,...(expected?{documentIds:[expected.documentId]}:{})});
  const fresh=await browser.tabs.get(tabId);
  if(fresh.url!==current.url||fresh.pendingUrl||fresh.status!=='complete'||fresh.windowId!==current.windowId||
    fresh.active||fresh.incognito||expected&&target.documentIds[0]!==expected.documentId)throw Error('The lookup document changed.');
  return {id:tabId,url:current.url,documentId:target.documentIds[0]};
 }
 async open(signal:AbortSignal,needsSourcePage:boolean,onDispatch:()=>void){
  if(this.attempted)throw Error('This lookup already attempted to open a tab.');
  this.attempted=true;
  const url='https://www.google.com/search?q='+encodeURIComponent(this.query);
  await this.record(1,'dispatching');
  try{
   await assertSiteAccess(url);
   if(!await browser.permissions.contains({origins:['https://www.google.com/*']}))throw Error('Google search access was not granted.');
   await this.verifySource(needsSourcePage);
   signal.throwIfAborted();
  }catch(error){await this.record(1,'not_dispatched');throw error}
  try{
   onDispatch();
   const opened=await browser.tabs.create({windowId:this.source.windowId,active:false,url});
   if(opened.id===undefined||opened.windowId!==this.source.windowId||opened.incognito)throw Error('The lookup tab was not verified.');
   for(let attempt=0;attempt<60;attempt++){
    const result=await this.read(opened.id);
    if(result){
     await this.record(1,'verified');
     this.tab=result;
     signal.throwIfAborted();
     return result;
    }
    signal.throwIfAborted();
    await new Promise(resolve=>setTimeout(resolve,160));
   }
  }catch(error){
   if(this.tab)throw error;
   await this.record(1,'uncertain').catch(()=>{});
   throw Error('The lookup tab may have opened. Check your tabs; no lookup was replayed.',{cause:error});
  }
  await this.record(1,'uncertain');
  throw Error('Could not verify the lookup tab. It was not replayed.');
 }
 async target(tab:LookupTab){
  if(tab!==this.tab||!await this.read(tab.id,tab))throw Error('The lookup document changed.');
  return {tabId:tab.id,documentIds:[tab.documentId]};
 }
 async close(){
  const tab=this.tab;
  if(!tab||this.closing)return;
  this.closing=true;
  const absent=async()=>!(await browser.tabs.query({})).some(row=>row.id===tab.id);
  await this.record(2,'dispatching');
  try{
   if(await absent()){await this.record(2,'not_dispatched');return}
   await this.target(tab);
  }catch(error){await this.record(2,'not_dispatched');throw error}
  try{
   try{await browser.tabs.remove(tab.id)}catch{/* Observe all windows before crediting a removal; never repeat. */}
   if(!await absent())throw Error('The original lookup tab is still open.');
  }catch(error){
   await this.record(2,'uncertain').catch(()=>{});
   throw Error('Could not verify that the lookup tab closed. No close was replayed.',{cause:error});
  }
  await this.record(2,'verified');
 }
}
