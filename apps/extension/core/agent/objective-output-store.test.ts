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
 const ref={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'tab' as const};
 const graph:BoundObjective[]=[
  {id:'o1',requirement:'tab',dependsOn:[],source:'Open a new tab',authority:{kind:'tab',operation:'new'}},
  {id:'o2',requirement:'tab',dependsOn:['o1'],source:'Mute this tab',authority:{kind:'tab',operation:'mute'},input:ref},
 ];
 const store=new ObjectiveOutputStore(taskId,graph),verified=new Set(['o1']);
 const receipt={taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'obs',outputKey:'tab' as const,tab:{tabId:5,windowId:1}};
 store.publish(receipt,verified);
 expect(store.resolve('o2',ref,verified)).toEqual(receipt);
 expect(store.resolve('o2',{...ref,outputKey:'page'},verified)).toBeUndefined();
 expect(store.resolve('o2',ref,new Set())).toBeUndefined();
 const unbound=new ObjectiveOutputStore(taskId,[graph[0],{...graph[1],input:undefined}]);
 unbound.publish(receipt,verified);
 expect(unbound.resolve('o2',ref,verified)).toBeUndefined();
});


describe('multiple prerequisites and revision invalidation',()=>{
 const pageRef={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'page' as const};
 const listRef={type:'objective_output' as const,objectiveId:'o2',revision:1,outputKey:'collection' as const};
 const chain:BoundObjective[]=[
  {id:'o1',requirement:'catalog_search',dependsOn:[],source:'Search Google for React',authority:{kind:'search',engine:'google',query:'React',placement:'current'}},
  {id:'o2',requirement:'list_items',dependsOn:['o1'],source:'List two results',authority:{kind:'list',count:2},input:pageRef},
  {id:'o3',requirement:'open_link',dependsOn:['o2','o1'],source:'Open the second result',authority:{kind:'item',action:'open',position:2,placement:'current'},input:listRef,additionalInputs:[pageRef]},
  {id:'o4',requirement:'summarize_page',dependsOn:[],source:'Summarize separately',authority:{kind:'summary'}},
 ];
 const page={taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'page-observation',outputKey:'page' as const,page:{tabId:1,windowId:1,documentId:'doc',sourceKey:'a'.repeat(64)}};
 const list={...output,objectiveId:'o2',actionId:2};
 it('requires both outputs and refuses a collection without its verified ancestor',()=>{
  const store=new ObjectiveOutputStore(taskId,chain);
  const verified=new Set(['o1','o2']);
  expect(()=>store.publish(list,new Set(['o2']))).toThrow();
  store.publish(page,verified);
  expect(store.resolve('o3',pageRef,verified)).toEqual(page);
  expect(store.resolveInputs('o3',verified)).toBeUndefined();
  expect(store.resolve('o3',listRef,verified)).toBeUndefined();
  store.publish(list,verified);
  expect(store.resolveInputs('o3',verified)).toEqual([list,page]);
  expect(store.resolve('o3',listRef,verified)).toEqual(list);
  expect(store.scheduleInputs('o3',verified)).toEqual([{output:list,role:'active'},{output:page,role:'active'}]);
  expect(store.resolve('o3',listRef,new Set(['o2']))).toBeUndefined();
 });
 it('invalidates a producer and its transitive dependents, without touching independent objectives',()=>{
  const store=new ObjectiveOutputStore(taskId,chain),verified=new Set(['o1','o2']);
  store.publish(page,verified);store.publish(list,verified);
  expect(store.invalidate('o1',2)).toEqual(['o1','o2','o3']);
  expect(store.resolve('o3',pageRef,verified)).toBeUndefined();
  expect(store.resolve('o3',listRef,verified)).toBeUndefined();
  expect(()=>store.publish(page,verified)).toThrow();
  expect(()=>store.publish(list,verified)).toThrow();
  expect(()=>store.invalidate('o1',2)).toThrow();
  expect(store.invalidate('o4',2)).toEqual(['o4']);
 });
});

it('rejects malformed ordered graphs and substituted declared inputs before dispatch',()=>{
 expect(()=>new ObjectiveOutputStore(taskId,[graph[1],graph[0]])).toThrow('Invalid journal objective graph');
 expect(()=>new ObjectiveOutputStore(taskId,[graph[0],graph[0]])).toThrow('Invalid journal objective graph');
 expect(()=>new ObjectiveOutputStore(taskId,[graph[0],{...graph[1],input:{...graph[1].input!,outputKey:'page'}}])).toThrow('Invalid declared objective input');
 expect(()=>new ObjectiveOutputStore(taskId,[graph[0],{...graph[1],additionalInputs:[graph[1].input!]}])).toThrow('Invalid declared objective input');
});

it('rebinds a fresh corrected page only to its original read and never accepts an old action receipt',()=>{
 const ref={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'page' as const};
 const chain:BoundObjective[]=[
  {id:'o1',requirement:'catalog_search',dependsOn:[],source:'Search for React',authority:{kind:'search',engine:'google',query:'React',placement:'current'}},
  {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'Describe the page',authority:{kind:'summary'},input:ref},
  {id:'o3',requirement:'open_link',dependsOn:['o1'],source:'Open the first result',authority:{kind:'item',action:'open',position:1,placement:'current'},input:ref},
 ];
 const store=new ObjectiveOutputStore(taskId,chain),verified=new Set(['o1']);
 const original={taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'old',outputKey:'page' as const,
  page:{tabId:2,windowId:1,documentId:'old',sourceKey:'b'.repeat(64)}};
 store.publish(original,verified);
 expect(store.rebindCorrectedRead('o2',ref,verified)).toBeUndefined();
 expect(store.invalidate('o1',2)).toEqual(['o1','o2','o3']);
 expect(()=>store.publish({...original,revision:2},verified)).toThrow();
 store.publish({...original,revision:2,actionId:2,observationId:'new',page:{...original.page,documentId:'new'}},verified);
 expect(store.resolve('o2',ref,verified)).toBeUndefined();
 expect(store.rebindCorrectedRead('o2',ref,verified)).toMatchObject({reference:{revision:2},receipt:{actionId:2,page:{documentId:'new'}}});
 expect(store.rebindCorrectedRead('o3',ref,verified)).toBeUndefined();
 expect(store.rebindCorrectedRead('o2',ref,new Set())).toBeUndefined();
});

it('does not grant input or publishing authority from post-validation graph mutations',()=>{
 const candidate=structuredClone(graph);
 const unknown:BoundObjective={id:'o3',requirement:'open_link',dependsOn:[],source:'Open another item',
  authority:{kind:'item' as const,action:'open' as const,position:1,placement:'current' as const}};
 const mutable=[...candidate,unknown];
 const store=new ObjectiveOutputStore(taskId,mutable);
 const verified=new Set(['o1']);
 mutable[0].requirement='summarize_page';
 mutable[0].authority={kind:'summary'};
 mutable[1].input={...mutable[1].input!,revision:2};
 mutable[2]={...unknown,dependsOn:['o1'],input:graph[1].input!};
 expect(()=>store.publish({...output,outputKey:'read_page',read:{kind:'page_summary',count:1},
  page:{tabId:1,windowId:1,documentId:'doc',sourceKey:'a'.repeat(64)}},verified)).toThrow();
 store.publish(output,verified);
 expect(store.resolve('o2',graph[1].input!,verified)).toEqual(output);
 expect(store.resolve('o2',mutable[1].input!,verified)).toBeUndefined();
 expect(store.resolve('o3',graph[1].input!,verified)).toBeUndefined();
});

it('restricts a section-derived search declaration to its exact named summary producer',()=>{
 const producer:BoundObjective={id:'o1',requirement:'summarize_page',dependsOn:[],source:'Summarize the React hooks section',
  authority:{kind:'summary',heading:'React hooks',count:3}};
 const consumer:BoundObjective={id:'o2',requirement:'catalog_search',dependsOn:['o1'],source:'Find tutorials about that section',
  authority:{kind:'search',engine:'youtube',placement:'new',query:'React hooks tutorials',section:{producer:'o1',heading:'React hooks'}},
  input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'read_page',evidence:'section'}};
 const reads=[producer,consumer];
 const store=new ObjectiveOutputStore(taskId,reads),verified=new Set(['o1']);
 const section:VerifiedObjectiveOutput={taskId,objectiveId:'o1',actionId:1,revision:1,observationId:'doc',outputKey:'read_page',
  page:{tabId:1,windowId:1,documentId:'doc',sourceKey:'a'.repeat(64)},read:{kind:'section_summary',count:3,topicKey:'b'.repeat(64)}};
 expect(()=>store.publish({...section,read:{kind:'page_summary',count:3}},verified)).toThrow();
 expect(()=>store.publish({...section,read:{kind:'section_summary',count:2}},verified)).toThrow();
 store.publish(section,verified);
 expect(store.resolve('o2',consumer.input!,verified)).toBeUndefined(); // No content-bound section.
 expect(store.resolve('o2',{...consumer.input!,evidence:undefined},verified)).toBeUndefined();
 const withContent=new ObjectiveOutputStore(taskId,reads);
 if(section.outputKey!=='read_page')throw Error('Expected section');
 const exact={...section,read:{...section.read,contentKey:'c'.repeat(64)}};
 withContent.publish(exact,verified);
 expect(withContent.resolve('o2',consumer.input!,verified)).toEqual(exact);
 expect(()=>new ObjectiveOutputStore(taskId,[producer,{...consumer,input:{...consumer.input!,evidence:'heading'}}])).toThrow();
 expect(()=>new ObjectiveOutputStore(taskId,[{...producer,authority:{kind:'page_discovery',query:'React hooks'}},consumer])).toThrow();
 expect(()=>new ObjectiveOutputStore(taskId,[{...producer,authority:{kind:'summary',heading:'Other topic',count:3}},consumer])).toThrow();
 expect(()=>new ObjectiveOutputStore(taskId,[{...producer,authority:{kind:'summary',heading:'React hooks',count:3,paragraphsOnly:true}},consumer])).toThrow();
});

it('refuses a collection whose quantity or source differs from its verified producer inputs',()=>{
 const ref={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'page' as const};
 const chain:BoundObjective[]=[
  {id:'o1',requirement:'catalog_search',dependsOn:[],source:'Search Google for React',authority:{kind:'search',engine:'google',query:'React',placement:'current'}},
  {...graph[0],id:'o2',dependsOn:['o1'],input:ref},
 ];
 const store=new ObjectiveOutputStore(taskId,chain),verified=new Set(['o1','o2']);
 if(output.outputKey!=='collection')throw Error('Expected collection');
 const list={...output,objectiveId:'o2',actionId:2};
 expect(()=>store.publish(list,verified)).toThrow('Invalid verified collection source');
 store.publish({taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'page',outputKey:'page',
  page:{tabId:1,windowId:1,documentId:'doc',sourceKey:'a'.repeat(64)}},verified);
 expect(()=>store.publish({...list,collection:{...list.collection,items:list.collection.items.slice(0,1)}},verified)).toThrow('Invalid verified collection quantity');
 for(const mutation of [{tabId:2},{documentId:'replaced'},{sourceKey:'d'.repeat(64)}])
  expect(()=>store.publish({...list,collection:{...list.collection,...mutation}},verified)).toThrow('Invalid verified collection source');
 expect(()=>store.publish(list,verified)).not.toThrow();
});


it('requires the original page evidence throughout a read, list, and item chain',()=>{
 const ref=(objectiveId:string,outputKey:'page'|'read_page'|'collection')=>({type:'objective_output' as const,objectiveId,revision:1,outputKey});
 const chain:BoundObjective[]=[
  {id:'o1',requirement:'catalog_search',dependsOn:[],source:'Search Google for React',authority:{kind:'search',engine:'google',query:'React',placement:'current'}},
  {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'Find React on this page',authority:{kind:'page_discovery',query:'React'},input:ref('o1','page')},
  {id:'o3',requirement:'list_items',dependsOn:['o2'],source:'List two results',authority:{kind:'list',count:2},input:ref('o2','read_page')},
  {id:'o4',requirement:'open_link',dependsOn:['o2','o3'],source:'Open second result',authority:{kind:'item',position:2,action:'open',placement:'current'},input:ref('o3','collection'),additionalInputs:[ref('o2','read_page')]},
 ];
 const store=new ObjectiveOutputStore(taskId,chain),verified=new Set(['o1','o2','o3']);
 const page={tabId:1,windowId:1,documentId:'doc',sourceKey:'a'.repeat(64)};
 store.publish({taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'page',outputKey:'page',page},verified);
 const read={taskId,objectiveId:'o2',revision:1,actionId:2,observationId:'read',outputKey:'read_page' as const,page,read:{kind:'page_match' as const,count:1}};
 for(const mutation of [{tabId:2},{windowId:2},{documentId:'replacement'},{sourceKey:'d'.repeat(64)}])
  expect(()=>store.publish({...read,page:{...page,...mutation}},verified)).toThrow('Invalid verified read source');
 store.publish(read,verified);
 if(output.outputKey!=='collection')throw Error('Expected collection');
 const list={...output,objectiveId:'o3',actionId:3};
 expect(()=>store.publish({...list,collection:{...list.collection,documentId:'replacement'}},verified)).toThrow('Invalid verified collection source');
 store.publish(list,verified);
 expect(store.resolve('o4',ref('o2','read_page'),verified)).toEqual(read);
 expect(store.resolve('o4',ref('o3','collection'),verified)).toEqual(list);
 store.invalidate('o1',2);
 expect(store.resolve('o4',ref('o3','collection'),verified)).toBeUndefined();
});


it('rejects duplicate collection identities even with distinct IDs and ranks',()=>{
 if(output.outputKey!=='collection')throw Error('Expected collection');
 const store=new ObjectiveOutputStore(taskId,graph),verified=new Set(['o1']);
 const [first,second]=output.collection.items;
 expect(()=>store.publish({...output,collection:{...output.collection,items:[first,{...second,identity:first.identity}]}},verified)).toThrow();
 expect(store.resolve('o2',graph[1].input!,verified)).toBeUndefined();
 expect(()=>store.publish(output,verified)).not.toThrow();
 expect(store.resolve('o2',graph[1].input!,verified)).toEqual(output);
});

it('binds a search landing to the exact allocated tab before it can authorize a read',()=>{
 const ref={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'tab' as const};
 const pageRef={type:'objective_output' as const,objectiveId:'o2',revision:1,outputKey:'page' as const};
 const chain:BoundObjective[]=[
  {id:'o1',requirement:'tab',dependsOn:[],source:'Open a new tab',authority:{kind:'tab',operation:'new'}},
  {id:'o2',requirement:'catalog_search',dependsOn:['o1'],source:'Search Google for React in this tab',authority:{kind:'search',engine:'google',query:'React',placement:'current'},input:ref},
  {id:'o3',requirement:'summarize_page',dependsOn:['o2'],source:'Find React on this page',authority:{kind:'page_discovery',query:'React'},input:pageRef},
 ];
 const store=new ObjectiveOutputStore(taskId,chain),verified=new Set(['o1','o2']);
 const tab={tabId:5,windowId:1};
 const base={taskId,revision:1,observationId:'obs'};
 const page={...base,objectiveId:'o2',actionId:2,outputKey:'page' as const,page:{...tab,documentId:'new-doc',sourceKey:'a'.repeat(64)}};
 expect(()=>store.publish(page,verified)).toThrow('Invalid verified allocated tab source');
 store.publish({...base,objectiveId:'o1',actionId:1,outputKey:'tab',tab},verified);
 for(const mutation of [{tabId:6},{windowId:2}]){
  expect(()=>store.publish({...page,page:{...page.page,...mutation}},verified)).toThrow('Invalid verified allocated tab source');
  expect(store.resolve('o3',pageRef,verified)).toBeUndefined();
 }
 expect(()=>store.publish(page,verified)).not.toThrow();
 expect(store.resolve('o3',pageRef,verified)).toEqual(page);
});

it('requires exact document identity through consecutive typed page discoveries',()=>{
 const ref={type:'objective_output' as const,objectiveId:'o1',revision:1,outputKey:'read_page' as const};
 const nextRef={...ref,objectiveId:'o2'};
 const chain:BoundObjective[]=[
  {id:'o1',requirement:'summarize_page',dependsOn:[],source:'Find cache on this page',authority:{kind:'page_discovery',query:'cache'}},
  {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'Find retry on this page',authority:{kind:'page_discovery',query:'retry'},input:ref},
  {id:'o3',requirement:'list_items',dependsOn:['o2'],source:'List two items',authority:{kind:'list',count:2},input:nextRef},
 ];
 const store=new ObjectiveOutputStore(taskId,chain),verified=new Set(['o1','o2']);
 const first={taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'first',outputKey:'read_page' as const,
  page:{tabId:1,windowId:1,documentId:'original',sourceKey:'a'.repeat(64)},read:{kind:'page_match' as const,count:1}};
 const second={...first,objectiveId:'o2',actionId:2,observationId:'second'};
 store.publish(first,verified);
 for(const mutation of [{tabId:2},{windowId:2},{documentId:'replacement'},{sourceKey:'b'.repeat(64)}]){
  expect(()=>store.publish({...second,page:{...second.page,...mutation}},verified)).toThrow('Invalid verified read source');
  expect(store.resolve('o3',nextRef,verified)).toBeUndefined();
 }
 store.publish(second,verified);
 expect(store.resolve('o3',nextRef,verified)).toEqual(second);
});

it('rebuilds all eligible inputs of a corrected read while retaining independent verified receipts',()=>{
 const ref=(objectiveId:string)=>({type:'objective_output' as const,objectiveId,revision:1,outputKey:'read_page' as const});
 const objectives:BoundObjective[]=[
  {id:'o1',requirement:'summarize_page',dependsOn:[],source:'Read the first tab',authority:{kind:'tab_headings'}},
  {id:'o2',requirement:'summarize_page',dependsOn:[],source:'Read the second tab',authority:{kind:'tab_headings'}},
  {id:'o3',requirement:'summarize_page',dependsOn:['o1','o2'],source:'Compare headings',authority:{kind:'heading_comparison'},
   input:ref('o1'),additionalInputs:[ref('o2')]},
 ];
 const store=new ObjectiveOutputStore(taskId,objectives);
 const verified=new Set(['o1','o2']);
 const page={tabId:2,windowId:1,documentId:'left',sourceKey:'a'.repeat(64)};
 const left={taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'first',outputKey:'read_page' as const,
  page,read:{kind:'tab_headings' as const,count:2}};
 const right={...left,objectiveId:'o2',actionId:2,page:{...page,tabId:3,documentId:'right'}};
 store.publish(left,verified);store.publish(right,verified);
 expect(store.scheduleInputs('o3',verified)?.map(row=>row.role)).toEqual(['independent_read','independent_read']);
 expect(store.invalidate('o1',2)).toEqual(['o1','o3']);
 expect(store.rebindReadInputs('o3',verified)).toBeUndefined();
 const replacement={...left,revision:2,actionId:3,page:{...page,documentId:'new-left'}};
 store.publish(replacement,verified);
 expect(store.scheduleInputs('o3',verified)).toBeUndefined();
 expect(store.rebindReadInputs('o3',verified)).toEqual([
  {reference:{...ref('o1'),revision:2},receipt:replacement},{reference:ref('o2'),receipt:right},
 ]);
});


it('reissues a dependent read only against the corrected document without enabling an old link effect',()=>{
 const ref=(objectiveId:string,outputKey:'page'|'read_page')=>({type:'objective_output' as const,objectiveId,revision:1,outputKey});
 const objectives:BoundObjective[]=[
  {id:'o1',requirement:'catalog_search',dependsOn:[],source:'Search Google for compiler docs',authority:{kind:'search',engine:'google',query:'compiler docs',placement:'current'}},
  {id:'o2',requirement:'summarize_page',dependsOn:['o1'],source:'Find cache on this page',authority:{kind:'page_discovery',query:'cache'},input:ref('o1','page')},
  {id:'o3',requirement:'open_link',dependsOn:['o2'],source:'Open the second item',authority:{kind:'item',action:'open',position:2,placement:'current'},input:ref('o2','read_page')},
 ];
 const store=new ObjectiveOutputStore(taskId,objectives),verified=new Set(['o1','o2']);
 const page={tabId:1,windowId:1,documentId:'old',sourceKey:'a'.repeat(64)};
 const source={taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'before',outputKey:'page' as const,page};
 const read={taskId,objectiveId:'o2',revision:1,actionId:2,observationId:'first-read',outputKey:'read_page' as const,page,read:{kind:'page_match' as const,count:1}};
 store.publish(source,verified);
 store.publish(read,verified);
 expect(store.invalidate('o1',2)).toEqual(['o1','o2','o3']);
 const current={...page,documentId:'corrected'};
 store.publish({...source,revision:2,actionId:3,observationId:'corrected',page:current},verified);
 const next={...read,revision:2,actionId:4,observationId:'new-read'};
 expect(()=>store.publish(next,verified)).toThrow('Invalid verified read source');
 expect(()=>store.publish({...next,page:current},verified)).not.toThrow();
 expect(store.resolve('o3',ref('o2','read_page'),verified)).toBeUndefined();
 expect(store.resolve('o3',{...ref('o2','read_page'),revision:2},verified)).toBeUndefined();
});
