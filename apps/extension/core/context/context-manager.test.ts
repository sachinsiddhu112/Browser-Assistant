import {describe,expect,it} from 'vitest';
import {addChatNote,beginChatTurn,freshChat,type ChatNote,type PresentedCollection,type WorkingChat} from '../working-chat';
import {resolveWorkingContext,scopedWorkingContext,resolveReversibleContext,resolveRunTaskContext,resolveStructuredTurnIntent} from './context-manager';
import type {ReversibleTurn} from './reversible';

const now=5_000_000;
const collection=(tabId:number,documentId:string,age=0):PresentedCollection=>({
 id:crypto.randomUUID(),kind:'search_results',tabId,documentId,sourceKey:'a'.repeat(64),createdAt:now-age,
 items:[{id:crypto.randomUUID(),identity:'b'.repeat(64)},{id:crypto.randomUUID(),identity:'c'.repeat(64)}],
});
function append(chat:WorkingChat,input:string,note?:ChatNote,resumes?:string){
 const next=beginChatTurn(chat,input);return note?addChatNote(next.chat,next.turn.id,note,resumes):next.chat;
}
describe('relationship-scoped follow-up context',()=>{
 it('selects an explicitly mentioned older partial collection, not an unrelated newer one',()=>{
  const older=collection(7,'d-old');
  const earlier=append(freshChat(),'Show NestJS documentation results',{kind:'result',result:'Only two NestJS results were verified',collection:older,outcomeKinds:[{kind:'count',status:'partial'}]});
  const chat=append(earlier,'List React resources',{kind:'result',result:'Found React resources',collection:collection(8,'d-new')});
  const scoped=scopedWorkingContext(chat,'Open the second result you showed earlier for NestJS',{now});
  expect(scoped.collections).toEqual([older]);
  expect(scoped.local).toContain('NestJS');
  expect(scoped.local).not.toContain('React');
  expect(JSON.stringify(scoped.continuity)).not.toMatch(/NestJS|React|d-old|d-new/);
  expect(scoped.continuity?.outcomes).toEqual([{kind:'count',status:'partial'}]);
 });
 it('never promotes a historical collection for an explicit live page without exact fresh document binding',()=>{
  const earlier=append(freshChat(),'Show NestJS documentation results',{kind:'result',result:'Found results',collection:collection(7,'d-old')});
  expect(scopedWorkingContext(earlier,'Open first item from current page',{now}).collections).toEqual([]);
  expect(scopedWorkingContext(earlier,'Open first item from current page',{now,tabId:7,documentId:'new-document'}).collections).toEqual([]);
  expect(scopedWorkingContext(earlier,'Open first item from current page',{now,tabId:7,documentId:'d-old'}).collections).toHaveLength(1);
  expect(scopedWorkingContext(earlier,'Open first item from current page',{now:now+16*60_000,tabId:7,documentId:'d-old'}).collections).toHaveLength(0);
 });
 it('returns bounded eligible candidates, rejects invented references, and does not let a proposal override named evidence',()=>{
  let chat=append(freshChat(),'Find NestJS guides',{kind:'result',result:'List shown',collection:collection(1,'d1')});
  const first=chat.turns[0];
  chat=append(chat,'Find React guides',{kind:'result',result:'List shown',collection:collection(2,'d2')});
  const second=chat.turns[1];
  const goal='Open the first item shown earlier';
  expect(resolveWorkingContext(chat,goal,{now}).status).toBe('ambiguous');
  expect(resolveWorkingContext(chat,goal,{now,proposal:{reference:'fabricated'}}).status).toBe('ambiguous');
  expect(resolveWorkingContext(chat,goal,{now,proposal:{reference:first.id}})).toMatchObject({status:'selected',turn:{id:first.id}});
  expect(resolveWorkingContext(chat,goal+' for NestJS',{now,proposal:{reference:second.id}}).status).toBe('ambiguous');
  expect(scopedWorkingContext(chat,'Open a new tab and search Google for TypeScript').continuity).toBeUndefined();
 });
 it('includes only the selected turn and explicit ancestors for continuation and pending clarification',()=>{
  const base=append(freshChat(),'Open ChatGPT and prepare a draft',{kind:'result',result:'Draft is ready'});
  const noise=append(base,'Open YouTube',{kind:'result',result:'YouTube opened'});
  const question=append(noise,'Continue ChatGPT',{kind:'question',result:'Should I use the draft?',objectiveKinds:['draft']},base.turns[0].id);
  const resolved=scopedWorkingContext(question,'Yes');
  expect(resolved.resolved).toMatchObject({status:'selected',intent:'clarification_answer'});
  expect(resolved.local).toContain('ChatGPT');
  expect(resolved.local).not.toContain('YouTube');
  expect(resolved.question?.id).toBe(base.turns[0].id);
 });
 it('resolves an operation from the matching prior task without carrying unrelated changes',()=>{
  const id=crypto.randomUUID();
  const base={conversationId:id,turnId:crypto.randomUUID(),taskId:crypto.randomUUID(),status:'ready',createdAt:now-100,changes:[
   {tabId:7,documentId:'a',url:'https://github.com',property:'muted',before:false,after:true},
   {tabId:7,documentId:'a',url:'https://github.com',property:'zoom',before:1.25,after:1.5},
  ]} satisfies ReversibleTurn;
  const other={...base,taskId:crypto.randomUUID(),createdAt:now-10,changes:[
   {tabId:8,documentId:'b',url:'https://youtube.com',property:'muted',before:false,after:true},
  ]} satisfies ReversibleTurn;
  expect(resolveReversibleContext([other,base],id,'Revert the zoom change',now)).toMatchObject({status:'selected',record:{taskId:base.taskId},changes:[{property:'zoom'}]});
  expect(resolveReversibleContext([other,base],id,'Revert the mute change',now)).toEqual({status:'ambiguous'});
  expect(resolveReversibleContext([base],crypto.randomUUID(),'Revert previous changes',now)).toEqual({status:'none'});
 });
});

it('does not choose between two recent search lists after an intervening unrelated turn',()=>{
 const first=append(freshChat(),'Show NestJS results',{kind:'result',result:'List shown',collection:collection(1,'d1')});
 const second=append(first,'Show React results',{kind:'result',result:'List shown',collection:collection(2,'d2')});
 const later=append(second,'Mute this tab.',{kind:'result',result:'Tab muted.'});
 expect(resolveWorkingContext(later,'Open the first result.',{now}).status).toBe('ambiguous');
 expect(resolveWorkingContext(later,'Open the first result.',{now:now+6*60_000}).status).toBe('none');
 expect(resolveWorkingContext(second,'Open the first result.',{now}).status).toBe('selected');
 const choice=resolveWorkingContext(later,'Open the first result.',{now,selectedByUser:first.turns[0].id});
 expect(choice).toMatchObject({status:'selected',turn:{id:first.turns[0].id}});
 expect(resolveWorkingContext(later,'Open the first result.',{now,selectedByUser:later.turns[2].id}).status).toBe('ambiguous');
});

describe('Run task relationship reader',()=>{
 it('fetches only the selected task, joins same-revision evidence, and excludes unrelated turns from its projection',async()=>{
  const source=append(freshChat(),'Find NestJS documentation',{kind:'result',result:'source marker'});
  const partial=append(source,'List NestJS documentation results',{kind:'result',result:'selected marker',collection:collection(7,'doc')});
  const stale=append(partial,'Earlier follow-up',{kind:'result',result:'stale evidence marker'});
  const unrelated=append(stale,'Open a different topic',{kind:'result',result:'unrelated marker'});
  const [origin,selected,old,other]=unrelated.turns;
  const taskId=crypto.randomUUID(),fakeTaskId=crypto.randomUUID(),objectiveId=taskId+':o1';
  const calls:string[]=[];
  const scope={taskId,conversationId:unrelated.id,turnId:selected.id};
  const r=await resolveRunTaskContext(unrelated,'Open the second result you showed earlier for NestJS',{now},async()=>({
   linksByTurn:async(chatId,turnId)=>{
    calls.push('turn');expect(chatId).toBe(unrelated.id);expect(turnId).toBe(selected.id);
    return [{id:'continue',taskId,turnId,relation:'continued'},{id:'reference',taskId:fakeTaskId,turnId,relation:'referenced'}];
   },
   linksByTask:async(value)=>{
    calls.push('links');expect(value).toEqual(scope);
    return [{id:'root',taskId,turnId:origin.id,relation:'originated'},
     {id:'continue',taskId,turnId:selected.id,relation:'continued'},
     {id:'stale',taskId,turnId:old.id,relation:'continued'},
     {id:'report',taskId,turnId:other.id,relation:'reported'}];
   },
   listObjectives:async(value)=>{
    calls.push('objectives');expect(value).toEqual(scope);
    return [{id:objectiveId,taskId,revision:2,requirement:'list_items',dependsOn:[],status:'verified'}];
   },
   receipts:async(id)=>{
    calls.push('receipts');expect(id).toBe(taskId);
    return [{id:'old',taskId,objectiveId,objectiveRevision:1,actionAttemptId:'old',
     executedInTurnId:old.id,operation:'list_items',createdAt:now}];
   },
  }));
  expect(calls).toEqual(['turn','links','objectives','receipts']);
  expect(r.local).toContain('source marker');
  expect(r.local).toContain('selected marker');
  expect(r.local).not.toMatch(/stale evidence marker|unrelated marker/);
  expect(JSON.stringify(r.continuity)).not.toContain(taskId);
 });
 it('does not load history for a fresh task',async()=>{
  const chat=append(freshChat(),'Find NestJS',{kind:'result',result:'public docs'});
  let access=0;
  const r=await resolveRunTaskContext(chat,'Open a new tab',{now},async()=>{access++;return undefined});
  expect(access).toBe(0);
  expect(r.local).toBeUndefined();
  expect(r.resolved.status).toBe('none');
 });
});

it('uses pending linked requirements before selecting a recent unrelated turn',async()=>{
 const first=append(freshChat(),'Open ChatGPT and draft a prompt',{kind:'result',result:'Original draft ready'});
 const chat=append(first,'Open YouTube',{kind:'result',result:'Unrelated video'});
 const [origin,other]=chat.turns;
 const taskId=crypto.randomUUID();
 const link={id:'origin',turnId:origin.id,taskId,relation:'originated' as const};
 const reader={
  linksByTurn:async(_chatId:string,turnId:string)=>turnId===origin.id?[link]:[],
  linksByTask:async()=>[link],
  listObjectives:async()=>[
   {id:taskId+':o1',taskId,requirement:'draft',revision:1,status:'verified' as const,dependsOn:[]},
   {id:taskId+':o2',taskId,requirement:'send_prompt',revision:1,status:'pending' as const,dependsOn:['o1']},
  ],
  receipts:async()=>[],
 };
 const resolved=await resolveRunTaskContext(chat,'Now submit it',{now},async()=>reader);
 expect(resolved.resolved).toMatchObject({status:'selected',turn:{id:origin.id}});
 expect(resolved.local).toContain('Original draft');
 expect(resolved.local).not.toContain('Unrelated video');
 expect(other.id).not.toBe(origin.id);
});

it('does not load historical collections for a fresh named-site search with an internal ordinal',async()=>{
 const command='Open Google in a new tab, search for NestJS documentation, list the first three results, and open the second result.';
 let chat=append(freshChat(),command,{kind:'result',result:'First earlier list',collection:collection(1,'old-1')});
 chat=append(chat,command,{kind:'result',result:'Second earlier list',collection:collection(2,'old-2')});
 let accesses=0;
 const result=await resolveRunTaskContext(chat,command,{now},async()=>{accesses++;return undefined});
 expect(result.resolved).toMatchObject({status:'none',intent:'new_task'});
 expect(result.collections).toEqual([]);
 expect(accesses).toBe(0);
 expect(resolveWorkingContext(chat,'Open the second result you showed earlier',{now}).status).toBe('ambiguous');
});

it.each([
 'Search Google for NestJS documentation, list the first three results, and open the second result.',
 'Search YouTube for JavaScript event loop and play the first video.',
 'Search for React documentation and open the first result.',
 'Open a new tab and search for Redis Sentinel, then open the third result.',
])('isolates the new result scope for %s',async command=>{
 let chat=append(freshChat(),'Find NestJS documentation',{kind:'result',result:'Earlier list',collection:collection(1,'old-1')});
 chat=append(chat,'Find React documentation',{kind:'result',result:'Another list',collection:collection(2,'old-2')});
 let accessed=0;
 const scoped=await resolveRunTaskContext(chat,command,{now},async()=>{accessed++;return undefined});
 expect(scoped.resolved).toMatchObject({status:'none',intent:'new_task'});
 expect(scoped.collections).toEqual([]);
 expect(accessed).toBe(0);
});

it('distinguishes fresh task outputs, current pages and earlier collections',()=>{
 const chat=freshChat();
 expect(resolveStructuredTurnIntent(chat,'Search Google for NestJS documentation, then open the second result.')).toMatchObject({relationship:'new_task',reference:{scope:'task_output'}});
 expect(resolveStructuredTurnIntent(chat,'Open first item from current page')).toMatchObject({relationship:'reference_previous_item',reference:{scope:'current_page'}});
 expect(resolveStructuredTurnIntent(chat,'Open the second result you showed earlier')).toMatchObject({relationship:'reference_previous_item',reference:{scope:'historical_collection'}});
});

it('keeps authored current-document references out of historical resolution',()=>{
 const chat=append(freshChat(),'Show documentation results',{kind:'result',result:'Results listed',collection:collection(3,'old-doc')});
 for(const command of [
  'Within this page, open the article whose title contains “previous results”',
  'Open the link with the title “Undo the previous change”',
 ]){
  expect(resolveStructuredTurnIntent(chat,command)).toMatchObject({relationship:'new_task',reference:{scope:'current_page'}});
  expect(scopedWorkingContext(chat,command,{now}).collections).toEqual([]);
 }
 expect(resolveStructuredTurnIntent(chat,'Search Google for “Python previous releases”, then open the second result.')).toMatchObject({
  relationship:'new_task',reference:{scope:'task_output'},
 });
});

it('routes explicitly named references to the earlier list even when title words look like tab instructions',()=>{
 const earlier=collection(3,'old-doc');
 const chat=append(freshChat(),'Show documentation results',{kind:'result',result:'Results listed',collection:earlier});
 const command='Open the link titled “Current tab settings” from the earlier list';
 expect(resolveStructuredTurnIntent(chat,command)).toMatchObject({relationship:'reference_previous_item',reference:{scope:'historical_collection'}});
 expect(scopedWorkingContext(chat,command,{now}).collections).toEqual([earlier]);
});
it('treats a list produced and consumed in the same command as fresh even with old lists',()=>{
 const first=append(freshChat(),'Show TypeScript results',{kind:'result',result:'Results listed',collection:collection(3,'doc-a')});
 const chat=append(first,'Show React results',{kind:'result',result:'Results listed',collection:collection(4,'doc-b')});
 const command='Show the first four videos and play the last one shown';
 expect(resolveStructuredTurnIntent(chat,command)).toMatchObject({relationship:'new_task',reference:{scope:'task_output'}});
 expect(scopedWorkingContext(chat,command,{now}).collections).toEqual([]);
});

it('keeps retained-source reads out of working history and does not use read terms to pick a historical tab',async()=>{
 const id1=crypto.randomUUID(),id2=crypto.randomUUID();
 const original=append(freshChat(),'Open React documentation',{kind:'result',result:'Page opened',resourceId:id1});
 const chat=append(original,'Open closures guide',{kind:'result',result:'Page opened',resourceId:id2});
 const history=async()=>{throw Error('A navigation-source read must not touch historical task storage')};
 expect((await resolveRunTaskContext(chat,'Return to the original source tab and find closures on this page',{},history)).resolved)
  .toEqual({status:'none',intent:'reference_previous_page',candidates:[]});
 expect(resolveWorkingContext(chat,'Return to the React documentation tab and find closures on this page'))
  .toMatchObject({status:'selected',turn:{note:{resourceId:id1}}});
 expect(resolveWorkingContext(chat,'Return to the Redis documentation tab and find closures on this page').status).toBe('none');
 expect(resolveWorkingContext(chat,'Return to a previous website and find closures on this page').status).toBe('ambiguous');
 expect(resolveWorkingContext(chat,'Return to a previous website and find closures on this page',{selectedByUser:original.turns[0].id}))
  .toMatchObject({status:'selected',turn:{note:{resourceId:id1}}});
});

it('classifies exact saved-read continuations without loading unrelated history or a pending clarification',async()=>{
 const earlier=append(freshChat(),'Show TypeScript results',{kind:'result',result:'Found results',collection:collection(7,'doc')});
 const chat=append(earlier,'Continue ChatGPT',{kind:'question',result:'Should I use the draft?'});
 let queries=0;
 for(const input of ['Retry only the failed step.','Use the corrected result and continue.','Continue the unfinished task without opening another tab.']){
  expect(resolveStructuredTurnIntent(chat,input)).toMatchObject({relationship:'continue_task',reference:{scope:'current_page'}});
  const scoped=await resolveRunTaskContext(chat,input,{now},async()=>{queries++;return undefined});
  expect(scoped.resolved).toEqual({status:'none',intent:'continue_task',candidates:[]});
  expect(scoped.local).toBeUndefined();
  expect(scoped.continuity).toBeUndefined();
 }
 expect(queries).toBe(0);
});

it('binds a topic-qualified ordinal only to a collection from the requested topic',async()=>{
 const redis=collection(8,'redis');
 const older=append(freshChat(),'Search Google for Redis streams',{kind:'result',result:'Redis list shown',collection:redis});
 const chat=append(older,'Search Google for React hooks',{kind:'result',result:'React list shown',collection:collection(9,'react')});
 const command='Open the second result from the earlier search about Redis streams';
 expect(resolveStructuredTurnIntent(chat,command)).toMatchObject({reference:{scope:'historical_collection'}});
 const scope=scopedWorkingContext(chat,command,{now});
 expect(scope.collections).toEqual([redis]);
 expect(scope.local).toBeUndefined();
 expect(scope.sources).toEqual([]);
 expect(scopedWorkingContext(chat,'Open the second result from the earlier search about Kafka',{now}).collections).toEqual([]);
 const unexpectedHistory=async()=>{throw Error('An unresolved topic must not look up unrelated history');};
 const result=await resolveRunTaskContext(chat,'Open the second result from the earlier search about Kafka',{now},unexpectedHistory);
 expect(result.resolved.status).toBe('none');
});

it('keeps competing same-topic references ambiguous and ignores a stale selection',()=>{
 const first=append(freshChat(),'Find Redis docs',{kind:'result',result:'Results listed',collection:collection(7,'r1')});
 const chat=append(first,'Find Redis tutorials',{kind:'result',result:'Results listed',collection:collection(8,'r2')});
 const command='Open the second result from the list about Redis';
 expect(resolveWorkingContext(chat,command,{now}).status).toBe('ambiguous');
 expect(resolveWorkingContext(chat,command,{now:now+6*60_000,selectedByUser:first.turns[0].id}).status).toBe('none');
});

it('filters an indirect reading reference to earlier resources with verified read evidence',()=>{
 const resourceId=crypto.randomUUID();
 const read=append(freshChat(),'Find indexes on this documentation page',{
  kind:'result',result:'Found indexes',resourceId,objectiveKinds:['page_task'],outcomeKinds:[{kind:'action',status:'verified'}],
 });
 const chat=append(read,'Open another documentation page',{
  kind:'result',result:'Opened the page',resourceId:crypto.randomUUID(),objectiveKinds:['navigation'],outcomeKinds:[{kind:'action',status:'verified'}],
 });
 const resolved=resolveWorkingContext(chat,'Return to the documentation page we were reading before; then find retries on this page',{now});
 expect(resolved).toMatchObject({status:'selected',turn:{note:{resourceId}}});
});

it('matches an earlier page title or exact resource identity and preserves ambiguous titles',()=>{
 const alpha=crypto.randomUUID(),beta=crypto.randomUUID();
 const first=append(freshChat(),'Open https://example.com/alpha in this tab',{kind:'result',result:'Opened',resourceId:alpha});
 const chat=append(first,'Open https://example.com/beta in this tab',{kind:'result',result:'Opened',resourceId:beta});
 const options={historicalPages:new Map([
  [alpha,{title:'Storage handbook',restoreUrl:'https://example.com/alpha'}],
  [beta,{title:'Storage handbook',restoreUrl:'https://example.com/beta'}],
 ])};
 expect(resolveWorkingContext(chat,'Return to the Storage handbook page and list the first two links',options).status).toBe('ambiguous');
 expect(resolveWorkingContext(chat,'Return to page '+alpha+' and list the first two links',options)).toMatchObject({status:'selected',turn:{note:{resourceId:alpha}}});
 expect(resolveWorkingContext(chat,'Return to https://example.com/beta',options)).toMatchObject({status:'selected',turn:{note:{resourceId:beta}}});
});
