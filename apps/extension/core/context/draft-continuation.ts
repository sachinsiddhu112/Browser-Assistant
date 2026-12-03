export type DraftStatus='prepared'|'dispatching'|'verified'|'uncertain'|'submission_pending'|'submission_uncertain';
export type DraftTarget={taskId:string;objectiveId:string;turnId?:string;tabId:number;url:string;documentId:string;observationId:string;element:string};
export type DraftRecord=DraftTarget&{
 id:string;text:string;fingerprint:string;preWrite:'empty_required';status:DraftStatus;expiresAt:number;
 submission?:{observationId:string;element:string};checks:number;
};
type Storage={
 get(key:string):Promise<Record<string,unknown>>;
 set(items:Record<string,unknown>):Promise<void>;
 remove(key:string):Promise<void>;
};
type Lock=<T>(name:string,fn:()=>Promise<T>)=>Promise<T>;
const TTL=15*60_000;
const token= /^[a-z0-9][a-z0-9._:-]{0,119}$/i;
const element=/^e[1-9]\d?$/;
const statuses=new Set<DraftStatus>(['prepared','dispatching','verified','uncertain','submission_pending','submission_uncertain']);
const credential=/\b(?:password|passcode|otp|access token|api key|credit card|cvv|private key)\b/i;

const browserLock:Lock=async(name,fn)=>{
 if(!globalThis.navigator?.locks)throw new Error('Draft continuation storage is unavailable.');
 return navigator.locks.request(name,fn);
};
function safeText(text:string){
 return typeof text==='string'&&text.trim()&&text.length<=800&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)&&!credential.test(text);
}
function validTarget(target:DraftTarget){
 try{
  const u=new URL(target.url);
  return u.protocol==='https:'&&!u.username&&!u.password&&target.url.length<=2200&&Number.isInteger(target.tabId)&&target.tabId>=0&&
   [target.taskId,target.objectiveId,target.documentId,target.observationId,...(target.turnId===undefined?[]:[target.turnId])].every(x=>typeof x==='string'&&token.test(x))&&
   typeof target.element==='string'&&element.test(target.element);
 }catch{return false}
}
async function digest(value:string){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
}
export function classifyDraftFollowup(goal:string):'submit'|'check_submission'|null{
 const input=goal.trim().replace(/[.!?]+$/,'').trim().replace(/\s+/g,' ');
 if(/^(?:please )?(?:check|verify|confirm) whether (?:my|the) prompt (?:was|has been) sent$/i.test(input))return 'check_submission';
 if(/^(?:(?:ok(?:ay)?|yes)[, ]+)?(?:please )?(?:can you |could you )?(?:check|verify|recheck|confirm) (?:the |my )?(?:(?:original|previous) )?(?:prompt )?submission$/i.test(input))return 'check_submission';
 if(/^(?:(?:ok(?:ay)?|yes)[, ]+)?(?:please )?(?:now )?(?:please )?(?:(?:send|submit) (?:it|(?:this|that|the|my) (?:draft|prompt))(?: now)?|(?:hit|click|press) (?:the )?(?:send(?: button)?|button to (?:generate|send|submit) (?:the|this|that) (?:post|prompt|draft|response))|generate (?:the|this|that) (?:post|response))$/i.test(input))return 'submit';
 return null;
}

/** Store only in chrome.storage.session, never in a durable context repository.
 * An interrupted pending transition is a possible side effect, not permission to retry. */
export class DraftContinuations{
 constructor(private readonly storage:Storage,private readonly lock:Lock=browserLock,private readonly now=()=>Date.now()){}
 private key(scope:string){
  if(!token.test(scope))throw new Error('Invalid draft scope.');
  return 'ba-draft-session:'+scope;
 }
 private async loadKey(key:string){
  const raw=(await this.storage.get(key))[key] as DraftRecord|undefined;
  if(!raw)return null;
  if(!validTarget(raw)||typeof raw.id!=='string'||!token.test(raw.id)||!safeText(raw.text)||!statuses.has(raw.status)||
   !Number.isSafeInteger(raw.expiresAt)||raw.expiresAt<=this.now()||!Number.isInteger(raw.checks)||raw.checks<0||raw.checks>3||
   raw.preWrite!=='empty_required'||raw.fingerprint!==await digest(raw.id+'\0'+raw.text)||
   ((raw.status==='submission_pending'||raw.status==='submission_uncertain')&&
    (!raw.submission||typeof raw.submission.observationId!=='string'||!token.test(raw.submission.observationId)||
      typeof raw.submission.element!=='string'||!element.test(raw.submission.element)))){
   await this.storage.remove(key);return null;
  }
  return {taskId:raw.taskId,objectiveId:raw.objectiveId,turnId:raw.turnId,tabId:raw.tabId,url:raw.url,documentId:raw.documentId,
   observationId:raw.observationId,element:raw.element,id:raw.id,text:raw.text,fingerprint:raw.fingerprint,
   preWrite:raw.preWrite,status:raw.status,expiresAt:raw.expiresAt,checks:raw.checks,
   ...((raw.status==='submission_pending'||raw.status==='submission_uncertain')&&raw.submission?
    {submission:{observationId:raw.submission.observationId,element:raw.submission.element}}:{})};
 }
 async load(scope:string){const key=this.key(scope);return this.lock(key,()=>this.loadKey(key))}
 async prepare(scope:string,target:DraftTarget&{text:string}){
  if(!validTarget(target)||!safeText(target.text))throw new Error('The draft cannot be stored safely.');
  const key=this.key(scope);
  return this.lock(key,async()=>{
   if(await this.loadKey(key))return null;
   const id=crypto.randomUUID(),text=target.text.replace(/\r\n?/g,'\n');
   const record:DraftRecord={taskId:target.taskId,objectiveId:target.objectiveId,turnId:target.turnId,tabId:target.tabId,url:target.url,
    documentId:target.documentId,observationId:target.observationId,element:target.element,id,text,fingerprint:await digest(id+'\0'+text),
    preWrite:'empty_required',status:'prepared',expiresAt:this.now()+TTL,checks:0};
   await this.storage.set({[key]:record});return record;
  });
 }
 private async update(scope:string,id:string,allowed:DraftStatus[],transform:(r:DraftRecord)=>DraftRecord|null){
  const key=this.key(scope);
  return this.lock(key,async()=>{
   const record=await this.loadKey(key);
   if(!record||record.id!==id||!allowed.includes(record.status))return null;
   const next=transform(record);
   if(next)await this.storage.set({[key]:next});else await this.storage.remove(key);
   return next??record;
  });
 }
 markDispatching(scope:string,id:string){return this.update(scope,id,['prepared'],r=>({...r,status:'dispatching'}))}
 markVerified(scope:string,id:string){return this.update(scope,id,['dispatching','uncertain'],r=>({...r,status:'verified'}))}
 markUncertain(scope:string,id:string){return this.update(scope,id,['dispatching'],r=>({...r,status:'uncertain'}))}
 discard(scope:string,id:string){return this.update(scope,id,['prepared','verified'],()=>null)}
 /** Only call after a known pre-mutation result from the isolated executor. */
 abortWriteBeforeMutation(scope:string,id:string){return this.update(scope,id,['dispatching'],()=>null)}
 claimSubmission(scope:string,id:string,submission:NonNullable<DraftRecord['submission']>){
  if(typeof submission.observationId!=='string'||!token.test(submission.observationId)||typeof submission.element!=='string'||!element.test(submission.element))
   throw new Error('Invalid submission binding.');
  return this.update(scope,id,['verified'],r=>({...r,status:'submission_pending',submission:{observationId:submission.observationId,element:submission.element}}));
 }
 settleSubmission(scope:string,id:string,status:'verified'|'uncertain'|'not_dispatched'){
  return this.update(scope,id,status==='not_dispatched'?['submission_pending']:['submission_pending','submission_uncertain'],
   r=>status==='verified'?null:status==='not_dispatched'?{...r,status:'verified',submission:undefined}:{...r,status:'submission_uncertain'});
 }
 reserveCheck(scope:string,id:string){
  const key=this.key(scope);
  return this.lock(key,async()=>{
   const r=await this.loadKey(key);
   if(!r||r.id!==id||!['submission_pending','submission_uncertain'].includes(r.status)||r.checks>=3)return null;
   const next:DraftRecord={...r,status:'submission_uncertain',checks:r.checks+1};await this.storage.set({[key]:next});return next;
  });
 }
 clear(scope:string){const key=this.key(scope);return this.lock(key,()=>this.storage.remove(key))}
}
