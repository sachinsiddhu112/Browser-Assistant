import {expect,it} from 'vitest';
import {eligibleRetainedSource,retainedSourceReadGraph,retainedSourceReadIntent} from './retained-source-read';
import {ObjectiveOutputStore} from './objective-output-store';
import {sameNavigationSource,type NavigationSource} from '../context/navigation-provenance';

it('binds an explicit read to its own producer without importing a tab or page address from the request',()=>{
 const intent=retainedSourceReadIntent('Please return to the original source tab, then find indexes on this page');
 expect(intent).toMatchObject({kind:'provenance',scope:'page',source:'Please return to the original source tab',
  read:{authority:{kind:'page_discovery',query:'indexes'}}});
 expect(retainedSourceReadIntent('Return to the page we came from and list the first two links')).toMatchObject({
  kind:'provenance',read:{authority:{kind:'list',count:2}}});
 expect(retainedSourceReadIntent('Return to the earlier documentation tab and list the first two links')).toMatchObject({
  kind:'historical',target:'the earlier documentation tab',read:{authority:{kind:'list',count:2}}});
 expect(retainedSourceReadIntent('Return to the video results I came from and find closures on this page')).toMatchObject({
  kind:'provenance',scope:'video'});
 for(const goal of ['Return to the original source tab and send an email','Return to the original source tab and search Google for React in this tab',
  'Return to the original source tab and list the first two links and open GitHub',
  'Return to the original source tab and find indexes on this page; mute the tab'])
  expect(retainedSourceReadIntent(goal)).toBeUndefined();
 if(!intent)throw Error('No verified intent');
 const graph=retainedSourceReadGraph(intent,'c1');
 const [producer,consumer]=graph;
 expect(producer).toMatchObject({requirement:'navigate',target:'c1',authority:{kind:'restore_search'}});
 expect(consumer).toMatchObject({dependsOn:['o1'],input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}});
 const taskId=crypto.randomUUID(),store=new ObjectiveOutputStore(taskId,graph);
 const verified=new Set(['o1']),ref=consumer.input!;
 expect(store.resolve('o2',ref,verified)).toBeUndefined();
 const page={tabId:3,windowId:2,documentId:'retained-document',sourceKey:'a'.repeat(64)};
 store.publish({taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'fresh',outputKey:'page',page},verified);
 expect(store.resolve('o2',{...ref,revision:2},verified)).toBeUndefined();
 expect(store.resolve('o2',ref,verified)).toMatchObject({page});
});

it('demands the retained source, exact action provenance and correct scope, never a reopen address',()=>{
 const receipt={taskId:crypto.randomUUID(),objectiveId:'o2',actionId:2,createdAt:123,operation:'open_link' as const,
  placement:'new' as const,rank:2,itemKey:'a'.repeat(64),objectiveRevision:1};
 const source={engine:'page',sourceKey:'b'.repeat(64),sourceTabId:7,sourceDocumentId:'original',receipt} satisfies NavigationSource;
 expect(eligibleRetainedSource(source,'page')).toBe(true);
 expect(eligibleRetainedSource(source,'video')).toBe(false);
 expect(eligibleRetainedSource({...source,receipt:undefined},'page')).toBe(false);
 expect(eligibleRetainedSource({engine:'google',url:'https://www.google.com/search?q=react',receipt},'results')).toBe(false);
 expect(eligibleRetainedSource({engine:'youtube',url:'https://www.youtube.com/results?search_query=react',sourceTabId:7,sourceDocumentId:'original',receipt},'video')).toBe(true);
 expect(sameNavigationSource(source,structuredClone(source))).toBe(true);
 for(const changed of [
  {...source,sourceKey:'c'.repeat(64)},
  {...source,sourceDocumentId:'replacement'},
  {...source,sourceTabId:8},
  {...source,receipt:{...receipt,objectiveRevision:2}},
  {...source,receipt:{...receipt,actionId:3}},
  {...source,receipt:{...receipt,taskId:crypto.randomUUID()}},
  {...source,receipt:undefined},
 ])expect(sameNavigationSource(source,changed)).toBe(false);
});

it('extends the selected historical page into a bounded graph without changing source authority',()=>{
 const positive=[
  'Return to the earlier documentation tab; then find indexes on this page; then find retries on this page',
  'Return to the original source tab; then summarize the second section in two points; then open a new tab; then search Google for that topic in this tab',
 ];
 for(const command of positive){
  const i=retainedSourceReadIntent(command);
  expect(i).toBeDefined();
  const graph=retainedSourceReadGraph(i!,'c1');
  expect(()=>new ObjectiveOutputStore(crypto.randomUUID(),graph)).not.toThrow();
 }
 const graph=retainedSourceReadGraph(retainedSourceReadIntent(positive[0])!,'c1');
 expect(graph[2]).toMatchObject({id:'o3',dependsOn:['o2','o1'],input:{objectiveId:'o2',outputKey:'read_page'},
  additionalInputs:[{objectiveId:'o1',outputKey:'page'}]});
 const reviewed=retainedSourceReadGraph(retainedSourceReadIntent(positive[1])!,'c1');
 expect(reviewed[3]).toMatchObject({authority:{kind:'search',engine:'google',section:{producer:'o2',targetTabProducer:'o3',position:2}},
  input:{objectiveId:'o2',evidence:'section'},additionalInputs:[{objectiveId:'o3',outputKey:'tab'}]});
 for(const command of [
  'Return to the earlier documentation tab; then find indexes on this page; then send a message',
  'Return to the earlier documentation tab; then summarize the second section in two points; then search this website for that topic',
  'Return to the earlier documentation tab; then summarize this page; then search Google for that topic',
  'Return to the earlier documentation tab; then list the first two links; then open GitHub',
 ])expect(retainedSourceReadIntent(command)).toBeUndefined();
});

it('binds a final original-tab setting to the restored page after a search in another tab',()=>{
 const intent=retainedSourceReadIntent('Return to the React documentation tab, summarize the second section in two points; then search YouTube for tutorials about that section in a new tab; then mute the original tab.');
 expect(intent).toBeDefined();
 const graph=retainedSourceReadGraph(intent!,'site-1');
 expect(graph.at(-1)).toMatchObject({
  authority:{kind:'tab',operation:'mute',originalResource:true},
  dependsOn:['o3','o1'],input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'},
 });
});
