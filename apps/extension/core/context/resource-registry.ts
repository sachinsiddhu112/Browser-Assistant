import {z} from 'zod';
import {replayableCatalogUrl} from './navigation-provenance';
// Metadata only. Callers must supply a fresh permission-checked observation.
// History is never executable by itself, even in the same browser session.
export type ResourceScope={browserSessionId:string;windowId:number;tabId:number;documentId:string};
export type LiveResource=ResourceScope&{origin:string;permission:boolean;blocked:boolean;observedAt:number;active?:boolean;sourceKey?:string};
export type ResourceClass='public'|'private'|'sensitive'|'unknown';
export type PageResource=ResourceScope&{
 id:string;origin:string;sourceKey?:string;restoreUrl?:string;title?:string;taskIds:string[];classification:ResourceClass;
 observedAt:number;status:'active'|'inactive'|'navigated'|'closed'|'invalidated';
};
const liveDocument=(p:PageResource)=>p.status==='active'||p.status==='inactive';
const MAX_RESOURCES=48;
const MAX_TASK_LINKS=10;
const MAX_LIVE_AGE=30_000;
const MAX_RESTORE_AGE=15*60_000;
const validSourceKey=(key:string)=>/^[0-9a-f]{64}$/.test(key);

const validOrigin=(value:string)=>{
 try{const url=new URL(value);return url.protocol==='https:'&&url.origin===value}catch{return false}
};
const classOrder:readonly ResourceClass[]=['public','unknown','private','sensitive'];
function stricterClassification(a:ResourceClass,b:ResourceClass){
 return classOrder.indexOf(a)>classOrder.indexOf(b)?a:b;
}
function sameDocument(a:ResourceScope,b:ResourceScope){
 return a.browserSessionId===b.browserSessionId&&a.windowId===b.windowId&&a.tabId===b.tabId&&a.documentId===b.documentId;
}

function sameRoute(a:ResourceScope&{origin:string;sourceKey?:string},b:ResourceScope&{origin:string;sourceKey?:string}){
 return sameDocument(a,b)&&a.origin===b.origin&&a.sourceKey===b.sourceKey;
}

export class BrowserResourceRegistry {
 private readonly pages=new Map<string,PageResource>();

 constructor(readonly browserSessionId:string,private readonly clock:()=>number=Date.now){}

 restore(rows:readonly PageResource[]){
  for(const row of rows.slice(0,MAX_RESOURCES)){
   if(row.browserSessionId!==this.browserSessionId||row.observedAt>this.clock())continue;
   this.pages.set(row.id,{...row,taskIds:[...row.taskIds]});
  }
 }


 private valid(live:LiveResource) {
  const age=this.clock()-live.observedAt;
  return live.browserSessionId===this.browserSessionId&&live.permission===true&&live.blocked===false&&
   Number.isSafeInteger(live.windowId)&&live.windowId>=0&&Number.isSafeInteger(live.tabId)&&live.tabId>=0&&
   typeof live.documentId==='string'&&live.documentId.length>0&&live.documentId.length<=100&&
   age>=0&&age<=MAX_LIVE_AGE&&validOrigin(live.origin)&&(live.sourceKey===undefined||validSourceKey(live.sourceKey));
 }

 record(live:LiveResource,taskId:string,classification:ResourceClass='unknown'):PageResource|undefined {
  if(!this.valid(live)||!taskId||taskId.length>100)return;
  // Historical tombstones still fence older observations of this tab.
  if([...this.pages.values()].some(p=>p.tabId===live.tabId&&p.windowId===live.windowId&&p.observedAt>live.observedAt))return;
  this.invalidateChangedDocument(live);
  const related=[...this.pages.values()].filter(page=>sameDocument(page,live));
  const previous=related.find(page=>liveDocument(page)&&sameRoute(page,live));
  // SPA navigation does not replace the document. Its privacy floor applies
  // to every route in that same document, even after earlier routes expire.
  const classificationToKeep=related.reduce((strictest,page)=>stricterClassification(strictest,page.classification),classification);
  if(classificationToKeep==='private'||classificationToKeep==='sensitive')
   for(const page of related)page.classification=stricterClassification(page.classification,classificationToKeep);
  const item:PageResource={
   id:previous?.id??crypto.randomUUID(),browserSessionId:this.browserSessionId,windowId:live.windowId,
   tabId:live.tabId,documentId:live.documentId,origin:live.origin,classification:classificationToKeep,
   taskIds:[...new Set([taskId,...(previous?.taskIds??[])])].slice(0,MAX_TASK_LINKS),
   ...(live.sourceKey?{sourceKey:live.sourceKey}:{}),
   ...(previous?.restoreUrl?{restoreUrl:previous.restoreUrl}:{}),...(previous?.title?{title:previous.title}:{}),observedAt:live.observedAt,status:live.active===false?'inactive':'active',
  };
  this.pages.set(item.id,item);
  if(live.active===true)this.markActiveTab(live.windowId,live.tabId);
  if(this.pages.size>MAX_RESOURCES){
   const oldest=[...this.pages.values()].sort((a,b)=>Number(liveDocument(a))-Number(liveDocument(b))||a.observedAt-b.observedAt)[0];
   if(oldest)this.pages.delete(oldest.id);
  }
  return this.get(item.id);
 }

 get(id:string):PageResource|undefined{
  const item=this.pages.get(id);
  return item?{...item,taskIds:[...item.taskIds]}:undefined;
 }

 listForTask(taskId:string) {
  return [...this.pages.values()].filter(item=>item.taskIds.includes(taskId)).sort((a,b)=>b.observedAt-a.observedAt).map(item=>this.get(item.id)!);
 }

 select(id:string,freshLive:LiveResource):PageResource|undefined{
  if(freshLive.browserSessionId===this.browserSessionId){
   if(freshLive.blocked)this.invalidateOrigin(freshLive.origin);
   else if(!freshLive.permission)this.invalidateTab(freshLive.tabId);
   else if(this.valid(freshLive))this.invalidateChangedDocument(freshLive);
  }
  const item=this.pages.get(id);
  if(!item||!liveDocument(item)||!this.valid(freshLive)||freshLive.observedAt<item.observedAt||
     !sameRoute(item,freshLive))return;
  return this.get(id);
 }

 /** A live tab and document can survive pushState; historical navigation
  * additionally requires the exact route that was actually observed. */
 selectForRestoration(id:string,fresh:LiveResource){
  const saved=this.pages.get(id);
  if(!saved?.sourceKey||!fresh.sourceKey||this.clock()-saved.observedAt>MAX_RESTORE_AGE)return;
  return this.select(id,fresh);
 }

 restorationRecord(id:string){
  const page=this.pages.get(id);
  const age=page?this.clock()-page.observedAt:Infinity;
  if(!page||page.status==='invalidated'||age<0||age>MAX_RESTORE_AGE||
     page.classification==='private'||page.classification==='sensitive'||!page.sourceKey)return;
  return this.get(id);
 }

 private invalidateChangedDocument(live:LiveResource){
  for(const item of this.pages.values())if(item.tabId===live.tabId&&item.windowId===live.windowId&&liveDocument(item)&&item.observedAt<=live.observedAt&&
   !sameRoute(item,live))item.status='navigated';
 }

 invalidateTab(tabId:number,status:'closed'|'navigated'|'invalidated'='invalidated') {
  for(const item of this.pages.values())if(item.tabId===tabId&&liveDocument(item))item.status=status;
 }

 invalidateOrigin(origin:string) {
  for(const item of this.pages.values())if(item.origin===origin)item.status='invalidated';
 }

 invalidateLive() {
  for(const item of this.pages.values())if(liveDocument(item))item.status='invalidated';
 }

 markActiveTab(windowId:number,tabId:number){
  for(const item of this.pages.values())if(item.windowId===windowId&&liveDocument(item))
   item.status=item.tabId===tabId?'active':'inactive';
 }

 clear(){this.pages.clear()}
}

const PREFIX='assistant.resources.';
const LOCK='browser-assistant-session-resources';
export const sessionResourceKey=(windowId:number)=>PREFIX+windowId;
const chatStorageKey=(windowId:number)=>'assistant.chat.'+windowId;
const resourceSchema=z.object({
 id:z.string().uuid(),browserSessionId:z.string().uuid(),windowId:z.number().int().nonnegative(),
 tabId:z.number().int().nonnegative(),documentId:z.string().min(1).max(100),
 restoreUrl:z.string().max(450).refine(url=>replayableCatalogUrl(url)===url).optional(),
 title:z.string().min(1).max(95).regex(/^[^\x00-\x1f\x7f]+$/).optional(),
 origin:z.string().max(500).refine(validOrigin),sourceKey:z.string().refine(validSourceKey).optional(),taskIds:z.array(z.string().uuid()).min(1).max(MAX_TASK_LINKS),
 classification:z.enum(['public','unknown']),observedAt:z.number().int().nonnegative(),
 status:z.enum(['active','inactive','navigated','closed','invalidated']),
}).strict();
const snapshotSchema=z.object({chatId:z.string().uuid(),browserSessionId:z.string().uuid(),pages:z.array(resourceSchema).max(MAX_RESOURCES)}).strict();
type Snapshot=z.infer<typeof snapshotSchema>;
type Storage={get(key:string|string[]|null):Promise<Record<string,unknown>>;set(items:Record<string,unknown>):Promise<void>;remove(key:string|string[]):Promise<void>};
type Lock=<T>(fn:()=>Promise<T>)=>Promise<T>;
const lockSession:Lock=async fn=>await navigator.locks.request(LOCK,fn);
function parseSnapshot(raw:unknown,windowId:number,chatId?:string):Snapshot|undefined{
 const parsed=snapshotSchema.safeParse(raw);
 if(!parsed.success||chatId&&parsed.data.chatId!==chatId)return;
 const value=parsed.data;
 if(value.pages.some(p=>p.windowId!==windowId||p.browserSessionId!==value.browserSessionId||p.restoreUrl&&new URL(p.restoreUrl).origin!==p.origin)||
  new Set(value.pages.map(p=>p.id)).size!==value.pages.length)return;
 return value;
}
const chatMatches=(raw:unknown,id:string)=>!!raw&&typeof raw==='object'&&'id' in raw&&raw.id===id;

/** Conversation-local metadata. Only eligible public replay addresses are retained. */
export class SessionResources {
 constructor(private readonly storage:Storage,private readonly lock:Lock=lockSession){}
 async open(windowId:number,chatId:string){
  return this.lock(async()=>{
   const key=sessionResourceKey(windowId),ck=chatStorageKey(windowId);
   const all=await this.storage.get([key,ck]);
   if(!chatMatches(all[ck],chatId))return new BrowserResourceRegistry(crypto.randomUUID());
   let snapshot=parseSnapshot(all[key],windowId,chatId);
   if(!snapshot){snapshot={chatId,browserSessionId:crypto.randomUUID(),pages:[]};await this.storage.set({[key]:snapshot})}
   const registry=new BrowserResourceRegistry(snapshot.browserSessionId);
   registry.restore(snapshot.pages);
   return registry;
  });
 }
 async remember(chatId:string,page:PageResource){
  const parsed=resourceSchema.safeParse(page);
  if(!parsed.success||!liveDocument(page)||page.restoreUrl&&new URL(page.restoreUrl).origin!==page.origin)return;
  await this.lock(async()=>{
   const key=sessionResourceKey(page.windowId),ck=chatStorageKey(page.windowId);
   const all=await this.storage.get([key,ck]),snapshot=parseSnapshot(all[key],page.windowId,chatId);
   if(!snapshot||!chatMatches(all[ck],chatId)||snapshot.browserSessionId!==page.browserSessionId)return;
   const existing=snapshot.pages.find(p=>p.id===page.id);
   if(existing&&(!liveDocument(existing)||!sameRoute(existing,page)||existing.observedAt>page.observedAt))return;
   const tabPages=snapshot.pages.filter(p=>p.tabId===page.tabId);
   // Two panels may independently observe the same route before either
   // persists it. Never give that document a second live historical ID.
   if(tabPages.some(p=>p.id!==page.id&&liveDocument(p)&&sameRoute(p,page)))return;
   // A late panel write cannot roll back a more recently observed route, or
   // resurrect a closed/navigated binding under another resource ID.
   if(tabPages.some(p=>p.observedAt>page.observedAt||
      p.observedAt===page.observedAt&&(!liveDocument(p)||!sameRoute(p,page))))return;
   const pages=snapshot.pages.filter(p=>p.id!==page.id).map(p=>liveDocument(p)&&p.tabId===page.tabId&&
    !sameRoute(p,page)?{...p,status:'navigated' as const}:p);
   pages.push({...parsed.data,restoreUrl:parsed.data.restoreUrl??existing?.restoreUrl,title:parsed.data.title??existing?.title,classification:existing?.classification==='unknown'?'unknown':parsed.data.classification,taskIds:[...new Set([...parsed.data.taskIds,...(existing?.taskIds??[])])].slice(0,MAX_TASK_LINKS)});
   pages.sort((a,b)=>Number(liveDocument(b))-Number(liveDocument(a))||b.observedAt-a.observedAt);
   await this.storage.set({[key]:{...snapshot,pages:pages.slice(0,MAX_RESOURCES)}});
  });
 }
 /** Invalidate metadata only, even while the panel is closed. */
 async invalidate(matches:(page:PageResource)=>boolean,status:'closed'|'navigated'|'invalidated',cutoff=Date.now()){
  await this.lock(async()=>{
   const all=await this.storage.get(null),updates:Record<string,Snapshot>={};
   const affected=(p:PageResource)=>(status==='invalidated'||liveDocument(p)||status==='closed'&&p.status==='navigated')&&p.observedAt<=cutoff&&matches(p);
   for(const [key,raw] of Object.entries(all)){
    if(!key.startsWith(PREFIX))continue;
    const windowId=Number(key.slice(PREFIX.length));
    if(!Number.isSafeInteger(windowId)||windowId<0)continue;
    const snapshot=parseSnapshot(raw,windowId);
    if(!snapshot||!snapshot.pages.some(affected))continue;
    updates[key]={...snapshot,pages:snapshot.pages.map(p=>affected(p)?status==='invalidated'?{...p,status,restoreUrl:undefined,title:undefined}:{...p,status}:p)};
   }
   if(Object.keys(updates).length)await this.storage.set(updates);
  });
 }
 async clear(windowId:number){await this.lock(()=>this.storage.remove(sessionResourceKey(windowId)))}
}
