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
