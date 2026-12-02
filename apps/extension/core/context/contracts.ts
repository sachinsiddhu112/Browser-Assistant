export const JOURNAL_VERSION=2;
export const HISTORY_KEY='assistant.context.durableHistory';
export const DAY=86_400_000;
export const RETENTION_DAYS=30;
export const MAX_TASKS=160;
export const MAX_ACTIONS=48;

export type ActionIdentity={taskId:string;actionId:number;objectiveId?:string;operation:string};
export type TaskStatus='running'|'completed'|'partial'|'blocked'|'uncertain'|'awaiting_clarification'|'cancelled';
export type ObjectiveSpec={id:string;requirement:string;dependsOn:readonly string[]};
export type JournalEvent=ActionIdentity&{objectives:readonly ObjectiveSpec[];objectiveVerified?:true;phase:'dispatching'|'not_dispatched'|'verified'|'uncertain'};
export type TaskScope={taskId:string;conversationId:string;turnId:string};
export type AttemptStatus=JournalEvent['phase']|'prepared';

export type Conversation={id:string;mode:'durable';schemaVersion:typeof JOURNAL_VERSION;createdAt:number;updatedAt:number};
export type Turn={id:string;conversationId:string;createdAt:number};
export type Link={id:string;turnId:string;taskId:string;relation:'originated'};
export type Task={id:string;conversationId:string;originTurnId:string;status:TaskStatus;createdAt:number;updatedAt:number};
export type Objective={id:string;taskId:string;requirement:string;dependsOn:readonly string[];revision:1;status:'pending'|'verified'};
export type Attempt={id:string;objectiveId:string;taskId:string;executedInTurnId:string;operation:string;status:AttemptStatus;createdAt:number;dispatchedAt?:number};
export type PendingAttempt=Attempt&{status:'prepared'|'dispatching'|'uncertain'};
export type Receipt={id:string;actionAttemptId:string;objectiveId:string;taskId:string;executedInTurnId:string;operation:string;createdAt:number};

export interface ContextJournal {
 begin(scope:TaskScope):Promise<void>;
 record(scope:TaskScope,event:JournalEvent):Promise<void>;
 finish(scope:TaskScope,status:TaskStatus):Promise<void>;
 recent(conversationId:string):Promise<Task[]>;
 receipts(taskId:string):Promise<Receipt[]>;
 /** Historical metadata only; not enough to replay or reconstruct an executable target. */
 pendingAttempts(scope:TaskScope):Promise<PendingAttempt[]>;
 /** Preserve that a dispatched attempt may already have had an effect. Never creates receipts. */
 markInterrupted(scope:TaskScope,attemptId:string):Promise<void>;
 removeConversation(conversationId:string):Promise<void>;
 clear():Promise<void>;
}

export const attemptIdentity=(taskId:string,actionId:number)=>taskId+':'+actionId;
export function canTransition(from:AttemptStatus,to:JournalEvent['phase']){
 return from==='prepared'&&to==='dispatching'||from==='dispatching'&&to!=='dispatching';
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validId=(v:string)=>uuid.test(v);
export function validateJournalEvent(scope:TaskScope,event:JournalEvent){
 if(event.taskId!==scope.taskId||!Number.isInteger(event.actionId)||event.actionId<1||event.actionId>MAX_ACTIONS||
 !/^[a-z_]{2,35}$/.test(event.operation)||event.objectives.length>10||
 !['dispatching','not_dispatched','verified','uncertain'].includes(event.phase))throw new Error('Invalid action journal event.');
 const seen=new Set<string>();
 for(const o of event.objectives){
  if(!/^o[1-9][0-9]?$/.test(o.id)||seen.has(o.id)||!/^[a-z_]{2,48}$/.test(o.requirement)||
   o.dependsOn.some(d=>!seen.has(d))||new Set(o.dependsOn).size!==o.dependsOn.length)throw new Error('Invalid journal objective graph.');
  seen.add(o.id);
 }
 if(event.objectiveId&&!seen.has(event.objectiveId))throw new Error('Invalid journal objective reference.');
}
export function taskCanExpire(status:TaskStatus){
 return status==='completed'||status==='cancelled';
}
export const pendingAttempt=(row:Attempt):row is PendingAttempt=>
 row.status==='prepared'||row.status==='dispatching'||row.status==='uncertain';
