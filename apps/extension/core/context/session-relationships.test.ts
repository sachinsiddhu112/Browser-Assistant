import {expect,it} from 'vitest';
import {rememberSessionRelationship,sessionRelationshipReader} from './session-relationships';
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
