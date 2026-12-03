import {z} from 'zod';
import {validateJournalEvent,type JournalEvent,type TaskScope,type Objective,type Receipt,type Link} from './contracts';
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
 objectives:z.array(objective).max(10),receipts:z.array(receipt).max(48)}).strict();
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
export async function rememberSessionRelationship(storage:Storage,windowId:number,scope:TaskScope,event:JournalEvent){
 validateJournalEvent(scope,event);
 const key=sessionRelationshipsKey(windowId),ck=chatKey(windowId);
 const stored=await storage.get([key,ck]);
 if(!sameChat(stored[ck],scope.conversationId))return;
 const all=rows(stored[key],scope.conversationId);
 const prior=all.find(r=>r.taskId===scope.taskId&&r.turnId===scope.turnId);
 // Temporary tasks are currently single-turn. Do not invent cross-turn links.
 if(all.some(r=>r.taskId===scope.taskId&&r.turnId!==scope.turnId))return;
 const current=event.objectives.map(spec=>{
  const old=prior?.objectives.find(o=>o.id===spec.id);
  const active=event.objectiveId===spec.id;
  const revision=active?event.objectiveRevision??1:old?.revision??1;
  const status=active&&event.phase==='verified'&&event.objectiveVerified===true?'verified':
   active&&(event.phase==='uncertain'||event.phase==='dispatching')?'needs_review':
   old?.revision===revision&&old.status==='verified'?'verified':'pending';
  return {...spec,dependsOn:[...spec.dependsOn],revision,status};
 });
 const receipts=prior?.receipts??[];
 const nextReceipts=event.phase==='verified'&&event.objectiveVerified&&event.objectiveId?
  [...receipts.filter(r=>r.actionId!==event.actionId),{actionId:event.actionId,objectiveId:event.objectiveId,
   revision:event.objectiveRevision??1,operation:event.operation,createdAt:Date.now()}].slice(-48):receipts;
 const next=row.parse({...scope,createdAt:prior?.createdAt??Date.now(),objectives:current,receipts:nextReceipts});
 await storage.set({[key]:[...all.filter(r=>r!==prior),next].slice(-24)});
}
export async function sessionRelationshipReader(storage:Storage,windowId:number,conversationId:string):Promise<ContextRelationshipReader>{
 const key=sessionRelationshipsKey(windowId),ck=chatKey(windowId),stored=await storage.get([key,ck]);
 const all=sameChat(stored[ck],conversationId)?rows(stored[key],conversationId):[];
 const link=(r:Row):Link=>({id:r.taskId+':'+r.turnId,taskId:r.taskId,turnId:r.turnId,relation:'originated'});
 const scoped=(scope:TaskScope)=>scope.conversationId===conversationId?all.find(r=>r.taskId===scope.taskId&&r.turnId===scope.turnId):undefined;
 return {
  linksByTurn:async(chatId,turnId)=>chatId===conversationId?all.filter(r=>r.turnId===turnId).map(link):[],
  linksByTask:async scope=>{const r=scoped(scope);return r?[link(r)]:[]},
  listObjectives:async scope=>{
   const r=scoped(scope);if(!r)return [];
   return r.objectives.map(o=>{
    const verified=o.status==='verified'&&r.receipts.some(e=>e.objectiveId===o.id&&e.revision===o.revision);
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
