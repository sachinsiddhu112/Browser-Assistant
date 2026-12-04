import {expect,it} from 'vitest';
import {eligibleReadClause,rearmEmptyRead,readResumeCheckpoint,readResumeCommand} from './session-read-resume';
import {readOnlyContinuationObjective} from './read-only-continuation';

it('recognizes bounded explicit resume, not an instruction with a new effect',()=>{
 expect(readResumeCommand('Continue from where you stopped without opening another tab.')).toBe(true);
 expect(readResumeCommand('Continue the unfinished task and submit it.')).toBe(false);
 expect(readResumeCommand('Retry only the failed step.')).toBe(true);
 expect(readResumeCommand('Retry only the failed step and send it.')).toBe(false);
 expect(readResumeCommand('Search for continue the unfinished task')).toBe(false);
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
