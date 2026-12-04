import {z} from 'zod';
import {contextText} from '../working-chat';
import {readOnlyContinuationObjective,type ReadOnlySelection} from './read-only-continuation';
import {type BoundObjective} from '../agent/objective-authority';

export const sessionReadResumeKey=(windowId:number)=>'assistant.context.readResume.'+windowId;
const lifetime=15*60*1000;
const readSchema=z.object({
 objectiveId:z.string().regex(/^o[1-9][0-9]?$/),requirement:z.enum(['summarize_page','list_items']),
 objectiveRevision:z.number().int().min(1).max(20).optional(),
 command:z.string().min(1).max(300),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const checkpointSchema=readSchema.extend({
 taskId:z.string().uuid(),conversationId:z.string().uuid(),turnId:z.string().uuid(),
 savedAt:z.number().int().nonnegative(),durable:z.boolean(),
 receiptTurnId:z.string().uuid().optional(),
 next:readSchema.optional(),
 following:z.array(readSchema).min(1).max(1).optional(),
}).strict();
export type SessionReadCheckpoint=z.infer<typeof checkpointSchema>;

export function readResumeCommand(goal:string){
 return /^(?:please\s+)?(?:continue|resume) (?:the unfinished task|the remaining objectives|from where you stopped|where you left off)(?: without opening another tab)?[.!?]*$/i.test(goal.trim())||
  /^(?:please\s+)?(?:finish the remaining objectives|retry only the failed step)(?: without opening another tab)?[.!?]*$/i.test(goal.trim());
}

/** One explicit retry of an effect-free current-document lookup. Do not
 * roll expiry forward, or re-arm lists/section traversal that can mutate a
 * viewport or navigate. Only the chat witness advances; receipts stay put. */
export function rearmEmptyRead(row:SessionReadCheckpoint,turnId:string,request:BoundObjective){
 if(row.receiptTurnId||request.authority.kind!=='page_discovery'||row.requirement!==request.requirement)return;
 return checkpointSchema.parse({...row,receiptTurnId:row.turnId,turnId});
}

/** One adjacent, uniquely dependent, effect-free read may be pinned in the
 * same document before its predecessor succeeds. Never pre-bind a summary
 * that could traverse a link, a list that could scroll, or an inferred target. */
export function eligibleReadSuccessor(graph:readonly BoundObjective[],current:BoundObjective){
 if(current.authority.kind!=='page_discovery')return;
 const index=graph.findIndex(row=>row.id===current.id);
 if(index<0)return;
 const dependent=graph.filter(row=>row.dependsOn.includes(current.id));
 const next=dependent.length===1&&graph[index+1]===dependent[0]?dependent[0]:undefined;
 if(!next||next.dependsOn.length!==1||next.authority.kind!=='page_discovery'||next.input||next.additionalInputs?.length)return;
 const isolated=eligibleReadClause(next);
 return isolated?{objective:next,isolated}:undefined;
}

/** Freeze at most two adjacent read successors, in graph order. Each
 * later step remains unusable until its own predecessor has been verified. */
export function eligibleReadSuccessors(graph:readonly BoundObjective[],current:BoundObjective){
 const successors:NonNullable<ReturnType<typeof eligibleReadSuccessor>>[]=[];
 const seen=new Set([current.id]);
 for(let i=0;i<2;i++){
  const next=eligibleReadSuccessor(graph,current);
  if(!next||seen.has(next.objective.id))break;
  seen.add(next.objective.id);
  successors.push(next);
  current=next.objective;
 }
 return successors;
}

export function promoteReadSuccessor(row:SessionReadCheckpoint,turnId:string,verifiedObjectiveId:string,verifiedFingerprint:string){
 const {next,following=[]}=row;
 if(!next||row.objectiveId!==verifiedObjectiveId||next.objectiveId===verifiedObjectiveId||
    verifiedFingerprint!==next.fingerprint||readOnlyContinuationObjective(next.command,next.requirement)?.authority.kind!=='page_discovery')return;
 return checkpointSchema.parse({...next,taskId:row.taskId,conversationId:row.conversationId,turnId,
  savedAt:row.savedAt,durable:row.durable,
  ...(following.length?{next:following[0]}:{})});
}

/** A short local copy of the exact already-authorized isolated read clause.
 * Do not retain masked content, effects, full commands, URLs or document IDs. */
export function eligibleReadClause(objective:BoundObjective){
 const source=objective.source.trim();
 if(source.length>300||contextText(source)!==source||/https?:|\b(?:gmail|inbox|private|confidential)\b/i.test(source)||
   (objective.requirement!=='list_items'&&objective.requirement!=='summarize_page'))return;
 const isolated=readOnlyContinuationObjective(source,objective.requirement);
 if(!isolated||JSON.stringify(isolated.authority)!==JSON.stringify(objective.authority))return;
 return {command:source,requirement:objective.requirement};
}

export function readResumeCheckpoint(raw:unknown,scope:{conversationId?:string;turnId?:string;durable:boolean},now=Date.now()){
 const checked=checkpointSchema.safeParse(raw);
 if(!checked.success)return;
 const row=checked.data;
 const queue=[...(row.next?[row.next]:[]),...(row.following??[])];
 const ids=new Set([row.objectiveId,...queue.map(step=>step.objectiveId)]);
 if(row.following&&!row.next||ids.size!==queue.length+1)return;
 if(scope.conversationId!==row.conversationId||scope.turnId!==row.turnId||scope.durable!==row.durable||
   row.savedAt>now||now-row.savedAt>lifetime||contextText(row.command)!==row.command||
   !readOnlyContinuationObjective(row.command,row.requirement)||
   queue.some(step=>contextText(step.command)!==step.command||
    readOnlyContinuationObjective(step.command,step.requirement)?.authority.kind!=='page_discovery'))return;
 const selection:ReadOnlySelection={taskId:row.taskId,requirement:row.requirement};
 return {row,selection};
}
