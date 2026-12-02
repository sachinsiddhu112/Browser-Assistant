import {attemptIdentity,canTransition,DAY,JOURNAL_VERSION,MAX_TASKS,RETENTION_DAYS,pendingAttempt,taskCanExpire,validId,validateJournalEvent,
 type Attempt,type Conversation,type ContextJournal,type JournalEvent,type Link,type Objective,type Receipt,type Task,type TaskScope,type TaskStatus,type Turn} from './contracts';

const stores=['conversations','conversationTurns','turnTaskLinks','tasks','objectives','actionAttempts','actionReceipts'] as const;
type Store=typeof stores[number];
type RecordByStore={conversations:Conversation;conversationTurns:Turn;turnTaskLinks:Link;tasks:Task;objectives:Objective;actionAttempts:Attempt;actionReceipts:Receipt};
const indexes:Record<Store,readonly string[]>={
 conversations:[],conversationTurns:['conversationId'],turnTaskLinks:['turnId','taskId'],tasks:['conversationId','updatedAt'],
 objectives:['taskId'],actionAttempts:['objectiveId','taskId'],actionReceipts:['taskId','objectiveId','executedInTurnId'],
};
const compoundIndexes:Partial<Record<Store,readonly [string,string[]][]>>={
 conversationTurns:[['by_conversation_created',['conversationId','createdAt']]],
 tasks:[['by_conversation_updated',['conversationId','updatedAt']]],
 actionAttempts:[['by_task_status',['taskId','status']]],
};

const error=()=>new Error('Local execution history is unavailable. No later action ran.');
const read=<T>(req:IDBRequest<T>):Promise<T>=>new Promise((resolve,reject)=>{
 req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error??error());
});
type Access={
 get<K extends Store>(key:K,id:string):Promise<RecordByStore[K]|undefined>;
 all<K extends Store>(key:K,index?:string,value?:IDBValidKey|IDBKeyRange):Promise<RecordByStore[K][]>;
 add<K extends Store>(key:K,value:RecordByStore[K]):Promise<IDBValidKey>;
 put<K extends Store>(key:K,value:RecordByStore[K]):Promise<IDBValidKey>;
 delete(key:Store,id:string):Promise<void>;
 clear(key:Store):Promise<void>;
};

export function createIndexedJournal(factory:IDBFactory,name='browser-assistant-context-v1',now=Date.now):ContextJournal {
 async function openDatabase(){
  const open=factory.open(name,JOURNAL_VERSION);
  open.onupgradeneeded=event=>{
   const upgrading=open.transaction;
   if(!upgrading)throw error();
   for(const key of stores){
    const store=open.result.objectStoreNames.contains(key)
     ?upgrading.objectStore(key):open.result.createObjectStore(key,{keyPath:'id'});
    for(const field of indexes[key])if(!store.indexNames.contains(field))store.createIndex(field,field);
    for(const [index,path] of compoundIndexes[key]??[])if(!store.indexNames.contains(index))store.createIndex(index,path);
   }
   // No old browser outcomes are inferred or rewritten. Upgrade metadata in the same
   // versionchange transaction so a failed upgrade leaves the v1 journal intact.
   if(event.oldVersion===1){
    const cursor=upgrading.objectStore('conversations').openCursor();
    cursor.onsuccess=()=>{
     const entry=cursor.result;
     if(!entry)return;
     if(entry.value.schemaVersion===1)entry.update({...entry.value,schemaVersion:JOURNAL_VERSION});
     entry.continue();
    };
   }
  };
  return new Promise<IDBDatabase>((resolve,reject)=>{
   let blocked=false;
   open.onblocked=()=>{blocked=true;reject(new Error('Local execution history is open in another session. No later action ran.'))};
   open.onerror=()=>reject(open.error??error());
   // IndexedDB cannot cancel a blocked open; close a later connection rather than
   // reviving the browser work whose journal-open promise already failed.
   open.onsuccess=()=>{if(blocked)open.result.close();else resolve(open.result)};
  });
 }
 async function transact<T>(write:boolean,work:(access:Access)=>Promise<T>){
  const db=await openDatabase();
  db.onversionchange=()=>db.close();
  try{
   const tx=db.transaction([...stores],write?'readwrite':'readonly');
   const finished=new Promise<void>((resolve,reject)=>{
    tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error??error());
   });
   void finished.catch(()=>{});
   const os=(key:Store)=>tx.objectStore(key);
   const access:Access={
    get:(key,id)=>read(os(key).get(id)),
    all:(key,index,value)=>read(index?os(key).index(index).getAll(value):os(key).getAll()),
    add:(key,value)=>read(os(key).add(value)),put:(key,value)=>read(os(key).put(value)),
    delete:(key,id)=>read(os(key).delete(id)),clear:key=>read(os(key).clear()),
   };
   try{const result=await work(access);await finished;return result}
   catch(e){try{tx.abort()}catch{/* already finished */}await finished.catch(()=>{});throw e}
  }finally{db.close()}
 }
 async function removeTask(db:Access,task:Task){
  for(const key of ['turnTaskLinks','objectives','actionAttempts','actionReceipts'] as const)
   for(const row of await db.all(key,'taskId',task.id))await db.delete(key,row.id);
  await db.delete('tasks',task.id);
  await db.delete('conversationTurns',task.originTurnId);
  if(!(await db.all('tasks','conversationId',task.conversationId)).length)
   await db.delete('conversations',task.conversationId);
 }
 async function requireScope(db:Access,scope:TaskScope){
  const task=await db.get('tasks',scope.taskId);
  const turn=await db.get('conversationTurns',scope.turnId);
  const link=await db.get('turnTaskLinks',scope.taskId+':'+scope.turnId);
  if(!task||!turn||!link||task.conversationId!==scope.conversationId||
   turn.conversationId!==scope.conversationId||task.originTurnId!==turn.id)throw error();
  return task;
 }
 async function pendingFor(db:Access,taskId:string){
  const rows=await Promise.all(['prepared','dispatching','uncertain'].map(status=>
   db.all('actionAttempts','by_task_status',[taskId,status])));
  return rows.flat().filter(pendingAttempt).sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
 }
 const objectiveId=(scope:TaskScope,local:string)=>scope.taskId+':'+local;
 return {
  begin:scope=>transact(true,async db=>{
   if(!validId(scope.conversationId)||!validId(scope.turnId)||!validId(scope.taskId))throw error();
   const t=now();
   let count=0;
   const evictable:Task[]=[];
   for(const task of await db.all('tasks')){
    const canRemove=taskCanExpire(task.status)&&!(await pendingFor(db,task.id)).length;
    if(canRemove&&t-task.updatedAt>=RETENTION_DAYS*DAY)await removeTask(db,task);
    else {
     count++;
     if(canRemove)evictable.push(task);
    }
   }
   evictable.sort((a,b)=>a.updatedAt-b.updatedAt||a.id.localeCompare(b.id));
   for(const task of evictable){
    if(count<MAX_TASKS)break;
    await removeTask(db,task);count--;
   }
   if(count>=MAX_TASKS)throw new Error('Local execution history is full of unfinished work. Delete old history or turn off durable history before running another task.');
   const existing=await db.get('conversations',scope.conversationId);
   await db.put('conversations',existing?{...existing,updatedAt:t}:{id:scope.conversationId,mode:'durable',schemaVersion:JOURNAL_VERSION,createdAt:t,updatedAt:t});
   await db.add('conversationTurns',{id:scope.turnId,conversationId:scope.conversationId,createdAt:t});
   await db.add('tasks',{id:scope.taskId,conversationId:scope.conversationId,originTurnId:scope.turnId,status:'running',createdAt:t,updatedAt:t});
   await db.add('turnTaskLinks',{id:scope.taskId+':'+scope.turnId,turnId:scope.turnId,taskId:scope.taskId,relation:'originated'});
  }),
  record:(scope,event)=>transact(true,async db=>{
   validateJournalEvent(scope,event);
   const task=await requireScope(db,scope);
   const t=now(),id=attemptIdentity(scope.taskId,event.actionId);
   const objective=objectiveId(scope,event.objectiveId??'unscoped-'+event.actionId);
   const previous=await db.get('actionAttempts',id);
   if(event.phase==='dispatching'){
    if(previous||(await pendingFor(db,scope.taskId)).length)
     throw new Error('A previous action attempt may already have run. No action was replayed.');
    for(const spec of event.objectives){
     const oid=objectiveId(scope,spec.id);
     if(!await db.get('objectives',oid))await db.add('objectives',{id:oid,taskId:scope.taskId,requirement:spec.requirement,
      dependsOn:spec.dependsOn.map(d=>objectiveId(scope,d)),revision:1,status:'pending'});
    }
    if(!await db.get('objectives',objective))await db.add('objectives',{id:objective,taskId:scope.taskId,requirement:'unscoped_action',dependsOn:[],revision:1,status:'pending'});
    await db.add('actionAttempts',{id,objectiveId:objective,taskId:scope.taskId,executedInTurnId:scope.turnId,operation:event.operation,status:'prepared',createdAt:t});
    await db.put('actionAttempts',{id,objectiveId:objective,taskId:scope.taskId,executedInTurnId:scope.turnId,operation:event.operation,status:'dispatching',createdAt:t,dispatchedAt:t});
   }else{
    if(!previous||previous.objectiveId!==objective||previous.operation!==event.operation||!canTransition(previous.status,event.phase))throw error();
    await db.put('actionAttempts',{...previous,status:event.phase});
    if(event.phase==='verified'){
     await db.add('actionReceipts',{id,actionAttemptId:id,objectiveId:objective,taskId:scope.taskId,executedInTurnId:scope.turnId,operation:event.operation,createdAt:t});
     if(event.objectiveVerified){
      const o=await db.get('objectives',objective);
      if(!o||!event.objectiveId||o.status!=='pending')throw error();
      for(const dep of o.dependsOn)if((await db.get('objectives',dep))?.status!=='verified')throw error();
      await db.put('objectives',{...o,status:'verified'});
     }
    }
    await db.put('tasks',{...task,status:event.phase==='uncertain'?'uncertain':task.status,updatedAt:t});
   }
  }),
  finish:(scope,status)=>transact(true,async db=>{
   const task=await requireScope(db,scope);
   const possible=(await pendingFor(db,scope.taskId)).length>0;
   await db.put('tasks',{...task,status:possible?'uncertain':status,updatedAt:now()});
  }),
  recent:conversationId=>transact(false,async db=>(await db.all('tasks','conversationId',conversationId)).sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,24)),
  receipts:taskId=>transact(false,db=>db.all('actionReceipts','taskId',taskId)),
  pendingAttempts:scope=>transact(false,async db=>{
   await requireScope(db,scope);
   return pendingFor(db,scope.taskId);
  }),
  markInterrupted:(scope,attemptId)=>transact(true,async db=>{
   const task=await requireScope(db,scope);
   const attempt=await db.get('actionAttempts',attemptId);
   if(!attempt||attempt.taskId!==scope.taskId||attempt.executedInTurnId!==scope.turnId||
      (attempt.status!=='dispatching'&&attempt.status!=='uncertain'))throw error();
   if(await db.get('actionReceipts',attempt.id))throw error();
   if(attempt.status==='dispatching')await db.put('actionAttempts',{...attempt,status:'uncertain'});
   if(task.status!=='uncertain')await db.put('tasks',{...task,status:'uncertain',updatedAt:now()});
  }),
  removeConversation:conversationId=>transact(true,async db=>{
   for(const task of await db.all('tasks','conversationId',conversationId))await removeTask(db,task);
   await db.delete('conversations',conversationId);
  }),
  clear:()=>transact(true,async db=>{for(const key of stores)await db.clear(key)}),
 };
}
