import {describe,expect,it} from 'vitest';
import {readOnlyContinuationObjective as objective} from './read-only-continuation';

describe('saved read-only task commands',()=>{
 it('requires a fresh explicit matching command',()=>{
  expect(objective('Please show the first three results on this page.','list_items'))
   .toMatchObject({id:'o1',requirement:'list_items',dependsOn:[],authority:{kind:'list',count:3}});
  expect(objective('Summarize this page in three points.','summarize_page'))
   .toMatchObject({id:'o1',requirement:'summarize_page',authority:{kind:'summary',count:3}});
  expect(objective('Summarize this page in three points.','list_items')).toBeUndefined();
  expect(objective('List the first two search results.','list_items')).toMatchObject({authority:{count:2}});
  expect(objective('List the first three guides','list_items')).toBeUndefined();
 });
 it('rejects mixed read/write, page switching and indefinite resume requests',()=>{
  for(const input of [
   'List first three items; then open the first one.',
   'Find and show the first three items.',
   'Show the first three results from GitHub.',
   'Show the first three results and send them.',
   'Continue the list.',
  ])expect(objective(input,'list_items')).toBeUndefined();
 });
});

import {fingerprintRead} from './read-only-continuation';

it('binds the intended count, topic and exact live resource rather than the capability name',async()=>{
 const key='a'.repeat(64),taskId='task-id';
 const target={windowId:1,tabId:2,documentId:'react-docs-document',url:'https://react.dev/learn'};
 const list=(command:string)=>fingerprintRead(key,taskId,objective(command,'list_items')!,target);
 expect(await list('List the first five results')).toBe(await list('Show me the first 5 results from this page'));
 expect(await list('List the first five results')).not.toBe(await list('List the first two results'));
 const summary=objective('What does this page say about useEffect?','summarize_page')!;
 const original=await fingerprintRead(key,taskId,summary,target);
 expect(original).toMatch(/^[a-f0-9]{64}$/);
 expect(original).not.toBe(await fingerprintRead(key,taskId,
  objective('What does this page say about useState?','summarize_page')!,target));
 expect(original).not.toBe(await fingerprintRead(key,taskId,summary,{...target,url:'https://react.dev/reference'}));
 expect(original).not.toBe(await fingerprintRead(key,taskId,summary,{...target,documentId:'replaced'}));
 expect(original).not.toBe(await fingerprintRead('b'.repeat(64),taskId,summary,target));
});
