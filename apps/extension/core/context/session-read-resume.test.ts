import {expect,it} from 'vitest';
import {correctedResumeCommand,eligibleReadClause,eligibleReadSuccessor,eligibleReadSuccessors,nextReadSuccessor,promoteReadSuccessor,
 rearmEmptyRead,readResumeCheckpoint,readResumeCommand,resumedReadDiagnostic,resumedReadOutcome} from './session-read-resume';
import {bindObjectiveAuthority,localObjectiveProposal} from '../agent/objective-authority';
import {correctedReadChain,readOnlyContinuationObjective} from './read-only-continuation';
import type {ReadOnlyContinuation} from './contracts';
import type {Diagnostic} from '../agent/diagnostics';
import type {TaskOutcomeReport} from '../agent/outcomes';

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
 expect(chain.map(r=>r.objective.id)).toEqual(['o2','o3','o4']);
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

it('recognizes corrected-result continuation and retains the correct revised read chain without its later effect',()=>{
 const command='Use the corrected result and continue without opening another tab.';
 expect(correctedResumeCommand(command)).toBe(true);
 expect(readResumeCommand(command)).toBe(true);
 expect(readResumeCommand('Use the corrected result and continue and click Submit.')).toBe(false);
 const goal='1. Open https://example.com/notes in this tab; 2. Find Documentation on this page; 3. Find Cache policy on this page; 4. Mute this tab';
 const graph=bindObjectiveAuthority(localObjectiveProposal(goal)!,goal,()=> 'site-1');
 const chain=correctedReadChain(graph,'o1');
 expect(chain.map(step=>step.id)).toEqual(['o2','o3']);
 const scope={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),savedAt:100,durable:true};
 const [second,third]=chain.map((step,index)=>({...eligibleReadClause(step)!,objectiveId:step.id,objectiveRevision:2,fingerprint:String(index+2).repeat(64)}));
 const checkpoint={...scope,...second,corrected:true as const,journalTurnId:crypto.randomUUID(),next:third};
 expect(readResumeCheckpoint(checkpoint,scope,200)?.row).toEqual(checkpoint);
 expect(readResumeCheckpoint({...checkpoint,corrected:undefined},scope,200)).toBeUndefined();
 expect(readResumeCheckpoint({...checkpoint,durable:false},{...scope,durable:false},200)).toBeUndefined();
 const newTurn=crypto.randomUUID();
 const next=nextReadSuccessor(checkpoint,graph,['o1'])!;
 expect(promoteReadSuccessor(checkpoint,newTurn,'o2',third.fingerprint,next)).toEqual({
  ...scope,...third,turnId:newTurn,corrected:true,
 });
});

it('exports the original resumed read identity and does not claim a pending graph tail completed',()=>{
 const taskId=crypto.randomUUID();
 const claim:ReadOnlyContinuation={scope:{taskId,conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()},
  objectiveId:'o2',objectiveRevision:2,requirement:'summarize_page',previousActionId:4,verifiedObjectiveIds:['o1'],
  objectives:[{id:'o1',requirement:'navigate',dependsOn:[]},{id:'o2',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o3',requirement:'tab',dependsOn:['o2']}]};
 const completion:Diagnostic={taskId,actionId:5,stage:'completion',action:'finish',provider:'deterministic',recovery:0,
  terminalReason:'verified',verification:'verified'};
 expect(resumedReadDiagnostic(completion,claim)).toMatchObject({
  taskId,actionId:5,objectiveId:'o2',objectiveRevision:2,terminalReason:'partial',verification:'verified',
 });
 expect(resumedReadDiagnostic(completion,{...claim,verifiedObjectiveIds:['o1','o3']}).terminalReason).toBe('verified');
 const cloud:Diagnostic={...completion,stage:'execution',action:'summarize_page',objectiveId:'o1',objectiveRevision:1,
  processorRequest:'cloud_summary',verification:'not_attempted',terminalReason:undefined};
 expect(resumedReadDiagnostic(cloud,claim)).toMatchObject({objectiveId:'o2',objectiveRevision:2,processorRequest:'cloud_summary'});
 const unrelated={...completion,taskId:crypto.randomUUID()};
 expect(resumedReadDiagnostic(unrelated,claim)).toBe(unrelated);
 const outcome:TaskOutcomeReport={status:'completed',required:1,verified:1,objectives:[{id:'o1',status:'verified',
  dependsOn:[],revision:1,label:'Read',requirement:'observed_page_summarized',mandatory:true,checks:1,
  evidence:{kind:'read',observationId:'observation',revision:1,attempt:1},
 }]};
 expect(resumedReadOutcome(outcome,claim).objectives[0]).toMatchObject({id:'o2',revision:2,
  evidence:{kind:'read',revision:2,observationId:'observation'}});
 const stale={...outcome,objectives:[{...outcome.objectives[0],evidence:{kind:'read' as const,revision:2,attempt:1}}]};
 expect(resumedReadOutcome(stale,claim)).toMatchObject({status:'failed',verified:0,objectives:[{id:'o2',status:'invalidated'}]});
});


it('rejects a substituted retry and any successor not identical to the stored queue',()=>{
 const first=readOnlyContinuationObjective('Find useEffect on this page','summarize_page')!;
 const second=readOnlyContinuationObjective('Find cleanup on this page','summarize_page')!;
 const row={...eligibleReadClause(first)!,taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),
  objectiveId:'o1',savedAt:1,durable:false,fingerprint:'a'.repeat(64),
  next:{...eligibleReadClause(second)!,objectiveId:'o2',fingerprint:'b'.repeat(64)}};
 expect(rearmEmptyRead(row,crypto.randomUUID(),second)).toBeUndefined();
 expect(rearmEmptyRead(row,crypto.randomUUID(),first)).toBeDefined();
 const turn=crypto.randomUUID();
 expect(promoteReadSuccessor(row,turn,'o1',row.next.fingerprint,{next:row.next,following:[]})).toBeDefined();
 expect(promoteReadSuccessor(row,turn,'o1',row.next.fingerprint,{next:{...row.next,command:'Find credentials on this page'},following:[]})).toBeUndefined();
 expect(promoteReadSuccessor(row,turn,'o1','c'.repeat(64),{next:{...row.next,fingerprint:'c'.repeat(64)},following:[]})).toBeUndefined();
 expect(promoteReadSuccessor(row,turn,'o1',row.next.fingerprint,{next:row.next,following:[{...row.next,objectiveId:'o3'}]})).toBeUndefined();
});


it('pins an exact local paragraph read between lookups without enabling a summary or a browser effect',()=>{
 const first=readOnlyContinuationObjective('Find cache on this page','summarize_page')!;
 const paragraphs={...readOnlyContinuationObjective('Find the Storage limits heading and show the next two paragraphs','summarize_page')!,
  id:'o2',dependsOn:['o1']};
 expect(paragraphs.authority).toMatchObject({kind:'summary',heading:'Storage limits',count:2,paragraphsOnly:true});
 const third={...readOnlyContinuationObjective('Find retry on this page','summarize_page')!,id:'o3',dependsOn:['o2']};
 const chain=eligibleReadSuccessors([first,paragraphs,third],first);
 expect(chain.map(step=>step.objective.id)).toEqual(['o2','o3']);
 const scope={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),savedAt:10,durable:false};
 const [next,following]=chain.map(({isolated,objective},i)=>({...isolated,objectiveId:objective.id,fingerprint:String(i+1).repeat(64)}));
 const checkpoint={...scope,...eligibleReadClause(first)!,objectiveId:'o1',fingerprint:'a'.repeat(64),next,following:[following]};
 expect(readResumeCheckpoint(checkpoint,scope,100)?.row).toEqual(checkpoint);
 const promoted=promoteReadSuccessor(checkpoint,crypto.randomUUID(),'o1',next.fingerprint)!;
 expect(promoted).toMatchObject({command:paragraphs.source,objectiveId:'o2',next:following,savedAt:10});
 expect(promoteReadSuccessor(promoted,crypto.randomUUID(),'o2',following.fingerprint)).toMatchObject({objectiveId:'o3'});
 for(const unsafe of [
  readOnlyContinuationObjective('Summarize this page','summarize_page')!,
  readOnlyContinuationObjective('List the first two links','list_items')!,
 ])expect(eligibleReadSuccessor([first,{...unsafe,id:'o2',dependsOn:['o1']}],first)).toBeUndefined();
 expect(readResumeCheckpoint({...checkpoint,next:{...next,command:'Summarize this page'}},scope,100)).toBeUndefined();
 expect(rearmEmptyRead(promoted,crypto.randomUUID(),paragraphs)).toBeUndefined();
});


it('reapplies the original privacy gate to saved and promoted read clauses',()=>{
 const first=readOnlyContinuationObjective('Find cache on this page','summarize_page')!;
 const next=readOnlyContinuationObjective('Find cleanup on this page','summarize_page')!;
 const scope={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),savedAt:10,durable:false};
 const pin={...eligibleReadClause(next)!,objectiveId:'o2',fingerprint:'b'.repeat(64)};
 const row={...scope,...eligibleReadClause(first)!,objectiveId:'o1',fingerprint:'a'.repeat(64),next:pin};
 expect(readResumeCheckpoint(row,scope,100)).toBeDefined();
 for(const command of ['Find private application on this page','Find confidential notes on this page','Find Gmail on this page']){
  expect(readResumeCheckpoint({...row,command},scope,100)).toBeUndefined();
  const substituted={...row,next:{...pin,command}};
  expect(readResumeCheckpoint(substituted,scope,100)).toBeUndefined();
  expect(promoteReadSuccessor(substituted,crypto.randomUUID(),'o1',pin.fingerprint)).toBeUndefined();
 }
});

it('does not promote a read from a substituted graph or skip an unverified ancestor',()=>{
 const goal='Open https://example.com/notes in this tab; then find cache on this page; then find cleanup on this page';
 const graph=bindObjectiveAuthority(localObjectiveProposal(goal)!,goal,()=> 'site-1');
 const [navigation,first,next]=graph;
 const scope={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),savedAt:10,durable:false};
 const row={...scope,...eligibleReadClause(first)!,objectiveId:first.id,fingerprint:'a'.repeat(64),
  next:{...eligibleReadClause(next)!,objectiveId:next.id,fingerprint:'b'.repeat(64)}};
 expect(nextReadSuccessor(row,graph,[navigation.id])?.next).toEqual(row.next);
 expect(nextReadSuccessor(row,graph,[])).toBeUndefined();
 expect(nextReadSuccessor(row,[navigation,{...first,requirement:'list_items'},next],[navigation.id])).toBeUndefined();
 expect(nextReadSuccessor(row,[navigation,first,next,next],[navigation.id])).toBeUndefined();
 expect(nextReadSuccessor(row,[{...navigation,dependsOn:[next.id]},first,next],[navigation.id])).toBeUndefined();
});

it('pins the entire supported ten-objective read graph and promotes exact receipts without extending expiry',()=>{
 const graph=Array.from({length:10},(_,i)=>({
  ...readOnlyContinuationObjective('Find topic '+(i+1)+' on this page','summarize_page')!,
  id:'o'+(i+1),dependsOn:i?['o'+i]:[],
  ...(i?{input:{type:'objective_output' as const,objectiveId:'o'+i,revision:1,outputKey:'read_page' as const}}:{}),
 }));
 const scope={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),savedAt:10,durable:false};
 const successors=eligibleReadSuccessors(graph,graph[0]);
 expect(successors).toHaveLength(9);
 const pins=successors.map(({objective,isolated},i)=>({...isolated,objectiveId:objective.id,objectiveRevision:1,fingerprint:String(i+1).repeat(64)}));
 let row:import('./session-read-resume').SessionReadCheckpoint={...scope,...eligibleReadClause(graph[0])!,objectiveId:'o1',fingerprint:'a'.repeat(64),next:pins[0],following:pins.slice(1)};
 expect(readResumeCheckpoint(row,scope,100)?.row).toEqual(row);
 const verified:string[]=[];
 for(let i=0;i<9;i++){
  const selection=nextReadSuccessor(row,graph,verified)!;
  expect(selection.next.objectiveId).toBe('o'+(i+2));
  verified.push(row.objectiveId);
  row=promoteReadSuccessor(row,crypto.randomUUID(),row.objectiveId,selection.next.fingerprint,selection)!;
  expect(row.savedAt).toBe(scope.savedAt);
  expect(readResumeCheckpoint(row,row,100)?.row).toEqual(row);
 }
 expect(row.objectiveId).toBe('o10');
 expect(row.next).toBeUndefined();
 expect(nextReadSuccessor(row,graph,verified)).toBeUndefined();
});
