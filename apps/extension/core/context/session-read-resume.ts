import {z} from 'zod';
import {contextText} from '../working-chat';
import {followsPinnedRead,purePinnedRead,readOnlyContinuationObjective,type ReadOnlySelection} from './read-only-continuation';
import {objectiveInputs,type BoundObjective} from '../agent/objective-authority';
import {validateObjectiveSpecs,type ObjectiveSpec,type ReadOnlyContinuation} from './contracts';
import type {Diagnostic} from '../agent/diagnostics';
import {outcomeReport,type TaskOutcomeReport} from '../agent/outcomes';

export const sessionReadResumeKey=(windowId:number)=>'assistant.context.readResume.'+windowId;
const lifetime=15*60*1000;
const readSchema=z.object({
 objectiveId:z.string().regex(/^o[1-9][0-9]?$/),requirement:z.enum(['summarize_page','list_items']),
 objectiveRevision:z.number().int().min(1).max(20).optional(),
 independentAfter:z.string().regex(/^o[1-9][0-9]?$/).optional(),
 command:z.string().min(1).max(300),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const checkpointSchema=readSchema.extend({
 taskId:z.string().uuid(),conversationId:z.string().uuid(),turnId:z.string().uuid(),
 savedAt:z.number().int().nonnegative(),durable:z.boolean(),
 corrected:z.literal(true).optional(),journalTurnId:z.string().uuid().optional(),
 receiptTurnId:z.string().uuid().optional(),
 next:readSchema.optional(),
 following:z.array(readSchema).min(1).max(8).optional(),
}).strict();
export type SessionReadCheckpoint=z.infer<typeof checkpointSchema>;

export const correctedResumeCommand=(goal:string)=>
 /^(?:please\s+)?use the corrected result and continue(?: without opening another tab)?[.!?]*$/i.test(goal.trim());

export function readResumeCommand(goal:string){
 return correctedResumeCommand(goal)||
  /^(?:please\s+)?(?:continue|resume) (?:the unfinished task|the remaining objectives|from where you stopped|where you left off)(?: without opening another tab)?[.!?]*$/i.test(goal.trim())||
  /^(?:please\s+)?(?:finish the remaining objectives|retry only the failed step)(?: without opening another tab)?[.!?]*$/i.test(goal.trim());
}

/** One explicit retry of an effect-free current-document lookup. Do not
 * roll expiry forward, or re-arm lists/section traversal that can mutate a
 * viewport or navigate. Only the chat witness advances; receipts stay put. */
export function rearmEmptyRead(row:SessionReadCheckpoint,turnId:string,request:BoundObjective){
 if(row.receiptTurnId||request.authority.kind!=='page_discovery'||row.requirement!==request.requirement||
  eligibleReadClause(request)?.command!==row.command)return;
 const {journalTurnId:_,...original}=row;
 return checkpointSchema.parse({...original,receiptTurnId:row.turnId,turnId});
}

const sameVerifiedPageInput=(current:BoundObjective,next:BoundObjective)=>{
 const a=objectiveInputs(current),b=objectiveInputs(next);
 const ref=a[0],other=b[0];
 return a.length===1&&b.length===1&&ref.outputKey==='page'&&other.outputKey==='page'&&
  ref.objectiveId===other.objectiveId&&ref.revision===other.revision&&
  current.dependsOn.length===1&&current.dependsOn[0]===ref.objectiveId&&
  next.dependsOn.length===1&&next.dependsOn[0]===ref.objectiveId;
};

/** Pin an adjacent, effect-free read on the original document. An explicitly
 * separate sibling can share the exact verified page, never an earlier read's
 * data, a summary that can traverse links, or a list that can scroll. */
export function eligibleReadSuccessor(graph:readonly BoundObjective[],current:BoundObjective){
 if(!purePinnedRead(current))return;
 const index=graph.findIndex(row=>row.id===current.id);
 if(index<0)return;
 const next=graph[index+1];
 if(!next||!purePinnedRead(next))return;
 const dependent=graph.filter(row=>row.dependsOn.includes(current.id));
 const ordered=dependent.length===1&&dependent[0]===next&&next.dependsOn.length===1&&followsPinnedRead(current,next);
 const independent=next.independentReadAfter===current.id&&sameVerifiedPageInput(current,next);
 if(!ordered&&!independent)return;
 const isolated=eligibleReadClause(next);
 return isolated?{objective:next,isolated,...(independent?{independentAfter:current.id}:{})}:undefined;
}

/** Freeze at most nine adjacent read successors (the ten-objective graph limit). Each
 * later step remains unusable until its own predecessor has been verified. */
export function eligibleReadSuccessors(graph:readonly BoundObjective[],current:BoundObjective){
 const successors:NonNullable<ReturnType<typeof eligibleReadSuccessor>>[]=[];
 const seen=new Set([current.id]);
 for(let i=0;i<9;i++){
  const next=eligibleReadSuccessor(graph,current);
  if(!next||seen.has(next.objective.id))break;
  seen.add(next.objective.id);
  successors.push(next);
  current=next.objective;
 }
 return successors;
}

type ReadPin=z.infer<typeof readSchema>;
/** Reconcile the original ordered graph with real receipt-backed progress.
 * A verified sibling need not be read twice; an unverified prerequisite
 * or a substituted graph position cannot be skipped. */
export function nextReadSuccessor(row:SessionReadCheckpoint,objectives:readonly ObjectiveSpec[],verified:readonly string[]){
 try{validateObjectiveSpecs(objectives)}catch{return}
 const current=objectives.find(step=>step.id===row.objectiveId);
 if(!current||current.requirement!==row.requirement)return;
 const verifiedIds=new Set([...verified,row.objectiveId]);
 const verifiedChain=(id:string):boolean=>{
  const step=objectives.find(objective=>objective.id===id);
  return !!step&&verifiedIds.has(id)&&step.dependsOn.every(verifiedChain);
 };
 if(!verifiedChain(current.id))return;
 let previous=current;
 const queued=row.next?[row.next,...(row.following??[])]:[];
 for(const [index,pin] of queued.entries()){
  const next=objectives[objectives.indexOf(previous)+1];
  if(!next||next.id!==pin.objectiveId||next.requirement!==pin.requirement||next.dependsOn.length!==1||
    (pin.independentAfter?
     pin.independentAfter!==previous.id||previous.dependsOn.length!==1||next.dependsOn[0]!==previous.dependsOn[0]:
     next.dependsOn[0]!==previous.id)||!next.dependsOn.every(verifiedChain))return;
  if(!verifiedIds.has(pin.objectiveId))return {next:pin,following:queued.slice(index+1)};
  previous=next;
 }
}

export function promoteReadSuccessor(row:SessionReadCheckpoint,turnId:string,verifiedObjectiveId:string,verifiedFingerprint:string,
 selection?:{next:ReadPin;following:ReadPin[]}){
 const queue=[...(row.next?[row.next]:[]),...(row.following??[])];
 const {next,following=[]}=selection??row;
 // A selected successor is a suffix of the exact stored queue, not a
 // caller-supplied replacement instruction or fingerprint.
 if(selection){
  const index=queue.findIndex(pin=>pin.objectiveId===selection.next.objectiveId);
  const samePin=(a:ReadPin,b:ReadPin)=>a.objectiveId===b.objectiveId&&a.requirement===b.requirement&&
   a.command===b.command&&a.fingerprint===b.fingerprint&&a.objectiveRevision===b.objectiveRevision&&a.independentAfter===b.independentAfter;
  if(index<0||!samePin(queue[index],selection.next)||following.length!==queue.length-index-1||
    following.some((pin,i)=>!samePin(queue[index+1+i],pin)))return;
 }
 if(!next||row.objectiveId!==verifiedObjectiveId||next.objectiveId===verifiedObjectiveId||
    next.independentAfter&&!selection||verifiedFingerprint!==next.fingerprint||
    !validatedReadPin(next,true))return;
 const {independentAfter:_,...promoted}=next;
 return checkpointSchema.parse({...promoted,taskId:row.taskId,conversationId:row.conversationId,turnId,
  savedAt:row.savedAt,durable:row.durable,...(row.corrected?{corrected:row.corrected}:{}),
  ...(following.length?{next:following[0]}:{}),...(following.length>1?{following:following.slice(1)}:{})});
}

/** A short local copy of the exact already-authorized isolated read clause.
 * Do not retain masked content, effects, full commands, URLs or document IDs. */
export function eligibleReadClause(objective:BoundObjective){
 const authored=objective.source.trim();
 const source=objective.independentReadAfter?authored.replace(/^separately(?:,\s*|\s+)/i,''):authored;
 if(source.length>300||contextText(source)!==source||/https?:|\b(?:gmail|inbox|private|confidential)\b/i.test(source)||
   (objective.requirement!=='list_items'&&objective.requirement!=='summarize_page'))return;
 const isolated=readOnlyContinuationObjective(source,objective.requirement);
 if(!isolated||JSON.stringify(isolated.authority)!==JSON.stringify(objective.authority))return;
 return {command:source,requirement:objective.requirement};
}

// Reapply the same local clause/privacy gate used at checkpoint creation.
// A restored pin is not independently entitled to bypass the gate.
function validatedReadPin(pin:ReadPin,pureOnly=false){
 const objective=readOnlyContinuationObjective(pin.command,pin.requirement);
 return !!objective&&(!pureOnly||purePinnedRead(objective))&&eligibleReadClause(objective)?.command===pin.command;
}

export function readResumeCheckpoint(raw:unknown,scope:{conversationId?:string;turnId?:string;durable:boolean},now=Date.now()){
 const checked=checkpointSchema.safeParse(raw);
 if(!checked.success)return;
 const row=checked.data;
 const queue=[...(row.next?[row.next]:[]),...(row.following??[])];
 const ids=new Set([row.objectiveId,...queue.map(step=>step.objectiveId)]);
 if(row.independentAfter||row.journalTurnId&&(!row.durable||!row.corrected)||row.following&&!row.next||ids.size!==queue.length+1||
  queue.some((step,index)=>step.independentAfter&&step.independentAfter!==(queue[index-1]?.objectiveId??row.objectiveId)))return;
 if(scope.conversationId!==row.conversationId||scope.turnId!==row.turnId||scope.durable!==row.durable||
   row.savedAt>now||now-row.savedAt>lifetime||!validatedReadPin(row)||
   queue.some(step=>!validatedReadPin(step,true)))return;
 const selection:ReadOnlySelection={taskId:row.taskId,requirement:row.requirement};
 return {row,selection};
}

const isolatedReadId='o1';
export function originalReadObjective(claim:ReadOnlyContinuation){
 return {objectiveId:claim.objectiveId,objectiveRevision:claim.objectiveRevision};
}

/** The isolated executor uses one local slot. Export only the original
 * receipt-backed task identity, never claiming all saved steps from that slot. */
export function resumedReadDiagnostic(event:Diagnostic,claim:ReadOnlyContinuation):Diagnostic{
 if(event.taskId!==claim.scope.taskId||
    event.objectiveId!==isolatedReadId&&!(event.objectiveId===undefined&&event.stage==='completion'))return event;
 const workRemains=claim.objectives.length>claim.verifiedObjectiveIds.length+1;
 return {...event,...originalReadObjective(claim),
  ...(workRemains&&event.terminalReason==='verified'?{terminalReason:'partial' as const}:{})};
}

export function resumedReadOutcome(report:TaskOutcomeReport,claim:ReadOnlyContinuation):TaskOutcomeReport{
 const [row]=report.objectives;
 if(report.objectives.length!==1||row.id!==isolatedReadId)return report;
 const revision=claim.objectiveRevision,evidence=row.evidence;
 if(evidence?.kind==='read'&&evidence.revision!==row.revision)
  return outcomeReport([{...row,id:claim.objectiveId,revision,status:'invalidated',code:'DEPENDENCY_INVALIDATED',evidence:undefined}]);
 return {...report,objectives:[{...row,id:claim.objectiveId,revision,
  ...(evidence?.kind==='read'?{evidence:{...evidence,revision}}:{})}]};
}
