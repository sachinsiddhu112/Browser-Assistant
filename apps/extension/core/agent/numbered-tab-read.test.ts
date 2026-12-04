import {expect,it} from 'vitest';
import {numberedTabReadGraph,numberedTabReadIntent} from './numbered-tab-read';
import {ObjectiveOutputStore} from './objective-output-store';

it('composes ordinary read authorities with a typed predecessor activation, never a different tab or write',()=>{
 const find=numberedTabReadIntent('Can you switch to tab 2, then find indexes on this page?');
 const list=numberedTabReadIntent('Switch to tab 4; list the first two links');
 expect(find).toMatchObject({kind:'read',index:1,read:{authority:{kind:'page_discovery',query:'indexes'}}});
 expect(list).toMatchObject({kind:'read',index:3,read:{authority:{kind:'list',count:2}}});
 expect(numberedTabReadIntent('Switch to tab 4')).toBeUndefined();
 for(const goal of ['Switch to tab 4, then send a message','Switch to tab 4, then list the first two links and open the second',
  'Switch to tab 4 and click the first heading','Switch to tab 4; find indexes on this page; mute the page'])
  expect(numberedTabReadIntent(goal)).toEqual({kind:'unsupported'});
 if(find?.kind!=='read')throw Error('Expected read');
 const graph=numberedTabReadGraph(find,'c1');
 const [producer,consumer]=graph;
 expect(producer).toMatchObject({requirement:'navigate',authority:{kind:'activate_numbered_tab',index:1}});
 expect(consumer).toMatchObject({dependsOn:['o1'],input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}});
 const taskId=crypto.randomUUID(),store=new ObjectiveOutputStore(taskId,graph);
 const verified=new Set(['o1']);
 expect(store.resolve('o2',consumer.input!,verified)).toBeUndefined();
 const page={tabId:8,windowId:7,documentId:'pinned-document',sourceKey:'a'.repeat(64)};
 store.publish({taskId,objectiveId:'o1',revision:1,actionId:1,observationId:'fresh',outputKey:'page',page},verified);
 expect(store.resolve('o2',consumer.input!,new Set())).toBeUndefined();
 expect(store.resolve('o2',{...consumer.input!,revision:2},verified)).toBeUndefined();
 expect(store.resolve('o2',consumer.input!,verified)).toMatchObject({page});
});
