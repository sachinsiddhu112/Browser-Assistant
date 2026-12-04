import {expect,it} from 'vitest';
import {eligibleReadClause,eligibleReadSuccessor,eligibleReadSuccessors,nextReadSuccessor,promoteReadSuccessor,rearmEmptyRead,readResumeCheckpoint,readResumeCommand} from './session-read-resume';
import {bindObjectiveAuthority,localObjectiveProposal} from '../agent/objective-authority';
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

it('pins and promotes a bounded ordered chain without carrying a retry or extending expiry',()=>{
 const find=(term:string,id:string,dependsOn:string[])=>({
  ...readOnlyContinuationObjective('Find '+term+' on this page','summarize_page')!,id,dependsOn,
 });
 const first=find('one','o1',[]),second=find('two','o2',['o1']),third=find('three','o3',['o2']),fourth=find('four','o4',['o3']);
 const chain=eligibleReadSuccessors([first,second,third,fourth],first);
 expect(chain.map(r=>r.objective.id)).toEqual(['o2','o3']);
 expect(eligibleReadSuccessors([first,second,fourth,third],first).map(r=>r.objective.id)).toEqual(['o2']);
 expect(eligibleReadSuccessors([first,second,third,{...fourth,dependsOn:['o2']}],first).map(r=>r.objective.id)).toEqual(['o2']);
 const session={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),savedAt:1,durable:true};
 const pins=chain.map(({isolated,objective},i)=>({...isolated,objectiveId:objective.id,fingerprint:String(i+1).repeat(64)}));
 const checkpoint={...session,...eligibleReadClause(first)!,objectiveId:'o1',fingerprint:'0'.repeat(64),
  receiptTurnId:crypto.randomUUID(),next:pins[0],following:[pins[1]]};
 expect(readResumeCheckpoint(checkpoint,session,200)?.row.following).toEqual([pins[1]]);
 expect(readResumeCheckpoint({...checkpoint,following:[pins[0]]},session,200)).toBeUndefined();
 expect(readResumeCheckpoint({...checkpoint,next:undefined},session,200)).toBeUndefined();
 const turnId=crypto.randomUUID();
 const promoted=promoteReadSuccessor(checkpoint,turnId,'o1',pins[0].fingerprint)!;
 expect(promoted).toEqual({...session,...pins[0],turnId,next:pins[1]});
 expect(promoteReadSuccessor(promoted,crypto.randomUUID(),'o2',pins[1].fingerprint)).toMatchObject({
  ...pins[1],savedAt:session.savedAt,durable:true,
 });
});

it('finds the same three-read chain from the canonical numbered local objective compiler',()=>{
 const goal='1. Open https://example.com/notes in this tab; 2. Find useEffect on this page; 3. Find cleanup guidance on this page; 4. Find subscription teardown on this page';
 const graph=bindObjectiveAuthority(localObjectiveProposal(goal)!,goal,()=> 'site-1');
 expect(graph.map(o=>o.authority.kind)).toEqual(['navigate','page_discovery','page_discovery','page_discovery']);
 expect(eligibleReadSuccessors(graph,graph[1]).map(r=>r.objective.id)).toEqual(['o3','o4']);
});

it('pins only explicitly separate siblings on the same verified page and skips verified sibling receipts',()=>{
 const goal='Open https://example.com/notes in this tab; then find useEffect on this page; separately find cleanup on this page; separately find teardown on this page';
 const graph=bindObjectiveAuthority(localObjectiveProposal(goal)!,goal,()=> 'site-1');
 const [,first,second,third]=graph;
 const steps=eligibleReadSuccessors(graph,first);
 expect(steps.map(({objective,isolated,independentAfter})=>[objective.id,isolated.command,independentAfter])).toEqual([
  [second.id,'find cleanup on this page',first.id],[third.id,'find teardown on this page',second.id],
 ]);
 const substitute={...second,input:{...second.input!,revision:2}};
 expect(eligibleReadSuccessor([graph[0],first,substitute,third],first)).toBeUndefined();
 const scope={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),savedAt:1,durable:true};
 const [next,following]=steps.map(({objective,isolated,independentAfter},i)=>
  ({...isolated,objectiveId:objective.id,independentAfter,fingerprint:String(i+1).repeat(64)}));
 const row={...scope,...eligibleReadClause(first)!,objectiveId:first.id,fingerprint:'0'.repeat(64),next,following:[following]};
 expect(readResumeCheckpoint(row,scope,100)?.row).toEqual(row);
 expect(readResumeCheckpoint({...row,next:{...next,independentAfter:third.id}},scope,100)).toBeUndefined();
 expect(nextReadSuccessor(row,graph,[])).toBeUndefined();
 expect(nextReadSuccessor(row,graph,[graph[0].id])?.next).toEqual(next);
 const selected=nextReadSuccessor(row,graph,[graph[0].id,second.id])!;
 expect(selected).toEqual({next:following,following:[]});
 expect(nextReadSuccessor(row,graph,[graph[0].id,second.id,third.id])).toBeUndefined();
 expect(nextReadSuccessor(row,[...graph.slice(0,3),{...third,dependsOn:['o5']}],[graph[0].id,second.id])).toBeUndefined();
 expect(promoteReadSuccessor(row,crypto.randomUUID(),first.id,following.fingerprint,selected)).toMatchObject({
  objectiveId:third.id,command:following.command,savedAt:scope.savedAt,
 });
});
