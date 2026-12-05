export const JOURNAL_VERSION=3;
export const HISTORY_KEY='assistant.context.durableHistory';
export const DAY=86_400_000;
export const RETENTION_DAYS=30;
export const MAX_TASKS=160;
export const MAX_ACTIONS=48;
export const MAX_GRAPH_REVISIONS=20;
export const MAX_TASK_TURNS=32;
export const MAX_INTERRUPTED_TASKS=12;

export type ActionIdentity={taskId:string;actionId:number;objectiveId?:string;operation:string};
export type TaskStatus='running'|'completed'|'partial'|'blocked'|'uncertain'|'awaiting_clarification'|'cancelled';
export type ObjectiveSpec={id:string;requirement:string;dependsOn:readonly string[]};
export type JournalEvent=ActionIdentity&{objectives:readonly ObjectiveSpec[];objectiveRevision?:number;objectiveVerified?:true;reverses?:string;phase:'dispatching'|'not_dispatched'|'verified'|'uncertain'};
export type TaskScope={taskId:string;conversationId:string;turnId:string};
export type AttemptStatus=JournalEvent['phase']|'prepared';

export type Conversation={id:string;mode:'durable';schemaVersion:typeof JOURNAL_VERSION;createdAt:number;updatedAt:number};
export type Turn={id:string;conversationId:string;createdAt:number};
export type TurnTaskRelation='originated'|'continued'|'corrected'|'clarified'|'undo_requested'|'referenced'|'reported';
export type Link={id:string;turnId:string;taskId:string;relation:TurnTaskRelation};
export type Task={id:string;conversationId:string;originTurnId:string;activeTurnId:string;revision:number;summaryClaim?:{objectiveId:string;objectiveRevision:number};readOnlyClaim?:ReadOnlyContinuationCandidate;submissionClaim?:SubmissionClaim;status:TaskStatus;createdAt:number;updatedAt:number};
export type Objective={id:string;taskId:string;requirement:string;dependsOn:readonly string[];revision:number;status:'pending'|'verified'|'needs_review'|'retired';sourceTurnId?:string;readFingerprint?:string;readRestart?:ReadRestartProof};
export type Attempt={id:string;objectiveId:string;objectiveRevision?:number;taskId:string;executedInTurnId:string;operation:string;status:AttemptStatus;createdAt:number;dispatchedAt?:number;reverses?:string};
export type PendingAttempt=Attempt&{status:'prepared'|'dispatching'|'uncertain'};
export type Receipt={id:string;actionAttemptId:string;objectiveId:string;objectiveRevision?:number;taskId:string;executedInTurnId:string;operation:string;createdAt:number;reverses?:string};

export type ObjectiveRevision=Objective&{objectiveId:string;taskRevision:number;createdAt:number};
export type ObjectiveCorrection={expectedRevision:number;objectives:readonly ObjectiveSpec[];changedObjectiveIds?:readonly string[]};
export type ReadRestartProof={epoch:string;fingerprint:string};
export type ReadIntentProof={fingerprint:string;restart?:ReadRestartProof};
export type ReadOnlyContinuationRequirement='summarize_page'|'list_items';
export const readOnlyContinuationOperations={summarize_page:'page_summary',list_items:'list_items'} as const;
export type SubmissionClaim={objectiveId:string;objectiveRevision:number;actionId:number};
export type SubmissionContinuation={scope:TaskScope;claim:SubmissionClaim;objectives:ObjectiveSpec[]};
export type ReadOnlyContinuationCandidate={objectiveId:string;objectiveRevision:number;requirement:ReadOnlyContinuationRequirement};
export type SavedReadPin=Pick<ReadOnlyContinuationCandidate,'objectiveId'|'objectiveRevision'>&{
 conversationId:string;activeTurnId:string;
};
export type ReadOnlyContinuation=ReadOnlyContinuationCandidate&{
 scope:TaskScope;objectives:ObjectiveSpec[];verifiedObjectiveIds:string[];previousActionId:number;
};
export type InterruptedTaskSummary={
 taskId:string;conversationId:string;updatedAt:number;status:Extract<TaskStatus,'running'|'uncertain'|'blocked'|'partial'|'awaiting_clarification'>;pendingCount:number;receiptCount:number;
 readOnlyContinuation?:(ReadOnlyContinuationCandidate&Pick<SavedReadPin,'activeTurnId'>);
 objectiveSummaries:Pick<Objective,'id'|'requirement'|'status'|'revision'>[];
 receiptSummaries:Pick<Receipt,'operation'|'objectiveId'|'objectiveRevision'|'createdAt'>[];
 pendingAttempts:Pick<PendingAttempt,'operation'|'objectiveId'|'objectiveRevision'|'status'|'createdAt'>[];
};

export interface ContextJournal {
 begin(scope:TaskScope):Promise<void>;
 record(scope:TaskScope,event:JournalEvent):Promise<void>;
 /** Persist only structural initial intent, before any dispatch. */
 stageObjectives(scope:TaskScope,specs:readonly ObjectiveSpec[]):Promise<void>;
 /** Bind a pending read to its validated criteria and observed document, without retaining raw content. */
 bindReadOnlyIntent(scope:TaskScope,objectiveId:string,proof:ReadIntentProof|string):Promise<void>;
 /** A matching current read and fresh document are required; unbound historical rows are ineligible. */
 beginReadOnlyContinuation(taskId:string,newTurnId:string,requirement:ReadOnlyContinuationRequirement,proof:ReadIntentProof|string,saved?:SavedReadPin):Promise<ReadOnlyContinuation>;
 /** Claim one previously staged send after fresh local approval. Creates a new turn link on the same task. */
 beginSubmissionContinuation(scope:TaskScope,originalTurnId:string,draftObjectiveId:string):Promise<SubmissionContinuation>;
 /** Links a known conversation turn; references/reports do not move active execution authority. */
 linkTurn(scope:TaskScope,relation:Exclude<TurnTaskRelation,'originated'>):Promise<void>;
 /** Atomically replace unfinished graph intent; dependent verified evidence requires explicit review. */
 reviseObjectives(scope:TaskScope,correction:ObjectiveCorrection):Promise<{revision:number;objectives:Objective[]}>;
 listObjectives(scope:TaskScope):Promise<Objective[]>;
 objectiveHistory(scope:TaskScope,localObjectiveId:string):Promise<ObjectiveRevision[]>;
 linksByTask(scope:TaskScope):Promise<Link[]>;
 linksByTurn(conversationId:string,turnId:string):Promise<Link[]>;
 recentInterrupted(limit?:number):Promise<InterruptedTaskSummary[]>;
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
export const validReadFingerprint=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
export function validateReadIntentProof(value:ReadIntentProof|string):ReadIntentProof|undefined{
 const proof=typeof value==='string'?{fingerprint:value}:value;
 if(!proof||!validReadFingerprint(proof.fingerprint)||proof.restart&&
  (!validReadFingerprint(proof.restart.epoch)||!validReadFingerprint(proof.restart.fingerprint)))return;
 return {fingerprint:proof.fingerprint,...(proof.restart?{restart:{
  epoch:proof.restart.epoch,fingerprint:proof.restart.fingerprint,
 }}:{})};
}
export function matchesReadIntent(row:Pick<Objective,'readFingerprint'|'readRestart'>,proof:ReadIntentProof){
 if(row.readFingerprint===proof.fingerprint)return true;
 const original=row.readRestart,current=proof.restart;
 // Never treat a different tab or same-URL reload in the original session as the original document.
 return Boolean(original&&current&&original.epoch!==current.epoch&&original.fingerprint===current.fingerprint);
}
export const validObjectiveId=(id:string)=>/^o[1-9][0-9]?$/.test(id);
export function validateObjectiveSpecs(objectives:readonly ObjectiveSpec[]){
 if(objectives.length>10)throw new Error('Invalid journal objective graph.');
 const seen=new Set<string>();
 for(const o of objectives){
  if(!validObjectiveId(o.id)||seen.has(o.id)||!/^[a-z_]{2,48}$/.test(o.requirement)||
   o.dependsOn.some(d=>!seen.has(d))||new Set(o.dependsOn).size!==o.dependsOn.length)throw new Error('Invalid journal objective graph.');
  seen.add(o.id);
 }
 return seen;
}
export const MEDIA_NAVIGATION_OPERATION='media_navigation';
export const ZOOM_SETTINGS_OPERATION='tab_zoom_settings';
export const SECTION_LINK_OPERATION='section_link_open';
export const MAX_SECTION_LINKS=2;
export function validateJournalEvent(scope:TaskScope,event:JournalEvent){
 if(event.taskId!==scope.taskId||!Number.isInteger(event.actionId)||event.actionId<1||event.actionId>MAX_ACTIONS||
 !/^[a-z_]{2,35}$/.test(event.operation)||
 (event.reverses!==undefined&&(event.operation!=='undo_tab'||!event.objectiveId||
  !/^[a-f0-9-]{36}:[1-9][0-9]?$/.test(event.reverses)))||
 (event.objectiveRevision!==undefined&&(!Number.isInteger(event.objectiveRevision)||event.objectiveRevision<1||event.objectiveRevision>MAX_GRAPH_REVISIONS))||
 !['dispatching','not_dispatched','verified','uncertain'].includes(event.phase))throw new Error('Invalid action journal event.');
 const seen=validateObjectiveSpecs(event.objectives);
 if(event.objectiveId&&!seen.has(event.objectiveId))throw new Error('Invalid journal objective reference.');
 if(event.operation===MEDIA_NAVIGATION_OPERATION&&(!event.objectiveId||event.objectiveVerified||
  event.objectives.find(o=>o.id===event.objectiveId)?.requirement!=='play_media'))throw new Error('Invalid media navigation journal scope.');
 if(event.operation===ZOOM_SETTINGS_OPERATION&&(!event.objectiveId||event.objectiveVerified||
  event.objectives.find(o=>o.id===event.objectiveId)?.requirement!=='tab'))throw new Error('Invalid zoom setup journal scope.');
 if(event.operation===SECTION_LINK_OPERATION&&(!event.objectiveId||event.objectiveVerified||
  event.objectives.find(o=>o.id===event.objectiveId)?.requirement!=='summarize_page'))throw new Error('Invalid section navigation journal scope.');
}
export function taskCanExpire(status:TaskStatus){
 return status==='completed'||status==='cancelled';
}
export const pendingAttempt=(row:Attempt):row is PendingAttempt=>
 row.status==='prepared'||row.status==='dispatching'||row.status==='uncertain';
