import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import type {ContextJournal,Task} from '../../apps/extension/core/context/contracts';

const fromExtension=createRequire(resolve('apps/extension/package.json'));
const ts:typeof import('typescript')=fromExtension('typescript');
const fixtureOrigin='https://journal.fixture.test';
const journalModule=fixtureOrigin+'/journal.js';
const tables=['conversations','conversationTurns','turnTaskLinks','tasks','objectives','actionAttempts','actionReceipts'];
test.use({channel:'chromium'});

test.beforeEach(async({page})=>{
 const directory=resolve('apps/extension/core/context');
 const [journal,contracts]=await Promise.all(['indexeddb.ts','contracts.ts'].map(async file=>
  ts.transpileModule(await readFile(resolve(directory,file),'utf8'),{
   compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},
  }).outputText));
 await page.route(fixtureOrigin+'/**',route=>{
  const pathname=new URL(route.request().url()).pathname;
  if(pathname==='/journal.js'||pathname==='/contracts')return route.fulfill({
   contentType:'text/javascript',body:pathname==='/journal.js'?journal:contracts,
  });
  return route.fulfill({contentType:'text/html',body:'<!doctype html><title>IndexedDB fixture</title>'});
 });
 await page.goto(fixtureOrigin);
});

for(const legacyVersion of [1,2])test('upgrades an interrupted v'+legacyVersion+' journal atomically and keeps evidence non-executable',async({page})=>{
 const r=await page.evaluate(async({journalModule,tables,legacyVersion})=>{
  const req=<T>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  const name='migration-fixture-'+legacyVersion;
  const open=indexedDB.open(name,legacyVersion);
  open.onupgradeneeded=()=>{
   for(const table of tables)open.result.createObjectStore(table,{keyPath:'id'});
  };
  const v1=await req(open);
  const timestamp=Date.now();
  const scope={conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const {conversationId,taskId,turnId}=scope;
  const id=taskId+':1',objectiveId=taskId+':o1';
  const transaction=v1.transaction(tables,'readwrite');
  const committed=new Promise<void>((resolve,reject)=>{
   transaction.oncomplete=()=>resolve();transaction.onabort=()=>reject(transaction.error);
  });
  const row=(store:string,value:object)=>transaction.objectStore(store).add(value);
  row('conversations',{id:conversationId,mode:'durable',schemaVersion:legacyVersion,createdAt:timestamp,updatedAt:timestamp});
  row('conversationTurns',{id:turnId,conversationId,createdAt:timestamp});
  row('tasks',{id:taskId,conversationId,originTurnId:turnId,status:'running',createdAt:timestamp,updatedAt:timestamp});
  row('turnTaskLinks',{id:taskId+':'+turnId,turnId,taskId,relation:'originated'});
  row('objectives',{id:objectiveId,taskId,requirement:'navigate',dependsOn:[],revision:1,status:'pending'});
  row('actionAttempts',{id,taskId,objectiveId,executedInTurnId:turnId,operation:'navigate',status:'dispatching',createdAt:timestamp,dispatchedAt:timestamp});
  await committed;
  const {createIndexedJournal}=await import(journalModule);
  const db:ContextJournal=createIndexedJournal(indexedDB,name);
  // Holding the old connection open cannot revive an operation whose journal open failed.
  const blocked=await db.pendingAttempts(scope).then(()=>false,(e:Error)=>e.message.includes('open in another session'));
  v1.close();
  const old=await db.pendingAttempts(scope);
  const wrongScope=await db.pendingAttempts({...scope,conversationId:crypto.randomUUID()}).then(()=>false,()=>true);
  await db.markInterrupted(scope,id);
  await db.markInterrupted(scope,id);
  const interrupted=await db.pendingAttempts(scope);
  const replay=await db.record(scope,{taskId,actionId:2,operation:'navigate',objectiveId:'o1',phase:'dispatching',
   objectives:[{id:'o1',requirement:'navigate',dependsOn:[]}]}).then(()=>false,(e:Error)=>e.message.includes('No action was replayed'));
  await db.finish(scope,'completed');
  const receipts=await db.receipts(taskId);
  const preserved=await db.recent(conversationId);
  const active=await req(indexedDB.open(name));
  const version=active.version;
  const stored=active.transaction(['conversations','actionAttempts'],'readonly');
  const schema=await req(stored.objectStore('conversations').get(conversationId));
  const index=stored.objectStore('actionAttempts').index('by_task_status').keyPath;
  active.close();
  await db.removeConversation(conversationId);
  return {blocked,wrongScope,old,interrupted,replay,receipts,preserved,version,schema,index,after:await db.recent(conversationId)};
 },{journalModule,tables,legacyVersion});
 expect(r).toMatchObject({blocked:true,wrongScope:true,old:[{status:'dispatching'}],interrupted:[{status:'uncertain'}],replay:true,
  receipts:[],preserved:[{status:'uncertain'}],version:3,schema:{schemaVersion:3},index:['taskId','status'],after:[]});
});

test('blocks dispatch before dependencies, rolls back a mismatched receipt, and serializes attempt IDs',async({page})=>{
 const result=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'rollback-fixture');
  const scope={conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  await journal.begin(scope);
  const objectives=[{id:'o1',requirement:'tab',dependsOn:[]},{id:'o2',requirement:'navigate',dependsOn:['o1']}];
  const dispatch={taskId:scope.taskId,actionId:2,objectiveId:'o2',operation:'navigate',phase:'dispatching' as const,objectives};
  const premature=await journal.record(scope,dispatch).then(()=>false,()=>true);
  const clean=!(await journal.pendingAttempts(scope)).length;
  const dependency={...dispatch,actionId:1,objectiveId:'o1',operation:'tab'};
  await journal.record(scope,dependency);
  await journal.record(scope,{...dependency,phase:'verified',objectiveVerified:true});
  const race=await Promise.allSettled([journal.record(scope,dispatch),journal.record(scope,dispatch)]);
  const badReceipt=await journal.record(scope,{...dispatch,operation:'tab',phase:'verified',objectiveVerified:true}).then(()=>false,()=>true);
  const pending=await journal.pendingAttempts(scope),before=await journal.receipts(scope.taskId);
  await journal.record(scope,{...dispatch,phase:'verified',objectiveVerified:true});
  return {premature,clean,race:race.map(x=>x.status).sort(),badReceipt,pending:pending.map(row=>row.status),
   before:before.map(row=>row.operation),after:(await journal.receipts(scope.taskId)).map(row=>row.operation)};
 },journalModule);
 expect(result).toEqual({premature:true,clean:true,race:['fulfilled','rejected'],badReceipt:true,pending:['dispatching'],
  before:['tab'],after:['tab','navigate']});
});

test('prunes only safe completed history; partial and uncertain evidence survive retention',async({page})=>{
 const result=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  let t=Date.now();
  const journal:ContextJournal=createIndexedJournal(indexedDB,'retention-fixture',()=>t);
  const conversationId=crypto.randomUUID();
  const scope=()=>({conversationId,taskId:crypto.randomUUID(),turnId:crypto.randomUUID()});
  const completed=scope(),partial=scope(),pending=scope();
  await journal.begin(completed);
  const completedEvent={taskId:completed.taskId,actionId:1,objectiveId:'o1',operation:'navigate',
   objectives:[{id:'o1',requirement:'navigate',dependsOn:[]}]};
  await journal.record(completed,{...completedEvent,phase:'dispatching'});
  await journal.record(completed,{...completedEvent,phase:'verified',objectiveVerified:true});
  await journal.finish(completed,'completed');
  await journal.begin(partial);await journal.finish(partial,'partial');
  await journal.begin(pending);
  const dispatch={taskId:pending.taskId,actionId:1,objectiveId:'o1',operation:'navigate',phase:'dispatching' as const,
   objectives:[{id:'o1',requirement:'navigate',dependsOn:[]}]};
  await journal.record(pending,dispatch);await journal.finish(pending,'completed');
  t+=31*24*60*60*1000;
  await journal.begin(scope());
  const rows=await journal.recent(conversationId);
  return {gone:!rows.some(x=>x.id===completed.taskId),partial:rows.find(x=>x.id===partial.taskId)?.status,
   pending:rows.find(x=>x.id===pending.taskId)?.status};
 },journalModule);
 expect(result).toEqual({gone:true,partial:'partial',pending:'uncertain'});
});

test('enforces the task cap by evicting safe completed records before refusing to discard unfinished work',async({page})=>{
 const result=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const name='capacity-fixture';
  const timestamp=Date.now();
  const journal:ContextJournal=createIndexedJournal(indexedDB,name,()=>timestamp);
  const conversationId=crypto.randomUUID();
  const scope=()=>({conversationId,taskId:crypto.randomUUID(),turnId:crypto.randomUUID()});
  const evictable=scope();
  await journal.begin(evictable);
  await journal.finish(evictable,'cancelled');
  const open=indexedDB.open(name);
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
   open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
  });
  const tx=db.transaction(['tasks','conversationTurns','turnTaskLinks'],'readwrite');
  const committed=new Promise<void>((resolve,reject)=>{
   tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
  });
  for(let i=0;i<159;i++){
   const {taskId,turnId}=scope();
   tx.objectStore('tasks').add({id:taskId,conversationId,originTurnId:turnId,status:'partial',createdAt:timestamp,updatedAt:timestamp});
   tx.objectStore('conversationTurns').add({id:turnId,conversationId,createdAt:timestamp});
   tx.objectStore('turnTaskLinks').add({id:taskId+':'+turnId,taskId,turnId,relation:'originated'});
  }
  await committed;db.close();
  const retained=scope();
  await journal.begin(retained);
  const next=await journal.begin(scope()).then(()=>false,(error:Error)=>error.message.includes('full of unfinished work'));
  const observed=await new Promise<IDBDatabase>((resolve,reject)=>{
   const request=indexedDB.open(name);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
  const tx2=observed.transaction('tasks');
  const request=tx2.objectStore('tasks').getAll();
  const found=await new Promise<Task[]>((resolve,reject)=>{
   request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
  observed.close();
  return {next,count:found.length,completedGone:!found.some(row=>row.id===evictable.taskId),
   retained:found.some(row=>row.id===retained.taskId),partial:found.filter(row=>row.status==='partial').length};
 },journalModule);
 expect(result).toEqual({next:true,count:160,completedGone:true,retained:true,partial:159});
});

test('links follow-up provenance, preserves receipts, and atomically invalidates only the corrected branch',async({page})=>{
 const result=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'revision-fixture');
  const scope={conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const nextScope=()=>({...scope,turnId:crypto.randomUUID()});
  const blocked=(work:Promise<unknown>)=>work.then(()=>false,()=>true);
  const initial=[
   {id:'o1',requirement:'navigation',dependsOn:[]},
   {id:'o2',requirement:'draft',dependsOn:['o1']},
   {id:'o3',requirement:'zoom',dependsOn:[]},
   {id:'o4',requirement:'response',dependsOn:['o2']},
  ];
  const event=(actionId:number,objectiveId:string,objectiveRevision?:number,objectives=initial)=>({
   taskId:scope.taskId,actionId,objectiveId,operation:'observe',objectives,objectiveRevision,phase:'dispatching' as const,
  });
  await journal.begin(scope);
  for(const [i,id] of ['o1','o2','o3'].entries()){
   const next=event(i+1,id);
   await journal.record(scope,next);
   await journal.record(scope,{...next,phase:'verified',objectiveVerified:true});
  }
  await journal.finish(scope,'partial');
  const reader=nextScope();
  await journal.linkTurn(reader,'referenced');
  const deniedReference=await blocked(journal.record(reader,event(4,'o4')));
  const correction=nextScope();
  await journal.begin({...correction,taskId:crypto.randomUUID()});
  await journal.linkTurn(correction,'corrected');
  const crossConversation=await blocked(journal.linkTurn({...nextScope(),conversationId:crypto.randomUUID()},'continued'));
  const blockedOldTurn=await blocked(journal.finish(scope,'completed'));
  const invalidGraph=await blocked(journal.reviseObjectives(correction,{expectedRevision:1,objectives:[...initial].reverse()}));
  const badConfig=await blocked(journal.reviseObjectives(correction,{expectedRevision:1,objectives:initial.slice(1)}));
  const before=await journal.listObjectives(correction);
  const revise={expectedRevision:1,objectives:initial,changedObjectiveIds:['o1']};
  const race=await Promise.allSettled([journal.reviseObjectives(correction,revise),journal.reviseObjectives(correction,revise)]);
  const after=await journal.listObjectives(correction);
  const blockedDependent=await blocked(journal.record(correction,event(4,'o4',2)));
  const blockedRepeat=await blocked(journal.record(correction,event(4,'o1',2)));
  await journal.finish(correction,'completed');
  const history=await journal.objectiveHistory(correction,'o2');
  const receipts=await journal.receipts(scope.taskId);
  const taskLinks=await journal.linksByTask(scope);
  const turnLinks=await journal.linksByTurn(scope.conversationId,correction.turnId);
  const task=(await journal.recent(scope.conversationId)).find(row=>row.id===scope.taskId);
  const map=(rows:typeof before)=>Object.fromEntries(rows.map(o=>[o.id.split(':').at(-1),[o.revision,o.status]]));
  await journal.removeConversation(scope.conversationId);
  return {deniedReference,crossConversation,blockedOldTurn,invalidGraph,badConfig,blockedDependent,blockedRepeat,
   before:map(before),after:map(after),race:race.map(x=>x.status).sort(),history:history.map(o=>[o.revision,o.status]),
   receipts:receipts.map(r=>r.objectiveRevision),taskStatus:task?.status,taskRevision:task?.revision,
   taskLinkCount:taskLinks.length,turnLinkCount:turnLinks.length,cleared:await journal.linksByTurn(scope.conversationId,correction.turnId)};
 },journalModule);
 expect(result).toMatchObject({deniedReference:true,crossConversation:true,blockedOldTurn:true,invalidGraph:true,badConfig:true,
  blockedDependent:true,blockedRepeat:true,race:['fulfilled','rejected'],
  before:{o1:[1,'verified'],o2:[1,'verified'],o3:[1,'verified'],o4:[1,'pending']},
  after:{o1:[2,'needs_review'],o2:[2,'needs_review'],o3:[1,'verified'],o4:[2,'pending']},
  history:[[1,'verified'],[2,'needs_review']],receipts:[1,1,1],taskStatus:'partial',taskRevision:2,
  taskLinkCount:3,turnLinkCount:2,cleared:[]});
});

test('provides a bounded cross-conversation review without moving or dispatching interrupted tasks',async({page})=>{
 const result=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  let t=Date.now();
  const journal:ContextJournal=createIndexedJournal(indexedDB,'interrupted-review-fixture',()=>t++);
  const newScope=()=>({conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()});
  const earlier=newScope(),later=newScope(),done=newScope();
  await journal.begin(earlier);
  const dispatch={taskId:earlier.taskId,actionId:1,objectiveId:'o1',phase:'dispatching' as const,operation:'type',
   objectives:[{id:'o1',dependsOn:[],requirement:'draft'}]};
  await journal.record(earlier,dispatch);
  await journal.finish(earlier,'completed');
  await journal.begin(later);
  await journal.begin(done);await journal.finish(done,'completed');
  const referenced={...earlier,turnId:crypto.randomUUID()};
  await journal.linkTurn(referenced,'reported');
  const refused=await journal.linkTurn({...earlier,turnId:crypto.randomUUID()},'corrected').then(()=>false,()=>true);
  const reviewed=await journal.recentInterrupted(2);
  const pending=await journal.pendingAttempts(earlier);
  return {refused,reviewed,pendingStatus:pending[0]?.status,bounded:(await journal.recentInterrupted(1)).length};
 },journalModule);
 expect(result).toMatchObject({refused:true,pendingStatus:'dispatching',bounded:1,reviewed:[
  {status:'running',pendingCount:0,receiptCount:0,objectiveSummaries:[]},
  {status:'uncertain',pendingCount:1,receiptCount:0,objectiveSummaries:[{requirement:'draft',revision:1}],
   pendingAttempts:[{operation:'type',status:'dispatching',objectiveRevision:1}]},
 ]});
 expect(JSON.stringify(result.reviewed)).not.toMatch(/tabId|documentId|https|authorization|executedInTurnId/);
});

for(const [requirement,operation] of [['summarize_page','page_summary'],['list_items','list_items']] as const)
test('claims only a positively pending '+requirement+' after reopening the journal without replay',async({page})=>{
 const eligibleTaskId=await page.evaluate(async({moduleUrl,requirement})=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'read-only-continuation-reload');
  const scope={conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  await journal.begin(scope);
  await journal.stageObjectives(scope,[{id:'o1',requirement,dependsOn:[]}]);
  await journal.bindReadOnlyIntent(scope,'o1','1'.repeat(64));
  await journal.finish(scope,'partial');
  return scope.taskId;
 },{moduleUrl:journalModule,requirement});
 await page.reload();
 const result=await page.evaluate(async({moduleUrl,requirement,operation,eligibleTaskId})=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const reopened:ContextJournal=createIndexedJournal(indexedDB,'read-only-continuation-reload');
  const visibleAfterReload=(await reopened.recentInterrupted()).some(row=>row.taskId===eligibleTaskId&&row.readOnlyContinuation?.requirement===requirement);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'read-only-continuation-fixture');
  const fresh=()=>({conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()});
  const graph=[{id:'o1',requirement:'navigate',dependsOn:[]},{id:'o2',requirement,dependsOn:['o1']}];
  const rejected=(work:Promise<unknown>)=>work.then(()=>false,()=>true);
  async function setup(){const scope=fresh();await journal.begin(scope);await journal.stageObjectives(scope,graph);return scope}
  const running=await setup(),dependency=await setup(),uncertain=await setup(),blocked=await setup(),legacy=await setup();
  const fingerprint='1'.repeat(64);
  for(const scope of [running,dependency,uncertain,blocked])await journal.bindReadOnlyIntent(scope,'o2',fingerprint);
  const legacyEvent={taskId:legacy.taskId,actionId:1,objectiveId:'o1',operation:'navigate',objectives:graph};
  await journal.record(legacy,{...legacyEvent,phase:'dispatching'});
  await journal.record(legacy,{...legacyEvent,phase:'verified',objectiveVerified:true});
  await journal.finish(legacy,'partial');
  const dispatch=(scope:typeof blocked)=>({taskId:scope.taskId,actionId:1,objectiveId:'o1',phase:'dispatching' as const,operation:'navigate',objectives:graph});
  await journal.finish(dependency,'blocked');
  await journal.record(uncertain,dispatch(uncertain));
  await journal.finish(uncertain,'partial');
  await journal.record(blocked,dispatch(blocked));
  await journal.record(blocked,{...dispatch(blocked),phase:'verified',objectiveVerified:true});
  await journal.finish(blocked,'blocked');
  const before=await journal.recentInterrupted();
  const refused=await Promise.all([running,dependency,uncertain].map(s=>rejected(journal.beginReadOnlyContinuation(s.taskId,crypto.randomUUID(),requirement,fingerprint))));
  const turns=[crypto.randomUUID(),crypto.randomUUID()];
  const wrongRequirement=await rejected(journal.beginReadOnlyContinuation(blocked.taskId,crypto.randomUUID(),
   requirement==='list_items'?'summarize_page':'list_items',fingerprint));
  const mismatched=await rejected(journal.beginReadOnlyContinuation(blocked.taskId,crypto.randomUUID(),requirement,'2'.repeat(64)));
  const unbound=await rejected(journal.beginReadOnlyContinuation(legacy.taskId,crypto.randomUUID(),requirement,fingerprint));
  const competing=await Promise.allSettled(turns.map(id=>journal.beginReadOnlyContinuation(blocked.taskId,id,requirement,fingerprint)));
  const won=competing.find(r=>r.status==='fulfilled');
  if(won?.status!=='fulfilled')throw Error('No continuation acquired');
  const resumed=won.value;
  const cannotNavigate=await rejected(journal.record(resumed.scope,{...dispatch(blocked),actionId:2,objectiveId:'o2',objectiveRevision:1}));
  const cannotSteal=await rejected(journal.linkTurn({...resumed.scope,turnId:crypto.randomUUID()},'continued'));
  const during=(await journal.recentInterrupted()).find(t=>t.taskId===blocked.taskId);
  const onlyRead={...dispatch(blocked),actionId:2,objectiveId:'o2',objectiveRevision:1,operation};
  const cannotReadDifferent=await rejected(journal.record(resumed.scope,{...onlyRead,operation:operation==='list_items'?'page_summary':'list_items'}));
  await journal.record(resumed.scope,onlyRead);
  await journal.record(resumed.scope,{...onlyRead,phase:'verified',objectiveVerified:true});
  await journal.finish(resumed.scope,'completed');
  const receipts=await journal.receipts(blocked.taskId);
  return {before:before.filter(t=>t.readOnlyContinuation).map(t=>t.readOnlyContinuation),refused,visibleAfterReload,wrongRequirement,mismatched,unbound,
   race:competing.map(r=>r.status).sort(),resumed,cannotNavigate,cannotReadDifferent,cannotSteal,during,
   done:(await journal.recent(blocked.conversationId))[0]?.status,receipts:receipts.map(r=>r.operation)};
 },{moduleUrl:journalModule,requirement,operation,eligibleTaskId});
 expect(result).toMatchObject({before:[{objectiveId:'o2',objectiveRevision:1,requirement}],refused:[true,true,true],
  race:['fulfilled','rejected'],resumed:{objectiveId:'o2',objectiveRevision:1,verifiedObjectiveIds:['o1'],previousActionId:1},
  visibleAfterReload:true,wrongRequirement:true,mismatched:true,unbound:true,cannotReadDifferent:true,
  cannotNavigate:true,cannotSteal:true,during:{status:'running',pendingCount:0,receiptCount:1},
  done:'completed',receipts:['navigate',operation]});
});

test('continues a chain of saved reads one explicit step at a time without claiming full completion early',async({page})=>{
 const result=await page.evaluate(async(moduleUrl)=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'read-chain-restart');
  const origin={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const graph=[
   {id:'o1',requirement:'summarize_page',dependsOn:[]},
   {id:'o2',requirement:'list_items',dependsOn:['o1']},
  ];
  await journal.begin(origin);
  await journal.stageObjectives(origin,graph);
  await journal.bindReadOnlyIntent(origin,'o1','1'.repeat(64));
  if(graph[1].requirement==='list_items')await journal.bindReadOnlyIntent(origin,'o2','2'.repeat(64));
  await journal.finish(origin,'partial');
  const visible=() => journal.recentInterrupted().then(rows=>rows.find(row=>row.taskId===origin.taskId)?.readOnlyContinuation?.objectiveId);
  const tryClaim=(requirement:'list_items'|'summarize_page')=>journal.beginReadOnlyContinuation(origin.taskId,crypto.randomUUID(),requirement,(requirement==='list_items'?'2':'1').repeat(64));
  const firstVisible=await visible();
  const notReady=await tryClaim('list_items').then(()=>false,()=>true);
  const first=await tryClaim('summarize_page');
  const verify=async (claimed:Awaited<ReturnType<typeof tryClaim>>,operation:string)=>{
   const event={taskId:origin.taskId,objectiveId:claimed.objectiveId,objectiveRevision:claimed.objectiveRevision,
    actionId:claimed.previousActionId+1,operation,objectives:graph};
   await journal.record(claimed.scope,{...event,phase:'dispatching'});
   await journal.record(claimed.scope,{...event,phase:'verified',objectiveVerified:true});
   await journal.finish(claimed.scope,'completed');
  };
  await verify(first,'page_summary');
  const partial=(await journal.recent(origin.conversationId))[0]?.status;
  const secondVisible=await visible();
  const second=await tryClaim('list_items');
  await verify(second,'list_items');
  const task=(await journal.recent(origin.conversationId))[0];
  const links=await journal.linksByTask(second.scope);
  return {firstVisible,notReady,partial,secondVisible,status:task.status,
   newVerified:second.verifiedObjectiveIds,links:links.map(row=>row.relation).sort(),
   operations:(await journal.receipts(origin.taskId)).map(row=>row.operation)};
 },journalModule);
 expect(result).toEqual({firstVisible:'o1',notReady:true,partial:'partial',secondVisible:'o2',status:'completed',
  newVerified:['o1'],links:['continued','continued','originated'],operations:['page_summary','list_items']});
});

test('continues a ready read in a mixed saved workflow without granting the later write',async({page})=>{
 const result=await page.evaluate(async(moduleUrl)=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'mixed-read-restart');
  const origin={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const graph=[
   {id:'o1',requirement:'summarize_page',dependsOn:[]},
   {id:'o2',requirement:'draft',dependsOn:[]},
  ];
  await journal.begin(origin);
  await journal.stageObjectives(origin,graph);
  await journal.bindReadOnlyIntent(origin,'o1','1'.repeat(64));
  if(graph[1].requirement==='list_items')await journal.bindReadOnlyIntent(origin,'o2','2'.repeat(64));
  await journal.finish(origin,'partial');
  const resumed=await journal.beginReadOnlyContinuation(origin.taskId,crypto.randomUUID(),'summarize_page','1'.repeat(64));
  const attempt={taskId:origin.taskId,actionId:resumed.previousActionId+1,objectiveId:resumed.objectiveId,
   objectiveRevision:resumed.objectiveRevision,objectives:graph,operation:'page_summary',phase:'dispatching' as const};
  const draftDenied=await journal.record(resumed.scope,{...attempt,objectiveId:'o2',operation:'draft'}).then(()=>false,()=>true);
  await journal.record(resumed.scope,attempt);
  await journal.record(resumed.scope,{...attempt,phase:'verified',objectiveVerified:true});
  await journal.finish(resumed.scope,'completed');
  const status=(await journal.recent(origin.conversationId))[0]?.status;
  const noReadLeft=await journal.beginReadOnlyContinuation(origin.taskId,crypto.randomUUID(),'summarize_page','1'.repeat(64)).then(()=>false,()=>true);
  return {status,draftDenied,noReadLeft,operations:(await journal.receipts(origin.taskId)).map(r=>r.operation)};
 },journalModule);
 expect(result).toEqual({status:'partial',draftDenied:true,noReadLeft:true,operations:['page_summary']});
});

test('continues a verified draft under the original task and permits one scoped send receipt',async({page})=>{
 const result=await page.evaluate(async(moduleUrl)=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'durable-send-continuation');
  const origin={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const next={...origin,turnId:crypto.randomUUID()};
  const graph=[{id:'o1',requirement:'draft',dependsOn:[]},
   {id:'o2',requirement:'send_prompt',dependsOn:['o1']},{id:'o3',requirement:'summarize_page',dependsOn:['o2']}];
  const denied=(p:Promise<unknown>)=>p.then(()=>false,()=>true);
  await journal.begin(origin);
  await journal.stageObjectives(origin,graph);
  await journal.finish(origin,'partial');
  const missingDraft=await denied(journal.beginSubmissionContinuation(next,origin.turnId,'o1'));
  const draft={taskId:origin.taskId,actionId:1,objectiveId:'o1',operation:'draft',objectives:graph};
  await journal.record(origin,{...draft,phase:'dispatching'});
  await journal.record(origin,{...draft,phase:'verified',objectiveVerified:true});
  await journal.finish(origin,'partial');
  const wrongDraft=await denied(journal.beginSubmissionContinuation(next,origin.turnId,'o3'));
  const {scope,claim,objectives}=await journal.beginSubmissionContinuation(next,origin.turnId,'o1');
  const send={taskId:scope.taskId,...claim,operation:'send_prompt',objectives};
  const cannotSteal=await denied(journal.linkTurn({...next,turnId:crypto.randomUUID()},'continued'));
  const wrongOperation=await denied(journal.record(scope,{...send,operation:'draft',phase:'dispatching'}));
  const oldTurn=await denied(journal.record(origin,{...send,phase:'dispatching'}));
  await journal.record(scope,{...send,phase:'dispatching'});
  const secondDispatch=await denied(journal.record(scope,{...send,phase:'dispatching'}));
  await journal.record(scope,{...send,phase:'verified',objectiveVerified:true});
  await journal.finish(scope,'completed');
  return {missingDraft,wrongDraft,cannotSteal,wrongOperation,oldTurn,secondDispatch,
   status:(await journal.recent(origin.conversationId))[0]?.status,claim,
   links:(await journal.linksByTask(scope)).map(row=>row.relation).sort(),
   evidence:(await journal.receipts(origin.taskId)).map(row=>[row.operation,row.executedInTurnId===scope.turnId])};
 },journalModule);
 expect(result).toEqual({missingDraft:true,wrongDraft:true,cannotSteal:true,wrongOperation:true,oldTurn:true,secondDispatch:true,
  status:'partial',claim:{objectiveId:'o2',objectiveRevision:1,actionId:2},
  links:['continued','originated'],evidence:[['draft',false],['send_prompt',true]]});
});

test('refuses an initial task completion without receipts for every active objective',async({page})=>{
 const status=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'initial-completion-evidence');
  const scope={conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const objectives=[{id:'o1',requirement:'navigate',dependsOn:[]},{id:'o2',requirement:'list_items',dependsOn:['o1']}];
  await journal.begin(scope);
  await journal.stageObjectives(scope,objectives);
  const event={taskId:scope.taskId,objectiveId:'o1',actionId:1,operation:'navigate',objectives};
  await journal.record(scope,{...event,phase:'dispatching'});
  await journal.record(scope,{...event,phase:'verified',objectiveVerified:true});
  await journal.finish(scope,'completed');
  return (await journal.recent(scope.conversationId))[0].status;
 },journalModule);
 expect(status).toBe('partial');
});


test('an inverse receipt requires a distinct linked verified original action',async({page})=>{
 const result=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'linked-undo');
  const scope=()=>({conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()});
  const original=scope(),other=scope(),undo={...scope(),conversationId:original.conversationId};
  const objectives=[{id:'o1',requirement:'tab',dependsOn:[]}];
  const event=(taskId:string,operation:string)=>({taskId,actionId:1,objectiveId:'o1',operation,objectives,phase:'dispatching' as const});
  for(const task of [original,other]){
   await journal.begin(task);
   const effect=event(task.taskId,'tab');
   await journal.record(task,effect);
   await journal.record(task,{...effect,phase:'verified',objectiveVerified:true});
   await journal.finish(task,'completed');
  }
  await journal.begin(undo);
  await journal.stageObjectives(undo,objectives);
  const attempt={...event(undo.taskId,'undo_tab'),reverses:original.taskId+':1'};
  const denied=(p:Promise<unknown>)=>p.then(()=>false,()=>true);
  const noLink=await denied(journal.record(undo,attempt));
  await journal.linkTurn({...undo,taskId:original.taskId},'undo_requested');
  const wrongTask=await denied(journal.record(undo,{...attempt,reverses:other.taskId+':1'}));
  await journal.record(undo,attempt);
  const wrongReceipt=await denied(journal.record(undo,{...attempt,reverses:original.taskId+':2',phase:'verified',objectiveVerified:true}));
  await journal.record(undo,{...attempt,phase:'verified',objectiveVerified:true});
  await journal.finish(undo,'completed');
  return {noLink,wrongTask,wrongReceipt,reverse:(await journal.receipts(undo.taskId))[0].reverses,
   original:(await journal.receipts(original.taskId))[0].id,status:(await journal.recent(undo.conversationId)).find(t=>t.id===undo.taskId)?.status};
 },journalModule);
 expect(result).toMatchObject({noLink:true,wrongTask:true,wrongReceipt:true,status:'completed'});
 expect(result.reverse).toBe(result.original);
});

test('a corrected navigation can save a fresh downstream read proof without granting the later write',async({page})=>{
 const result=await page.evaluate(async(moduleUrl)=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'corrected-read-rebind');
  const start={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const graph=[
   {id:'o1',requirement:'navigate',dependsOn:[]},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o3',requirement:'draft',dependsOn:['o2']},
  ];
  await journal.begin(start);await journal.stageObjectives(start,graph);
  await journal.bindReadOnlyIntent(start,'o2','1'.repeat(64));
  const first={taskId:start.taskId,actionId:1,objectiveId:'o1',objectives:graph,operation:'navigate'};
  await journal.record(start,{...first,phase:'dispatching'});
  await journal.record(start,{...first,phase:'not_dispatched'});
  await journal.finish(start,'partial');
  const fixed={...start,turnId:crypto.randomUUID()};
  await journal.linkTurn(fixed,'corrected');
  await journal.reviseObjectives(fixed,{expectedRevision:1,objectives:graph,changedObjectiveIds:['o1']});
  const retry={...first,actionId:2,objectiveRevision:2};
  await journal.record(fixed,{...retry,phase:'dispatching'});
  await journal.record(fixed,{...retry,phase:'verified',objectiveVerified:true});
  await journal.bindReadOnlyIntent(fixed,'o2','2'.repeat(64));
  await journal.finish(fixed,'partial');
  const oldDenied=await journal.beginReadOnlyContinuation(start.taskId,crypto.randomUUID(),'summarize_page','1'.repeat(64)).then(()=>false,()=>true);
  const history=(await journal.recentInterrupted()).find(row=>row.taskId===start.taskId)!;
  const {requirement,...selected}=history.readOnlyContinuation!;
  const pin={...selected,conversationId:history.conversationId};
  const claimWith=(expect:typeof pin)=>journal.beginReadOnlyContinuation(start.taskId,crypto.randomUUID(),'summarize_page','2'.repeat(64),expect);
  const staleDenied=await Promise.all([
   {...pin,objectiveRevision:1},
   {...pin,activeTurnId:start.turnId},
   {...pin,conversationId:crypto.randomUUID()},
   {...pin,objectiveId:'o3'},
  ].map(stale=>claimWith(stale).then(()=>false,()=>true)));
  const claim=await claimWith(pin);
  const read={taskId:start.taskId,actionId:3,objectiveId:claim.objectiveId,objectiveRevision:claim.objectiveRevision,
   objectives:graph,operation:'page_summary'};
  const draftDenied=await journal.record(claim.scope,{...read,operation:'draft',objectiveId:'o3',phase:'dispatching'}).then(()=>false,()=>true);
  await journal.record(claim.scope,{...read,phase:'dispatching'});
  await journal.record(claim.scope,{...read,phase:'verified',objectiveVerified:true});
  await journal.finish(claim.scope,'partial');
  return {oldDenied,staleDenied,draftDenied,rev:claim.objectiveRevision,prior:claim.verifiedObjectiveIds,
   selected:{requirement,revision:pin.objectiveRevision,scopeMatches:pin.activeTurnId===fixed.turnId&&pin.conversationId===fixed.conversationId},
   receipts:(await journal.receipts(start.taskId)).map(({operation})=>operation)};
 },journalModule);
 expect(result).toEqual({oldDenied:true,staleDenied:[true,true,true,true],draftDenied:true,rev:2,prior:['o1'],selected:{requirement:'summarize_page',revision:2,scopeMatches:true},receipts:['navigate','page_summary']});
});

test('a protected three-read chain cannot skip, substitute, or replay a saved objective',async({page})=>{
 const result=await page.evaluate(async(moduleUrl)=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'successive-read-pins');
  const origin={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const graph=[{id:'o1',requirement:'navigate',dependsOn:[]},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o3',requirement:'summarize_page',dependsOn:['o2']},
   {id:'o4',requirement:'summarize_page',dependsOn:['o3']}];
  const denied=(p:Promise<unknown>)=>p.then(()=>false,()=>true);
  await journal.begin(origin);
  await journal.stageObjectives(origin,graph);
  for(const n of [2,3,4])await journal.bindReadOnlyIntent(origin,'o'+n,String(n).repeat(64));
  const first={taskId:origin.taskId,objectiveId:'o1',objectiveRevision:1,actionId:1,operation:'navigate',objectives:graph};
  await journal.record(origin,{...first,phase:'dispatching'});
  await journal.record(origin,{...first,phase:'verified',objectiveVerified:true});
  await journal.finish(origin,'partial');
  let active=origin;
  const claim=(n:number,pin=n,scope=active)=>journal.beginReadOnlyContinuation(origin.taskId,crypto.randomUUID(),'summarize_page',
   String(pin).repeat(64),{conversationId:scope.conversationId,activeTurnId:scope.turnId,objectiveId:'o'+n,objectiveRevision:1});
  const rejected=[await denied(claim(3)),await denied(claim(2,4))];
  const progression=[];
  for(const n of [2,3,4]){
   const read=await claim(n);
   if(n!==2)rejected.push(await denied(claim(n,n,origin)));
   const action={taskId:origin.taskId,objectiveId:read.objectiveId,objectiveRevision:read.objectiveRevision,
    actionId:read.previousActionId+1,operation:'page_summary',objectives:graph};
   await journal.record(read.scope,{...action,phase:'dispatching'});
   await journal.record(read.scope,{...action,phase:'verified',objectiveVerified:true});
   await journal.finish(read.scope,'completed');
   const status=(await journal.recent(origin.conversationId))[0]?.status;
   progression.push({id:read.objectiveId,prior:read.verifiedObjectiveIds,status});
   active=read.scope;
  }
  rejected.push(await denied(claim(4)));
  return {rejected,progression,operations:(await journal.receipts(origin.taskId)).map(row=>row.operation)};
 },journalModule);
 expect(result).toEqual({rejected:[true,true,true,true,true],progression:[
  {id:'o2',prior:['o1'],status:'partial'},{id:'o3',prior:['o1','o2'],status:'partial'},
  {id:'o4',prior:['o1','o2','o3'],status:'completed'},
 ],operations:['navigate','page_summary','page_summary','page_summary']});
});

test('exact active-turn read pins disambiguate ready siblings without authorizing a pending effect',async({page})=>{
 const result=await page.evaluate(async(moduleUrl)=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'independent-read-pins');
  const origin={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  const graph=[
   {id:'o1',requirement:'navigate',dependsOn:[]},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o3',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o4',requirement:'send_prompt',dependsOn:['o3']},
  ];
  const denied=(p:Promise<unknown>)=>p.then(()=>false,()=>true);
  await journal.begin(origin);
  await journal.stageObjectives(origin,graph);
  await journal.bindReadOnlyIntent(origin,'o2','2'.repeat(64));
  await journal.bindReadOnlyIntent(origin,'o3','3'.repeat(64));
  const navigate={taskId:origin.taskId,objectiveId:'o1',actionId:1,operation:'navigate',objectives:graph};
  await journal.record(origin,{...navigate,phase:'dispatching'});
  await journal.record(origin,{...navigate,phase:'verified',objectiveVerified:true});
  await journal.finish(origin,'partial');
  const claim=(fingerprint:string,pin?:{conversationId:string;activeTurnId:string;objectiveId:string;objectiveRevision:number})=>
   journal.beginReadOnlyContinuation(origin.taskId,crypto.randomUUID(),'summarize_page',fingerprint.repeat(64),pin);
  const pin={conversationId:origin.conversationId,activeTurnId:origin.turnId,objectiveId:'o2',objectiveRevision:1};
  const refused=await Promise.all([
   denied(claim('2')),denied(claim('3',pin)),denied(claim('2',{...pin,objectiveId:'o4'})),
   denied(claim('2',{...pin,objectiveRevision:2})),denied(claim('2',{...pin,conversationId:crypto.randomUUID()})),
  ]);
  const read=await claim('2',pin);
  const finishRead={taskId:origin.taskId,objectiveId:read.objectiveId,objectiveRevision:read.objectiveRevision,
   actionId:read.previousActionId+1,operation:'page_summary',objectives:graph};
  const sendDenied=await denied(journal.record(read.scope,{...finishRead,objectiveId:'o4',operation:'send_prompt',phase:'dispatching'}));
  await journal.record(read.scope,{...finishRead,phase:'dispatching'});
  await journal.record(read.scope,{...finishRead,phase:'verified',objectiveVerified:true});
  await journal.finish(read.scope,'partial');
  const staleDenied=await denied(claim('3',{...pin,objectiveId:'o3'}));
  const next=await claim('3',{...pin,activeTurnId:read.scope.turnId,objectiveId:'o3'});
  return {refused,sendDenied,staleDenied,prior:next.verifiedObjectiveIds,target:next.objectiveId,
   receipts:(await journal.receipts(origin.taskId)).map(row=>row.operation)};
 },journalModule);
 expect(result).toEqual({refused:[true,true,true,true,true],sendDenied:true,staleDenied:true,prior:['o1','o2'],target:'o3',
  receipts:['navigate','page_summary']});
});

test('reclaims an interrupted pre-dispatch read only with exact live-document proof and verified ancestor receipts',async({page})=>{
 const name='interrupted-preflight-read';
 const first=await page.evaluate(async({url,name})=>{
  const {createIndexedJournal}=await import(url);
  const journal:ContextJournal=createIndexedJournal(indexedDB,name);
  const graph=[
   {id:'o1',requirement:'navigate',dependsOn:[]},
   {id:'o2',requirement:'summarize_page',dependsOn:['o1']},
   {id:'o3',requirement:'tab',dependsOn:['o1']},
  ];
  const sessions=[];
  for(const mode of ['safe','pending','missing-receipt']){
   const scope={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
   await journal.begin(scope);await journal.stageObjectives(scope,graph);
   const dispatch={taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'navigate',objectives:graph};
   await journal.record(scope,{...dispatch,phase:'dispatching'});
   await journal.record(scope,{...dispatch,phase:'verified',objectiveVerified:true});
   await journal.bindReadOnlyIntent(scope,'o2',{fingerprint:'1'.repeat(64),restart:{epoch:'2'.repeat(64),fingerprint:'3'.repeat(64)}});
   if(mode==='pending')await journal.record(scope,{...dispatch,actionId:2,objectiveId:'o3',operation:'tab',phase:'dispatching'});
   if(mode==='missing-receipt'){
    const open=indexedDB.open(name);
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)});
    try{
     const tx=db.transaction('actionReceipts','readwrite');
     tx.objectStore('actionReceipts').delete(scope.taskId+':1');
     await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error)});
    }finally{db.close()}
   }
   // No terminal status: the pane was interrupted after the checkpoint and
   // before dispatch of its pending read.
   sessions.push(scope);
  }
  return {sessions,graph};
 },{url:journalModule,name});
 await page.reload();
 const result=await page.evaluate(async({url,name,first})=>{
  const {createIndexedJournal}=await import(url);
  const journal:ContextJournal=createIndexedJournal(indexedDB,name);
  const [safe,pending,missing]=first.sessions;
  const denied=(p:Promise<unknown>)=>p.then(()=>false,()=>true);
  const claim=(scope:typeof safe,live=true,pinned=true)=>journal.beginReadOnlyContinuation(scope.taskId,crypto.randomUUID(),'summarize_page',
   live?'1'.repeat(64):{fingerprint:'5'.repeat(64),restart:{epoch:'4'.repeat(64),fingerprint:'3'.repeat(64)}},
   pinned?{conversationId:scope.conversationId,activeTurnId:scope.turnId,objectiveId:'o2',objectiveRevision:1}:undefined);
  const refused=await Promise.all([denied(claim(safe,false)),denied(claim(safe,true,false)),denied(claim(pending)),denied(claim(missing))]);
  const visible=(await journal.recentInterrupted()).find(row=>row.taskId===safe.taskId);
  const resumed=await claim(safe);
  const staleDenied=await denied(claim(safe));
  const effect={taskId:safe.taskId,actionId:2,objectiveId:'o2',objectiveRevision:1,operation:'page_summary',objectives:first.graph};
  const tabDenied=await denied(journal.record(resumed.scope,{...effect,objectiveId:'o3',operation:'tab',phase:'dispatching'}));
  await journal.record(resumed.scope,{...effect,phase:'dispatching'});
  await journal.record(resumed.scope,{...effect,phase:'verified',objectiveVerified:true});
  await journal.finish(resumed.scope,'completed');
  return {refused,staleDenied,tabDenied,genericHistoryOffered:!!visible?.readOnlyContinuation,
   verified:resumed.verifiedObjectiveIds,status:(await journal.recent(safe.conversationId)).find(task=>task.id===safe.taskId)?.status,
   receipts:(await journal.receipts(safe.taskId)).map(row=>row.operation)};
 },{url:journalModule,name,first});
 expect(result).toEqual({refused:[true,true,true,true],staleDenied:true,tabDenied:true,genericHistoryOffered:false,
  verified:['o1'],status:'partial',receipts:['navigate','page_summary']});
});
