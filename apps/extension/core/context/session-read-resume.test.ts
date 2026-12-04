import {expect,it} from 'vitest';
import {eligibleReadClause,eligibleReadSuccessor,promoteReadSuccessor,rearmEmptyRead,readResumeCheckpoint,readResumeCommand} from './session-read-resume';
import {readOnlyContinuationObjective} from './read-only-continuation';

it('recognizes bounded explicit resume, not an instruction with a new effect',()=>{
 expect(readResumeCommand('Continue from where you stopped without opening another tab.')).toBe(true);
 expect(readResumeCommand('Continue the unfinished task and submit it.')).toBe(false);
 expect(readResumeCommand('Retry only the failed step.')).toBe(true);
 expect(readResumeCommand('Retry only the failed step and send it.')).toBe(false);
 expect(readResumeCommand('Search for continue the unfinished task')).toBe(false);
});

it('promotes only a single adjacent pure read with the pinned proof and unchanged original expiry',()=>{
 const first=readOnlyContinuationObjective('Find useEffect on this page','summarize_page')!;
 const next={...readOnlyContinuationObjective('Find cleanup on this page','summarize_page')!,id:'o2',dependsOn:['o1']};
 const effect={...readOnlyContinuationObjective('Summarize this page','summarize_page')!,id:'o3',dependsOn:['o1']};
 const pair=eligibleReadSuccessor([first,next],first)!;
 expect(pair.objective).toEqual(next);
 expect(eligibleReadSuccessor([first,next,effect],first)).toBeUndefined();
 expect(eligibleReadSuccessor([first,effect],first)).toBeUndefined();
 expect(eligibleReadSuccessor([first,{...next,dependsOn:['o1','o3']}],first)).toBeUndefined();
 const row={...eligibleReadClause(first)!,taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),
  fingerprint:'a'.repeat(64),objectiveId:first.id,savedAt:1234,durable:false,next:{...pair.isolated,objectiveId:next.id,fingerprint:'b'.repeat(64)}};
 expect(promoteReadSuccessor(row,crypto.randomUUID(),next.id,row.next.fingerprint)).toBeUndefined();
 expect(promoteReadSuccessor(row,crypto.randomUUID(),first.id,row.fingerprint)).toBeUndefined();
 const turn=crypto.randomUUID();
 expect(promoteReadSuccessor(row,turn,first.id,row.next.fingerprint)).toEqual({...row.next,taskId:row.taskId,
  conversationId:row.conversationId,turnId:turn,savedAt:row.savedAt,durable:false});
});

it('retains only a self-contained matching read clause and the correct recent chat turn',()=>{
 const objective=readOnlyContinuationObjective('Find useEffect on this page','summarize_page')!;
 expect(eligibleReadClause(objective)).toEqual({command:objective.source,requirement:'summarize_page'});
 expect(eligibleReadClause({...objective,source:'Find private application on this page'})).toBeUndefined();
 expect(eligibleReadClause({...objective,source:'Open another tab; find useEffect on this page'})).toBeUndefined();
 expect(eligibleReadClause({...objective,source:'Find useMemo on this page'})).toBeUndefined();
 const row={...eligibleReadClause(objective),savedAt:1,durable:false,taskId:crypto.randomUUID(),
  conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),objectiveId:'o2',fingerprint:'0'.repeat(64)};
 expect(readResumeCheckpoint(row,row,100)?.selection).toEqual({taskId:row.taskId,requirement:'summarize_page'});
 expect(readResumeCheckpoint(row,{...row,turnId:crypto.randomUUID()},100)).toBeUndefined();
 expect(readResumeCheckpoint(row,{...row,durable:true},100)).toBeUndefined();
 expect(readResumeCheckpoint(row,row,900_002)).toBeUndefined();
 const checked=readResumeCheckpoint(row,row,100)!.row;
 const newTurn=crypto.randomUUID(),retry=rearmEmptyRead(checked,newTurn,objective)!;
 expect(retry).toMatchObject({receiptTurnId:row.turnId,turnId:newTurn,savedAt:row.savedAt});
 expect(rearmEmptyRead(retry,crypto.randomUUID(),objective)).toBeUndefined();
 expect(rearmEmptyRead(checked,newTurn,readOnlyContinuationObjective('Summarize this page','summarize_page')!)).toBeUndefined();
});
