// Metadata only. Callers must supply a fresh permission-checked observation.
// History is never executable by itself, even in the same browser session.
export type ResourceScope={browserSessionId:string;windowId:number;tabId:number;documentId:string};
export type LiveResource=ResourceScope&{origin:string;permission:boolean;blocked:boolean;observedAt:number;active?:boolean};
export type ResourceClass='public'|'private'|'sensitive'|'unknown';
export type PageResource=ResourceScope&{
 id:string;origin:string;taskIds:string[];classification:ResourceClass;
 observedAt:number;status:'active'|'inactive'|'navigated'|'closed'|'invalidated';
};
const liveDocument=(p:PageResource)=>p.status==='active'||p.status==='inactive';
const MAX_RESOURCES=48;
const MAX_TASK_LINKS=10;
const MAX_LIVE_AGE=30_000;

const validOrigin=(value:string)=>{
 try{const url=new URL(value);return url.protocol==='https:'&&url.origin===value}catch{return false}
};
function sameDocument(a:ResourceScope,b:ResourceScope){
 return a.browserSessionId===b.browserSessionId&&a.windowId===b.windowId&&a.tabId===b.tabId&&a.documentId===b.documentId;
}

export class BrowserResourceRegistry {
 private readonly pages=new Map<string,PageResource>();

 constructor(readonly browserSessionId:string,private readonly clock:()=>number=Date.now){}

 private valid(live:LiveResource) {
  const age=this.clock()-live.observedAt;
  return live.browserSessionId===this.browserSessionId&&live.permission===true&&live.blocked===false&&
   Number.isSafeInteger(live.windowId)&&live.windowId>=0&&Number.isSafeInteger(live.tabId)&&live.tabId>=0&&
   typeof live.documentId==='string'&&live.documentId.length>0&&live.documentId.length<=100&&
   age>=0&&age<=MAX_LIVE_AGE&&validOrigin(live.origin);
 }

 record(live:LiveResource,taskId:string,classification:ResourceClass='unknown'):PageResource|undefined {
  if(!this.valid(live)||!taskId||taskId.length>100)return;
  if([...this.pages.values()].some(p=>liveDocument(p)&&p.tabId===live.tabId&&p.windowId===live.windowId&&p.observedAt>live.observedAt))return;
  this.invalidateChangedDocument(live);
  const previous=[...this.pages.values()].find(p=>liveDocument(p)&&p.origin===live.origin&&sameDocument(p,live));
  // Never downgrade a classification when a second task touches the document.
  const order:readonly ResourceClass[]=['public','unknown','private','sensitive'];
  const classificationToKeep=previous&&order.indexOf(previous.classification)>order.indexOf(classification)?previous.classification:classification;
  const item:PageResource={
   id:previous?.id??crypto.randomUUID(),browserSessionId:this.browserSessionId,windowId:live.windowId,
   tabId:live.tabId,documentId:live.documentId,origin:live.origin,classification:classificationToKeep,
   taskIds:[...new Set([taskId,...(previous?.taskIds??[])])].slice(0,MAX_TASK_LINKS),
   observedAt:live.observedAt,status:live.active===false?'inactive':'active',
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
     !sameDocument(item,freshLive)||item.origin!==freshLive.origin)return;
  return this.get(id);
 }

 private invalidateChangedDocument(live:LiveResource){
  for(const item of this.pages.values())if(item.tabId===live.tabId&&item.windowId===live.windowId&&liveDocument(item)&&item.observedAt<=live.observedAt&&
   (!sameDocument(item,live)||item.origin!==live.origin))item.status='navigated';
 }

 invalidateTab(tabId:number,status:'closed'|'navigated'|'invalidated'='invalidated') {
  for(const item of this.pages.values())if(item.tabId===tabId&&liveDocument(item))item.status=status;
 }

 invalidateOrigin(origin:string) {
  for(const item of this.pages.values())if(item.origin===origin&&liveDocument(item))item.status='invalidated';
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
