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

test('upgrades an interrupted v1 journal atomically and keeps evidence non-executable',async({page})=>{
 const r=await page.evaluate(async({journalModule,tables})=>{
  const req=<T>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  const name='migration-fixture';
  const open=indexedDB.open(name,1);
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
  row('conversations',{id:conversationId,mode:'durable',schemaVersion:1,createdAt:timestamp,updatedAt:timestamp});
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
 },{journalModule,tables});
 expect(r).toMatchObject({blocked:true,wrongScope:true,old:[{status:'dispatching'}],interrupted:[{status:'uncertain'}],replay:true,
  receipts:[],preserved:[{status:'uncertain'}],version:2,schema:{schemaVersion:2},index:['taskId','status'],after:[]});
});

test('rolls back a failed receipt transaction and serializes competing attempt IDs',async({page})=>{
 const result=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  const journal:ContextJournal=createIndexedJournal(indexedDB,'rollback-fixture');
  const scope={conversationId:crypto.randomUUID(),taskId:crypto.randomUUID(),turnId:crypto.randomUUID()};
  await journal.begin(scope);
  const dispatch={taskId:scope.taskId,actionId:1,objectiveId:'o2',operation:'navigate',phase:'dispatching' as const,
   objectives:[{id:'o1',requirement:'tab',dependsOn:[]},{id:'o2',requirement:'navigate',dependsOn:['o1']}]};
  const race=await Promise.allSettled([journal.record(scope,dispatch),journal.record(scope,dispatch)]);
  const badReceipt=await journal.record(scope,{...dispatch,phase:'verified',objectiveVerified:true}).then(()=>false,()=>true);
  return {race:race.map(x=>x.status).sort(),badReceipt,stillPending:await journal.pendingAttempts(scope),receipts:await journal.receipts(scope.taskId)};
 },journalModule);
 expect(result).toMatchObject({race:['fulfilled','rejected'],badReceipt:true,stillPending:[{status:'dispatching'}],receipts:[]});
});

test('prunes only safe completed history; partial and uncertain evidence survive retention',async({page})=>{
 const result=await page.evaluate(async moduleUrl=>{
  const {createIndexedJournal}=await import(moduleUrl);
  let t=Date.now();
  const journal:ContextJournal=createIndexedJournal(indexedDB,'retention-fixture',()=>t);
  const conversationId=crypto.randomUUID();
  const scope=()=>({conversationId,taskId:crypto.randomUUID(),turnId:crypto.randomUUID()});
  const completed=scope(),partial=scope(),pending=scope();
  await journal.begin(completed);await journal.finish(completed,'completed');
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
  await journal.finish(evictable,'completed');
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
