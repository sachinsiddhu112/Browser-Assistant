import {expect,it} from 'vitest';
import {rememberSessionRelationship,sessionRelationshipReader,sessionSubmissionClaim,sessionReadClaim} from './session-relationships';
import {chatKey} from '../working-chat';
import type {JournalEvent} from './contracts';
it('keeps temporary task relationships and only verified objective receipts',async()=>{
 const scope={conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),taskId:crypto.randomUUID()};
 const data:Record<string,unknown>={[chatKey(1)]:{id:scope.conversationId}};
 const storage={get:async(key:string|string[])=>Object.fromEntries((Array.isArray(key)?key:[key]).map(k=>[k,data[k]])),
  set:async(values:Record<string,unknown>)=>{Object.assign(data,structuredClone(values))}};
 const event:JournalEvent={taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'draft',phase:'dispatching',
  objectives:[{id:'o1',requirement:'draft',dependsOn:[]},{id:'o2',requirement:'send_prompt',dependsOn:['o1']}]};
 await rememberSessionRelationship(storage,1,scope,event);
 let reader=await sessionRelationshipReader(storage,1,scope.conversationId);
 expect(await reader.receipts(scope.taskId)).toEqual([]);
 expect((await reader.listObjectives(scope)).map(o=>o.status)).toEqual(['needs_review','pending']);
 await rememberSessionRelationship(storage,1,scope,{...event,phase:'verified',objectiveVerified:true});
 reader=await sessionRelationshipReader(storage,1,scope.conversationId);
 expect(await reader.linksByTurn(scope.conversationId,scope.turnId)).toMatchObject([{taskId:scope.taskId}]);
 expect((await reader.listObjectives(scope)).map(o=>o.status)).toEqual(['verified','pending']);
 expect(await reader.receipts(scope.taskId)).toHaveLength(1);
 expect(await (await sessionRelationshipReader(storage,1,crypto.randomUUID())).receipts(scope.taskId)).toEqual([]);
});

it('links a verified draft to a pending send in a new turn without copying original receipts',async()=>{
 const scope={conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),taskId:crypto.randomUUID()};
 const data:Record<string,unknown>={[chatKey(1)]:{id:scope.conversationId}};
 const storage={get:async(key:string|string[])=>Object.fromEntries((Array.isArray(key)?key:[key]).map(k=>[k,data[k]])),
  set:async(values:Record<string,unknown>)=>{Object.assign(data,structuredClone(values))}};
 const event:JournalEvent={taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'draft',phase:'dispatching',
  objectives:[{id:'o1',requirement:'draft',dependsOn:[]},{id:'o2',requirement:'send_prompt',dependsOn:['o1']}]};
 await rememberSessionRelationship(storage,1,scope,event);
 expect(await sessionSubmissionClaim(storage,1,scope.conversationId,scope.taskId,scope.turnId,'o1')).toBeUndefined();
 await rememberSessionRelationship(storage,1,scope,{...event,phase:'verified',objectiveVerified:true});
 const pending=(await sessionSubmissionClaim(storage,1,scope.conversationId,scope.taskId,scope.turnId,'o1'))!;
 expect(pending.claim).toEqual({actionId:2,objectiveId:'o2',objectiveRevision:1});
 const next={...scope,turnId:crypto.randomUUID()};
 const send:JournalEvent={...event,...pending.claim,operation:'send_prompt'};
 await rememberSessionRelationship(storage,1,next,send,scope.turnId);
 expect(await sessionSubmissionClaim(storage,1,scope.conversationId,scope.taskId,scope.turnId,'o1')).toBeUndefined();
 await rememberSessionRelationship(storage,1,next,{...send,phase:'verified',objectiveVerified:true},scope.turnId);
 const reader=await sessionRelationshipReader(storage,1,scope.conversationId);
 expect((await reader.listObjectives(next)).map(o=>o.status)).toEqual(['verified','verified']);
 expect(await reader.linksByTask(next)).toMatchObject([{turnId:scope.turnId,relation:'originated'},{turnId:next.turnId,relation:'continued'}]);
 expect((await reader.receipts(scope.taskId)).map(r=>r.executedInTurnId)).toEqual([scope.turnId,next.turnId]);
});

it('claims only a receipt-backed, pending read in the same unresolved task',async()=>{
 const scope={conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),taskId:crypto.randomUUID()};
 const next={...scope,turnId:crypto.randomUUID()};
 const data:Record<string,unknown>={[chatKey(1)]:{id:scope.conversationId}};
 const storage={get:async(key:string|string[])=>Object.fromEntries((Array.isArray(key)?key:[key]).map(k=>[k,data[k]])),
  set:async(values:Record<string,unknown>)=>{Object.assign(data,structuredClone(values))}};
 const event:JournalEvent={taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'navigate',phase:'dispatching',
  objectives:[{id:'o1',requirement:'navigate',dependsOn:[]},{id:'o2',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o3',requirement:'navigate',dependsOn:['o2']}]};
 const claim=()=>sessionReadClaim(storage,1,next,scope.turnId,'o2','summarize_page');
 await rememberSessionRelationship(storage,1,scope,event);
 expect(await claim()).toBeUndefined();
 await rememberSessionRelationship(storage,1,scope,{...event,phase:'verified',objectiveVerified:true});
 expect(await claim()).toMatchObject({objectiveId:'o2',objectiveRevision:1,verifiedObjectiveIds:['o1'],previousActionId:1});
 expect(await sessionReadClaim(storage,1,next,scope.turnId,'o3','summarize_page')).toBeUndefined();
 expect(await sessionReadClaim(storage,1,{...next,taskId:crypto.randomUUID()},scope.turnId,'o2','summarize_page')).toBeUndefined();
 const read={...event,actionId:2,objectiveId:'o2',operation:'page_summary'};
 await rememberSessionRelationship(storage,1,next,read,scope.turnId);
 expect(await claim()).toBeUndefined();
});

it('recognizes the latest continuation and preserves all inherited verified receipts',async()=>{
 const original={conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),taskId:crypto.randomUUID()};
 const first={...original,turnId:crypto.randomUUID()},second={...original,turnId:crypto.randomUUID()};
 const data:Record<string,unknown>={[chatKey(1)]:{id:original.conversationId}};
 const storage={get:async(key:string|string[])=>Object.fromEntries((Array.isArray(key)?key:[key]).map(k=>[k,data[k]])),
  set:async(values:Record<string,unknown>)=>{Object.assign(data,structuredClone(values))}};
 const event:JournalEvent={taskId:original.taskId,actionId:1,objectiveId:'o1',operation:'navigate',phase:'verified',objectiveVerified:true,
  objectives:[{id:'o1',requirement:'navigate',dependsOn:[]},{id:'o2',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o3',requirement:'summarize_page',dependsOn:['o2']}]};
 await rememberSessionRelationship(storage,1,original,event);
 expect(await sessionReadClaim(storage,1,second,original.turnId,'o3','summarize_page')).toBeUndefined();
 const resumed={...event,actionId:2,objectiveId:'o2',operation:'page_summary'};
 await rememberSessionRelationship(storage,1,first,{...resumed,phase:'dispatching',objectiveVerified:undefined},original.turnId);
 expect(await sessionReadClaim(storage,1,second,first.turnId,'o3','summarize_page')).toBeUndefined();
 await rememberSessionRelationship(storage,1,first,resumed,original.turnId);
 expect(await sessionReadClaim(storage,1,second,original.turnId,'o3','summarize_page')).toBeUndefined();
 expect(await sessionReadClaim(storage,1,second,first.turnId,'o3','summarize_page',2)).toBeUndefined();
 expect(await sessionReadClaim(storage,1,second,first.turnId,'o3','summarize_page',1)).toMatchObject({
  objectiveId:'o3',previousActionId:2,verifiedObjectiveIds:['o1','o2'],
 });
});

it('uses only new corrected revisions for dependent temporary-history reads and keeps unrelated receipts',async()=>{
 const scope={conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),taskId:crypto.randomUUID()};
 const data:Record<string,unknown>={[chatKey(1)]:{id:scope.conversationId}};
 const storage={get:async(key:string|string[])=>Object.fromEntries((Array.isArray(key)?key:[key]).map(k=>[k,data[k]])),
  set:async(values:Record<string,unknown>)=>{Object.assign(data,structuredClone(values))}};
 const event:JournalEvent={taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'navigate',phase:'not_dispatched',
  objectives:[
   {id:'o1',requirement:'navigate',dependsOn:[]},{id:'o2',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o3',requirement:'summarize_page',dependsOn:['o2']},{id:'o4',requirement:'summarize_page',dependsOn:[]},
  ]};
 await rememberSessionRelationship(storage,1,scope,event);
 await rememberSessionRelationship(storage,1,scope,{...event,actionId:2,objectiveId:'o4',operation:'page_summary',phase:'verified',objectiveVerified:true});
 const retry:JournalEvent={...event,actionId:3,objectiveRevision:2,phase:'dispatching'};
 await expect(rememberSessionRelationship(storage,1,scope,{...retry,objectiveRevision:3},undefined,true)).rejects.toThrow();
 await rememberSessionRelationship(storage,1,scope,retry,undefined,true);
 const next={...scope,turnId:crypto.randomUUID()};
 expect(await sessionReadClaim(storage,1,next,scope.turnId,'o2','summarize_page',2)).toBeUndefined();
 await rememberSessionRelationship(storage,1,scope,{...retry,phase:'verified',objectiveVerified:true},undefined,true);
 const reader=await sessionRelationshipReader(storage,1,scope.conversationId);
 expect((await reader.listObjectives(scope)).map(o=>[o.revision,o.status])).toEqual([[2,'verified'],[2,'pending'],[2,'pending'],[1,'verified']]);
 expect(await sessionReadClaim(storage,1,next,scope.turnId,'o2','summarize_page',1)).toBeUndefined();
 expect(await sessionReadClaim(storage,1,next,scope.turnId,'o3','summarize_page',2)).toBeUndefined();
 expect(await sessionReadClaim(storage,1,next,scope.turnId,'o2','summarize_page',2)).toMatchObject({
  objectiveRevision:2,previousActionId:3,verifiedObjectiveIds:['o1','o4'],
 });
});

it('retains receipt-backed continuation across more than three turns without replaying original navigation',async()=>{
 const scope={conversationId:crypto.randomUUID(),turnId:crypto.randomUUID(),taskId:crypto.randomUUID()};
 const data:Record<string,unknown>={[chatKey(1)]:{id:scope.conversationId}};
 const storage={get:async(key:string|string[])=>Object.fromEntries((Array.isArray(key)?key:[key]).map(k=>[k,data[k]])),
  set:async(values:Record<string,unknown>)=>{Object.assign(data,structuredClone(values))}};
 const objectives=Array.from({length:10},(_,i)=>({id:'o'+(i+1),requirement:i?'summarize_page':'navigate',dependsOn:i?['o'+i]:[]}));
 const base:JournalEvent={taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'navigate',phase:'verified',objectiveVerified:true,objectives};
 await rememberSessionRelationship(storage,1,scope,base);
 let previous=scope;
 for(let i=2;i<=10;i++){
  const next={...scope,turnId:crypto.randomUUID()};
  const claim=await sessionReadClaim(storage,1,next,previous.turnId,'o'+i,'summarize_page',1);
  expect(claim).toMatchObject({previousActionId:i-1,verifiedObjectiveIds:objectives.slice(0,i-1).map(o=>o.id)});
  const read:JournalEvent={...base,actionId:i,objectiveId:'o'+i,operation:'page_summary'};
  await rememberSessionRelationship(storage,1,next,{...read,phase:'dispatching',objectiveVerified:undefined},previous.turnId);
  await rememberSessionRelationship(storage,1,next,read,previous.turnId);
  previous=next;
 }
 const reader=await sessionRelationshipReader(storage,1,scope.conversationId);
 expect((await reader.listObjectives(previous)).every(o=>o.status==='verified')).toBe(true);
 expect((await reader.receipts(scope.taskId)).filter(r=>r.operation==='navigate')).toHaveLength(1);
});
