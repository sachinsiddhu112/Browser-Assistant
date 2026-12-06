import {describe,expect,it} from 'vitest';
import type {BoundObjective} from '../agent/objective-authority';
import {correctedReadChain,correctedReadChild,readOnlyContinuationObjective as objective} from './read-only-continuation';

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

it('prepares only one explicitly bound read downstream of a navigation correction',()=>{
 const nav:BoundObjective={id:'o1',requirement:'navigate',dependsOn:[],source:'Open React',authority:{kind:'navigate',destination:{reference:'React',key:'react',tab:'current',literal:undefined,follow:undefined,explicitSite:true}}};
 const page={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'page' as const};
 const summary:BoundObjective={id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'Summarize this page in three points',
  authority:{kind:'summary',count:3},input:page};
 const draft:BoundObjective={id:'o3',requirement:'draft',dependsOn:['o1'],source:'Draft a short message',
  authority:{kind:'draft'},input:page};
 expect(correctedReadChild([nav,summary,draft],'o1')).toBe(summary);
 expect(correctedReadChild([nav,draft],'o1')).toBeUndefined();
 expect(correctedReadChild([nav,{...summary,input:undefined}],'o1')).toBeUndefined();
 expect(correctedReadChild([nav,summary,{...summary,id:'o3'}],'o1')).toBeUndefined();
 expect(correctedReadChild([nav,summary],'o2')).toBeUndefined();
});


it('rebinds current-document discovery to its exact criteria and not to web search or a different topic',async()=>{
 const read=objective('Find cache rules on this page','summarize_page')!;
 expect(read).toMatchObject({authority:{kind:'page_discovery',query:'cache rules'}});
 expect(objective('Search the web for cache rules','summarize_page')).toBeUndefined();
 const target={windowId:1,tabId:2,documentId:'doc',url:'https://example.org/notes'};
 const sign=(command:string)=>fingerprintRead('a'.repeat(64),'task',objective(command,'summarize_page')!,target);
 expect(await sign('Find cache rules on this page')).toMatch(/^[a-f0-9]{64}$/);
 expect(await sign('Find cache rules on this page')).toBe(await sign('Search for Cache rules within this document'));
 expect(await sign('Find cache rules on this page')).not.toBe(await sign('Find history on this page'));
 expect(await sign('Find cache rules on this page')).not.toBe(await sign('Summarize this page'));
});


it('prebinds only a short linear read chain and stops at browser effects or resource changes',()=>{
 const nav:BoundObjective={id:'o1',requirement:'navigate',dependsOn:[],source:'Open React',authority:{kind:'navigate',destination:{reference:'React',key:'react',tab:'current',literal:undefined,follow:undefined,explicitSite:true}}};
 const target={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'page' as const};
 const find:BoundObjective={id:'o2',dependsOn:['o1'],source:'Find hooks on this page',requirement:'summarize_page',authority:{kind:'page_discovery',query:'hooks'},input:target};
 const list:BoundObjective={id:'o3',dependsOn:['o2'],source:'List three results',requirement:'list_items',authority:{kind:'list',count:3}};
 const outbound:BoundObjective={id:'o4',dependsOn:['o3'],source:'Open React',requirement:'navigate',authority:nav.authority};
 expect(correctedReadChain([nav,find,list,outbound],'o1')).toEqual([find,list]);
 expect(correctedReadChain([nav,find,{...list,input:target},outbound],'o1')).toEqual([find]);
 expect(correctedReadChain([nav,find,list,{...list,id:'o4'}],'o1')).toEqual([find]);
});

it('does not prepare a correction read across another ordered objective or a malformed graph',()=>{
 const nav:BoundObjective={id:'o1',requirement:'navigate',dependsOn:[],source:'Open React',authority:{kind:'navigate',destination:{reference:'React',key:'react',tab:'current',literal:undefined,follow:undefined,explicitSite:true}}};
 const page={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'page' as const};
 const read:BoundObjective={id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'Find hooks on this page',authority:{kind:'page_discovery',query:'hooks'},input:page};
 const effect:BoundObjective={id:'o3',requirement:'tab',dependsOn:['o1'],source:'Mute this tab',authority:{kind:'tab',operation:'mute'}};
 const next:BoundObjective={id:'o4',requirement:'summarize_page',dependsOn:['o2'],source:'Find cache on this page',authority:{kind:'page_discovery',query:'cache'}};
 expect(correctedReadChild([nav,effect,read],'o1')).toBeUndefined();
 expect(correctedReadChain([nav,read,effect,next],'o1')).toEqual([read]);
 expect(correctedReadChain([nav,read,read],'o1')).toEqual([]);
 expect(correctedReadChain([nav,read,next],'o1')).toEqual([read,next]);
});
