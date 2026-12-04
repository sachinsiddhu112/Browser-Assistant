import {z} from 'zod';
import {contextText} from '../working-chat';
import {readOnlyContinuationObjective,type ReadOnlySelection} from './read-only-continuation';
import {type BoundObjective} from '../agent/objective-authority';

export const sessionReadResumeKey=(windowId:number)=>'assistant.context.readResume.'+windowId;
const lifetime=15*60*1000;
const checkpointSchema=z.object({
 taskId:z.string().uuid(),conversationId:z.string().uuid(),turnId:z.string().uuid(),
 objectiveId:z.string().regex(/^o[1-9][0-9]?$/),requirement:z.enum(['summarize_page','list_items']),
 command:z.string().min(1).max(300),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),
 savedAt:z.number().int().nonnegative(),durable:z.boolean(),
 receiptTurnId:z.string().uuid().optional(),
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
 if(scope.conversationId!==row.conversationId||scope.turnId!==row.turnId||scope.durable!==row.durable||
   row.savedAt>now||now-row.savedAt>lifetime||contextText(row.command)!==row.command||
   !readOnlyContinuationObjective(row.command,row.requirement))return;
 const selection:ReadOnlySelection={taskId:row.taskId,requirement:row.requirement};
 return {row,selection};
}
