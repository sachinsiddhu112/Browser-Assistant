import {z} from 'zod';
import {validateJournalEvent,type JournalEvent,type TaskScope,type Objective,type Receipt,type Link,type ObjectiveSpec,type ReadOnlyContinuationRequirement,type ReadOnlyContinuation} from './contracts';
import type {ContextRelationshipReader} from './context-manager';
import {chatKey} from '../working-chat';

export const sessionRelationshipsKey=(windowId:number)=>'assistant.context.relationships.'+windowId;
const id=z.string().uuid();
const objectiveId=z.string().regex(/^o[1-9][0-9]?$/);
const objective=z.object({id:objectiveId,requirement:z.string().regex(/^[a-z_]{2,48}$/),
 dependsOn:z.array(objectiveId).max(10),revision:z.number().int().min(1).max(20),
 status:z.enum(['pending','verified','needs_review'])}).strict();
const receipt=z.object({actionId:z.number().int().min(1).max(48),objectiveId,revision:z.number().int().min(1).max(20),
 operation:z.string().regex(/^[a-z_]{2,35}$/),createdAt:z.number().int().nonnegative()}).strict();
const row=z.object({taskId:id,turnId:id,conversationId:id,createdAt:z.number().int().nonnegative(),
 objectives:z.array(objective).max(10),receipts:z.array(receipt).max(48),lastActionId:z.number().int().min(1).max(48).optional(),continuedFrom:id.optional()}).strict();
const rowsSchema=z.array(row).max(24);
type Row=z.infer<typeof row>;
type Storage={get(key:string|string[]):Promise<Record<string,unknown>>;set(items:Record<string,unknown>):Promise<void>};
function rows(raw:unknown,conversationId:string){
 const checked=rowsSchema.safeParse(raw);
 return checked.success?checked.data.filter(r=>r.conversationId===conversationId):[];
}
const sameChat=(raw:unknown,id:string)=>!!raw&&typeof raw==='object'&&'id' in raw&&raw.id===id;

/** Reference metadata only, written after the mandatory session dispatch ledger
 * validates the event. No commands, arguments, approvals or page content. */
export async function rememberSessionRelationship(storage:Storage,windowId:number,scope:TaskScope,event:JournalEvent,
 continuedFrom?:string,corrected=false){
 validateJournalEvent(scope,event);
 const key=sessionRelationshipsKey(windowId),ck=chatKey(windowId);
 const stored=await storage.get([key,ck]);
 if(!sameChat(stored[ck],scope.conversationId))return;
 const all=rows(stored[key],scope.conversationId);
 const prior=all.find(r=>r.taskId===scope.taskId&&r.turnId===scope.turnId);
 const earlier=all.filter(r=>r.taskId===scope.taskId&&r.turnId!==scope.turnId);
 const origin=continuedFrom&&earlier.at(-1)?.turnId===continuedFrom?earlier.at(-1):undefined;
 if(earlier.length&&(!origin||prior&&prior.continuedFrom!==continuedFrom))return;
 if(continuedFrom&&!origin)return;
 if(origin&&JSON.stringify(origin.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn})))!==JSON.stringify(event.objectives))throw Error('The continued objective graph changed.');
 const previous=prior??origin;
 const oldObjective=prior?.objectives.find(o=>o.id===event.objectiveId);
 const amended=new Set<string>();
 if(corrected&&event.phase==='dispatching'){
  if(!event.objectiveId||!oldObjective||oldObjective.status==='needs_review'||event.objectiveRevision!==oldObjective.revision+1||
     JSON.stringify(prior!.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn})))!==JSON.stringify(event.objectives))
   throw Error('The objective correction no longer matches this turn.');
  amended.add(event.objectiveId);
  for(const spec of event.objectives)if(spec.dependsOn.some(dep=>amended.has(dep)))amended.add(spec.id);
 }
 const current=event.objectives.map(spec=>{
  const old=previous?.objectives.find(o=>o.id===spec.id);
  const active=event.objectiveId===spec.id;
  const revision=active?event.objectiveRevision??1:(old?.revision??1)+Number(amended.has(spec.id));
  const status=active&&event.phase==='verified'&&event.objectiveVerified===true?'verified':
   active&&(event.phase==='uncertain'||event.phase==='dispatching')?'needs_review':
   !active&&amended.has(spec.id)?old?.status==='verified'||old?.status==='needs_review'?'needs_review':'pending':
   old?.revision===revision&&(!active||old.status==='verified')?old.status:'pending';
  return {...spec,dependsOn:[...spec.dependsOn],revision,status};
 });
 const receipts=prior?.receipts??[];
 const nextReceipts=event.phase==='verified'&&event.objectiveVerified&&event.objectiveId?
  [...receipts.filter(r=>r.actionId!==event.actionId),{actionId:event.actionId,objectiveId:event.objectiveId,
   revision:event.objectiveRevision??1,operation:event.operation,createdAt:Date.now()}].slice(-48):receipts;
 const next=row.parse({...scope,createdAt:prior?.createdAt??Date.now(),objectives:current,receipts:nextReceipts,lastActionId:Math.max(previous?.lastActionId??0,event.actionId),...(continuedFrom?{continuedFrom}:{})});
 await storage.set({[key]:[...all.filter(r=>r!==prior),next].slice(-24)});
 return next;
}
export async function sessionRelationshipReader(storage:Storage,windowId:number,conversationId:string):Promise<ContextRelationshipReader>{
 const key=sessionRelationshipsKey(windowId),ck=chatKey(windowId),stored=await storage.get([key,ck]);
 const all=sameChat(stored[ck],conversationId)?rows(stored[key],conversationId):[];
 const link=(r:Row):Link=>({id:r.taskId+':'+r.turnId,taskId:r.taskId,turnId:r.turnId,relation:r.continuedFrom?'continued':'originated'});
 const scoped=(scope:TaskScope)=>scope.conversationId===conversationId?all.find(r=>r.taskId===scope.taskId&&r.turnId===scope.turnId):undefined;
 return {
  linksByTurn:async(chatId,turnId)=>chatId===conversationId?all.filter(r=>r.turnId===turnId).map(link):[],
  linksByTask:async scope=>scoped(scope)?all.filter(r=>r.taskId===scope.taskId).map(link):[],
  listObjectives:async scope=>{
   const r=scoped(scope);if(!r)return [];
   const task=all.filter(x=>x.taskId===r.taskId),latest=task.at(-1)!;
   return latest.objectives.map(o=>{
    const verified=o.status==='verified'&&task.some(x=>x.receipts.some(e=>e.objectiveId===o.id&&e.revision===o.revision));
    return {...o,id:r.taskId+':'+o.id,dependsOn:o.dependsOn.map(d=>r.taskId+':'+d),
     taskId:r.taskId,status:verified?'verified':o.status==='verified'?'needs_review':o.status} satisfies Objective;
   });
  },
  receipts:async taskId=>all.filter(r=>r.taskId===taskId).flatMap(r=>r.receipts.map(e=>({
   id:taskId+':'+e.actionId,actionAttemptId:taskId+':'+e.actionId,taskId,objectiveId:taskId+':'+e.objectiveId,
   objectiveRevision:e.revision,executedInTurnId:r.turnId,operation:e.operation,createdAt:e.createdAt,
  } satisfies Receipt))),
 };
}

/** Select only a previously verified draft and its single dependency-ready pending send.
 * Caller must still verify the live composer, obtain fresh send approval and
 * reserve the DraftContinuations submission token before dispatch. */
export async function sessionSubmissionClaim(storage:Storage,windowId:number,conversationId:string,taskId:string,originalTurnId:string,draftObjectiveId:string){
 const key=sessionRelationshipsKey(windowId),ck=chatKey(windowId),stored=await storage.get([key,ck]);
 if(!sameChat(stored[ck],conversationId))return;
 const task=rows(stored[key],conversationId).filter(r=>r.taskId===taskId);
 const original=task.find(r=>r.turnId===originalTurnId);
 // Only the original active turn can initiate a continuation. An existing
 // continuation (including an interrupted one) cannot be claimed again.
 if(!original||task.length!==1||original.lastActionId===undefined||original.lastActionId>=48||
  original.objectives.some(o=>o.status==='needs_review'))return;
 const verified=original.objectives.filter(o=>o.status==='verified'&&original.receipts.some(r=>r.objectiveId===o.id&&r.revision===o.revision));
 const verifiedIds=new Set(verified.map(o=>o.id));
 const drafts=verified.filter(o=>o.requirement==='draft'&&(draftObjectiveId==='draft'||draftObjectiveId===o.id)&&
  original.receipts.some(r=>r.objectiveId===o.id&&r.operation==='draft'&&r.revision===o.revision));
 const sends=original.objectives.filter(o=>o.requirement==='send_prompt'&&o.status==='pending');
 if(drafts.length!==1||sends.length!==1)return;
 const ancestors=new Set<string>();
 const ready=(o:Row['objectives'][number]):boolean=>o.dependsOn.every(id=>{
  const parent=verified.find(p=>p.id===id);
  if(!parent)return false;
  if(ancestors.has(id))return true;
  ancestors.add(id);return ready(parent);
 });
 if(!ready(sends[0])||!ancestors.has(drafts[0].id))return;
 const objectives:ObjectiveSpec[]=original.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}));
 return {objectives,verifiedObjectiveIds:[...verifiedIds],claim:{actionId:original.lastActionId+1,objectiveId:sends[0].id,objectiveRevision:sends[0].revision}};
}

/** Use only original session receipts: a saved clause cannot grant access
 * to an unrelated task, bypass dependencies or retry an uncertain effect. */
export async function sessionReadClaim(storage:Storage,windowId:number,scope:TaskScope,originalTurnId:string,
 originalObjectiveId:string,requirement:ReadOnlyContinuationRequirement,expectedRevision?:number):Promise<ReadOnlyContinuation|undefined>{
 const key=sessionRelationshipsKey(windowId),ck=chatKey(windowId),stored=await storage.get([key,ck]);
 if(!sameChat(stored[ck],scope.conversationId))return;
 const task=rows(stored[key],scope.conversationId).filter(r=>r.taskId===scope.taskId);
 const prior=task.at(-1);
 if(!prior?.lastActionId||prior.turnId!==originalTurnId||task.some(r=>r.turnId===scope.turnId)||
    task.length>=20||prior.lastActionId>=48||prior.objectives.some(o=>o.status==='needs_review'))return;
 const verified=new Set(prior.objectives.filter(o=>o.status==='verified'&&task.some(turn=>turn.receipts.some(r=>
  r.objectiveId===o.id&&r.revision===o.revision))).map(o=>o.id));
 const proven=(id:string,seen=new Set<string>()):boolean=>{
  const row=prior.objectives.find(o=>o.id===id);
  return !!row&&!seen.has(id)&&verified.has(id)&&row.dependsOn.every(p=>proven(p,new Set(seen).add(id)));
 };
 const target=prior.objectives.find(o=>o.id===originalObjectiveId&&o.requirement===requirement&&o.status==='pending');
 if(!target||expectedRevision!==undefined&&target.revision!==expectedRevision||!target.dependsOn.every(id=>proven(id)))return;
 const objectives=prior.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}));
 return {scope,objectiveId:target.id,objectiveRevision:target.revision,requirement,objectives,
  verifiedObjectiveIds:[...verified].filter(id=>proven(id)),previousActionId:prior.lastActionId};
}
