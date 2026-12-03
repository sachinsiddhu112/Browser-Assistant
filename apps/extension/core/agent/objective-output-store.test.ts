import {describe,expect,it} from 'vitest';
import {ObjectiveOutputStore} from './objective-output-store';
import type {BoundObjective} from './objective-authority';
import type {VerifiedObjectiveOutput} from '@browser-assistant/shared';
const taskId=crypto.randomUUID();
const graph:BoundObjective[]=[
 {id:'o1',requirement:'list_items',dependsOn:[],source:'List two results',authority:{kind:'list',count:2}},
 {id:'o2',requirement:'open_link',dependsOn:['o1'],source:'Open the second result',authority:{kind:'item',action:'open',position:2,placement:'current'},
  input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'collection'}},
];
const output:VerifiedObjectiveOutput={taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'obs',outputKey:'collection',
 collection:{id:crypto.randomUUID(),kind:'search_results',tabId:1,documentId:'doc',sourceKey:'a'.repeat(64),createdAt:Date.now(),
 items:[{id:crypto.randomUUID(),identity:'b'.repeat(64),position:1},{id:crypto.randomUUID(),identity:'c'.repeat(64),position:2}]}};
describe('typed collection outputs',()=>{
 it('requires a verified same-task producer before publishing or resolving',()=>{
  const store=new ObjectiveOutputStore(taskId,graph),verified=new Set(['o1']);
  expect(store.resolve('o2',graph[1].input!,verified)).toBeUndefined();
  expect(()=>store.publish(output,new Set())).toThrow();
  expect(()=>store.publish({...output,taskId:crypto.randomUUID()},verified)).toThrow();
  store.publish(output,verified);
  expect(store.resolve('o2',graph[1].input!,verified)).toEqual(output);
  expect(store.resolve('o2',{...graph[1].input!,revision:2},verified)).toBeUndefined();
  expect(store.resolve('o1',graph[1].input!,verified)).toBeUndefined();
  expect(store.resolve('o2',graph[1].input!,new Set())).toBeUndefined();
  expect(()=>store.publish(output,verified)).toThrow();
 });
 it('returns a defensive copy of the verified collection',()=>{
  const store=new ObjectiveOutputStore(taskId,graph),verified=new Set(['o1']);
  store.publish(output,verified);
  const resolved=store.resolve('o2',graph[1].input!,verified)!;
  if(resolved.outputKey!=='collection')throw Error('Unexpected output type');
  resolved.collection.items[1].position=99;
  expect(store.resolve('o2',graph[1].input!,verified)).toMatchObject({collection:{items:[{position:1},{position:2}]}});
 });
});

it('binds new tab output only to an eligible dependent operation',()=>{
 const graph:BoundObjective[]=[
  {id:'o1',requirement:'tab',dependsOn:[],source:'Open a new tab',authority:{kind:'tab',operation:'new'}},
  {id:'o2',requirement:'tab',dependsOn:['o1'],source:'Mute this tab',authority:{kind:'tab',operation:'mute'}},
 ];
 const store=new ObjectiveOutputStore(taskId,graph),verified=new Set(['o1']);
 const ref={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'tab' as const};
 const receipt={taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'obs',outputKey:'tab' as const,tab:{tabId:5,windowId:1}};
 store.publish(receipt,verified);
 expect(store.resolve('o2',ref,verified)).toEqual(receipt);
 expect(store.resolve('o2',{...ref,outputKey:'page'},verified)).toBeUndefined();
 expect(store.resolve('o2',ref,new Set())).toBeUndefined();
});
