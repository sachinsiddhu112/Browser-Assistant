import {MAX_SECTION_LINKS,SECTION_LINK_OPERATION,ZOOM_SETTINGS_OPERATION,MEDIA_NAVIGATION_OPERATION} from './contracts';
import {attemptIdentity,canTransition,DAY,JOURNAL_VERSION,MAX_ACTIONS,MAX_GRAPH_REVISIONS,MAX_INTERRUPTED_TASKS,MAX_TASKS,MAX_TASK_TURNS,RETENTION_DAYS,
 pendingAttempt,readOnlyContinuationOperations,taskCanExpire,validId,validObjectiveId,validReadFingerprint,validateReadIntentProof,matchesReadIntent,validateJournalEvent,validateObjectiveSpecs,
 type Attempt,type Conversation,type ContextJournal,type InterruptedTaskSummary,type Link,type Objective,
 type ObjectiveRevision,type ObjectiveSpec,type Receipt,type ReadOnlyContinuationCandidate,type SavedReadPin,type Task,type TaskScope,type Turn,type TurnTaskRelation} from './contracts';

const stores=['conversations','conversationTurns','turnTaskLinks','tasks','objectives','actionAttempts','actionReceipts','objectiveRevisions'] as const;
type Store=typeof stores[number];
type RecordByStore={conversations:Conversation;conversationTurns:Turn;turnTaskLinks:Link;tasks:Task;objectives:Objective;actionAttempts:Attempt;actionReceipts:Receipt;objectiveRevisions:ObjectiveRevision};
const indexes:Record<Store,readonly string[]>={
 conversations:[],conversationTurns:['conversationId'],turnTaskLinks:['turnId','taskId'],tasks:['conversationId','updatedAt','status'],
 objectives:['taskId'],actionAttempts:['objectiveId','taskId'],actionReceipts:['taskId','objectiveId','executedInTurnId'],objectiveRevisions:['taskId','objectiveId'],
};
const compoundIndexes:Partial<Record<Store,readonly [string,string[]][]>>={
 conversationTurns:[['by_conversation_created',['conversationId','createdAt']]],
 tasks:[['by_conversation_updated',['conversationId','updatedAt']]],
 actionAttempts:[['by_task_status',['taskId','status']]],
};

const sameSet=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every(x=>b.includes(x));
const revisionSnapshot=(objective:Objective,taskRevision:number,createdAt:number):ObjectiveRevision=>({
 ...objective,id:objective.id+':'+objective.revision,objectiveId:objective.id,taskRevision,createdAt,
});
const metadata=(value:string,max:number)=>typeof value==='string'&&value.length>=2&&value.length<=max&&/^[a-z_]+$/.test(value)?value:'unknown';
const relations=new Set<TurnTaskRelation>(['continued','corrected','clarified','undo_requested','referenced','reported']);
const activeRelations=new Set<TurnTaskRelation>(['continued','corrected','clarified']);
const resumableStatuses=['blocked','partial','awaiting_clarification'] as const;
const reviewedStatuses=['running','uncertain',...resumableStatuses] as const;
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
   // Migrate in the versionchange transaction. A legacy record has revision 1;
   // the old journal never supported implicit revisions or additional turn links.
   // Leave orphaned provenance unknown instead of synthesizing an execution receipt.
   if(event.oldVersion===1||event.oldVersion===2){
    const change=(store:Store,update:(entry:IDBCursorWithValue)=>void)=>{
     const cursor=upgrading.objectStore(store).openCursor();
     cursor.onsuccess=()=>{const entry=cursor.result;if(entry){update(entry);entry.continue()}};
    };
    change('conversations',entry=>{
     if(entry.value.schemaVersion===1||entry.value.schemaVersion===2)
      entry.update({...entry.value,schemaVersion:JOURNAL_VERSION});
    });
    change('tasks',entry=>entry.update({...entry.value,revision:1,activeTurnId:entry.value.originTurnId}));
    change('objectives',entry=>{
     const objective=entry.value as Objective;
     const owner=upgrading.objectStore('tasks').get(objective.taskId);
     owner.onsuccess=()=>{
      const task=owner.result as Task|undefined;
      if(!task)return;
      const updated={...objective,sourceTurnId:task.originTurnId};
      // Cursor position can advance before this lookup; write by primary key instead.
      upgrading.objectStore('objectives').put(updated);
      upgrading.objectStore('objectiveRevisions').add(revisionSnapshot(updated,1,task.createdAt));
     };
    });
    for(const key of ['actionAttempts','actionReceipts'] as const)change(key,entry=>{
     const row=entry.value as Attempt|Receipt;
     const owner=upgrading.objectStore('objectives').get(row.objectiveId);
     owner.onsuccess=()=>{
      if(owner.result?.taskId===row.taskId)
       upgrading.objectStore(key).put({...row,objectiveRevision:1});
     };
    });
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
  const links=await db.all('turnTaskLinks','taskId',task.id);
  for(const key of ['turnTaskLinks','objectives','objectiveRevisions','actionAttempts','actionReceipts'] as const)
   for(const row of await db.all(key,'taskId',task.id))await db.delete(key,row.id);
  await db.delete('tasks',task.id);
  for(const turnId of new Set([task.originTurnId,...links.map(l=>l.turnId)]))
   if(!(await db.all('turnTaskLinks','turnId',turnId)).length)await db.delete('conversationTurns',turnId);
  if(!(await db.all('tasks','conversationId',task.conversationId)).length)
   await db.delete('conversations',task.conversationId);
 }
 async function requireScope(db:Access,scope:TaskScope){
  const task=await db.get('tasks',scope.taskId);
  const turn=await db.get('conversationTurns',scope.turnId);
  const link=await db.get('turnTaskLinks',scope.taskId+':'+scope.turnId);
  if(!task||!turn||!link||link.taskId!==task.id||link.turnId!==turn.id||
   task.conversationId!==scope.conversationId||turn.conversationId!==scope.conversationId||
   (link.relation==='originated')!==(task.originTurnId===turn.id))throw error();
  return task;
 }
 async function pendingFor(db:Access,taskId:string){
  const rows=await Promise.all(['prepared','dispatching','uncertain'].map(status=>
   db.all('actionAttempts','by_task_status',[taskId,status])));
  return rows.flat().filter(pendingAttempt).sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
 }
 const objectiveId=(scope:TaskScope,local:string)=>scope.taskId+':'+local;
 function readOnlyEligibility(task:Task,rows:Objective[],attempts:Attempt[],receipts:Receipt[],pin?:Pick<SavedReadPin,'objectiveId'|'objectiveRevision'>){
  // The live runtime only supplies this pin after reacquiring the window
  // lock and proving the exact current document. An interrupted task is
  // never offered for generic history replay, and a reserved write blocks it.
  if(task.summaryClaim||task.readOnlyClaim||task.submissionClaim||
     (!resumableStatuses.some(status=>status===task.status)&&!(pin&&task.status==='running'))||
     attempts.some(pendingAttempt))return;
  const active=rows.filter(o=>o.status!=='retired');
  const pending=active.filter(o=>o.status!=='verified');
  // A mixed workflow can continue its unique ready read, but a later
  // write remains pending. Neither the journal claim nor the browser may
  // execute any other objective in this turn.
  if(!pending.length||pending.some(row=>row.status!=='pending'))return;
  const attemptsById=new Map(attempts.map(attempt=>[attempt.id,attempt]));
  const witnessed=new Set(active.filter(row=>row.status==='verified'&&receipts.some(receipt=>{
   const attempt=attemptsById.get(receipt.actionAttemptId);
   return attempt?.status==='verified'&&attempt.taskId===task.id&&receipt.taskId===task.id&&receipt.id===attempt.id&&
    receipt.objectiveId===row.id&&attempt.objectiveId===row.id&&receipt.operation===attempt.operation&&
    receipt.executedInTurnId===attempt.executedInTurnId&&
    (receipt.objectiveRevision??1)===row.revision&&(attempt.objectiveRevision??1)===row.revision;
  })).map(row=>row.id));
  const proven=(id:string,ancestors=new Set<string>()):boolean=>{
   const objective=active.find(row=>row.id===id);
   return !!objective&&!ancestors.has(id)&&witnessed.has(id)&&objective.dependsOn.every(parent=>proven(parent,new Set(ancestors).add(id)));
  };
  const verified=new Set(active.filter(row=>proven(row.id)).map(row=>row.id));
  if(active.some(row=>row.status==='verified'&&!verified.has(row.id)))return;
  const ready=pending.filter(row=>validReadFingerprint(row.readFingerprint)&&(row.requirement==='summarize_page'||row.requirement==='list_items')&&
   row.dependsOn.every(id=>verified.has(id)));
  // An exact active-turn pin may disambiguate parallel read siblings, but
  // a manual history offer still needs one unique ready objective.
  const objective=pin?ready.find(row=>row.id===task.id+':'+pin.objectiveId&&row.revision===pin.objectiveRevision):
   ready.length===1?ready[0]:undefined;
  if(!objective)return;
  const requirement=objective.requirement;
  if(requirement!=='summarize_page'&&requirement!=='list_items')return;
  const local=(id:string)=>id.startsWith(task.id+':')?id.slice(task.id.length+1):'';
  const graph:ObjectiveSpec[]=[], ordered=new Set<string>();
  const remaining=[...active];
  while(remaining.length){
   const selected=remaining.findIndex(o=>o.dependsOn.every(d=>ordered.has(d)));
   if(selected<0)return;
   const [row]=remaining.splice(selected,1);
   if(!row)return;
   graph.push({id:local(row.id),requirement:row.requirement,dependsOn:row.dependsOn.map(local)});
   ordered.add(row.id);
  }
  try{validateObjectiveSpecs(graph)}catch{return}
  const previousActionId=Math.max(0,...attempts.map(a=>Number(a.id.slice(task.id.length+1))));
  if(!Number.isSafeInteger(previousActionId)||previousActionId>=MAX_ACTIONS)return;
  const candidate:ReadOnlyContinuationCandidate={objectiveId:local(objective.id),objectiveRevision:objective.revision,requirement};
  return {candidate,objectives:graph,verifiedObjectiveIds:graph.filter(o=>verified.has(task.id+':'+o.id)).map(o=>o.id),previousActionId};
 }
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
   const turn=await db.get('conversationTurns',scope.turnId);
   if(turn&&turn.conversationId!==scope.conversationId)throw error();
   if(!turn)await db.add('conversationTurns',{id:scope.turnId,conversationId:scope.conversationId,createdAt:t});
   await db.add('tasks',{id:scope.taskId,conversationId:scope.conversationId,originTurnId:scope.turnId,activeTurnId:scope.turnId,
    revision:1,status:'running',createdAt:t,updatedAt:t});
   await db.add('turnTaskLinks',{id:scope.taskId+':'+scope.turnId,turnId:scope.turnId,taskId:scope.taskId,relation:'originated'});
  }),
  stageObjectives:(scope,specs)=>transact(true,async db=>{
   validateObjectiveSpecs(specs);
   const task=await requireScope(db,scope);
   if(task.activeTurnId!==scope.turnId||task.originTurnId!==scope.turnId||task.status!=='running'||task.revision!==1)throw error();
   const previous=await db.all('objectives','taskId',task.id);
   if(previous.length){
    if(previous.length!==specs.length||specs.some(spec=>!previous.some(o=>o.id===objectiveId(scope,spec.id)
      &&o.requirement===spec.requirement&&sameSet(o.dependsOn,spec.dependsOn.map(d=>objectiveId(scope,d))))))throw error();
    return;
   }
   const t=now();
   for(const spec of specs){
    const row:Objective={id:objectiveId(scope,spec.id),taskId:task.id,requirement:spec.requirement,revision:1,
     dependsOn:spec.dependsOn.map(d=>objectiveId(scope,d)),status:'pending',sourceTurnId:scope.turnId};
    await db.add('objectives',row);
    await db.add('objectiveRevisions',revisionSnapshot(row,1,t));
   }
  }),
  bindReadOnlyIntent:(scope,localId,request)=>transact(true,async db=>{
   const proof=validateReadIntentProof(request);
   if(!validObjectiveId(localId)||!proof)throw error();
   const {fingerprint,restart:readRestart}=proof;
   const task=await requireScope(db,scope);
   const row=await db.get('objectives',objectiveId(scope,localId));
   if(task.activeTurnId!==scope.turnId||task.status!=='running'||task.readOnlyClaim||task.submissionClaim||
      !row||row.status!=='pending'||(row.requirement!=='list_items'&&row.requirement!=='summarize_page'))throw error();
   if(row.readFingerprint===fingerprint)return;
   if(row.readFingerprint)throw new Error('The target or criteria changed. Start a new task or explicitly revise the objective.');
   const prior=await db.get('objectiveRevisions',row.id+':'+row.revision);
   if(!prior)throw error();
   await db.put('objectives',{...row,readFingerprint:fingerprint,readRestart});
   await db.put('objectiveRevisions',{...prior,readFingerprint:fingerprint,readRestart});
  }),
  beginReadOnlyContinuation:(taskId,newTurnId,requirement,request,saved)=>transact(true,async db=>{
   const proof=validateReadIntentProof(request);
   if(!validId(taskId)||!validId(newTurnId)||!proof)throw error();
   const task=await db.get('tasks',taskId);
   if(!task||!validId(task.conversationId)||saved&&(saved.conversationId!==task.conversationId||saved.activeTurnId!==task.activeTurnId))
    throw error();
   const [rows,attempts,receipts]=await Promise.all([
    db.all('objectives','taskId',taskId),db.all('actionAttempts','taskId',taskId),db.all('actionReceipts','taskId',taskId),
   ]);
   const eligible=readOnlyEligibility(task,rows,attempts,receipts,saved);
   const original=eligible&&rows.find(row=>row.id===taskId+':'+eligible.candidate.objectiveId);
   if(!eligible||eligible.candidate.requirement!==requirement||saved&&
      (eligible.candidate.objectiveId!==saved.objectiveId||eligible.candidate.objectiveRevision!==saved.objectiveRevision)||!original||!matchesReadIntent(original,proof)||
      task.status==='running'&&original.readFingerprint!==proof.fingerprint||
      await db.get('conversationTurns',newTurnId)||(await db.all('turnTaskLinks','taskId',taskId)).length>=MAX_TASK_TURNS)
    throw new Error('The page or read criteria do not match the saved objective. Cancel continuation to run a new task.');
   const t=now();
   const scope={taskId,conversationId:task.conversationId,turnId:newTurnId};
   await db.add('conversationTurns',{id:newTurnId,conversationId:task.conversationId,createdAt:t});
   await db.add('turnTaskLinks',{id:taskId+':'+newTurnId,turnId:newTurnId,taskId,relation:'continued'});
   await db.put('tasks',{...task,activeTurnId:newTurnId,readOnlyClaim:eligible.candidate,status:'running',updatedAt:t});
   const {candidate,...details}=eligible;
   return {scope,...candidate,...details};
  }),
  beginSubmissionContinuation:(scope,originalTurnId,draftObjectiveId)=>transact(true,async db=>{
   const original={...scope,turnId:originalTurnId};
   const task=await requireScope(db,original);
   if(!validId(scope.turnId)||task.activeTurnId!==originalTurnId||task.summaryClaim||task.readOnlyClaim||task.submissionClaim||
    !resumableStatuses.some(status=>status===task.status)||
    (await db.get('conversationTurns',scope.turnId))||(await db.all('turnTaskLinks','taskId',scope.taskId)).length>=MAX_TASK_TURNS)throw error();
   const [raw,attempts,receipts]=await Promise.all([
    db.all('objectives','taskId',task.id),db.all('actionAttempts','taskId',task.id),db.all('actionReceipts','taskId',task.id),
   ]);
   if(attempts.some(pendingAttempt))throw error();
   const rows=raw.filter(row=>row.status!=='retired');
   const drafts=rows.filter(o=>o.requirement==='draft'&&(draftObjectiveId==='draft'||o.id===objectiveId(scope,draftObjectiveId))&&
    o.status==='verified'&&receipts.some(r=>r.objectiveId===o.id&&r.operation==='draft'&&r.executedInTurnId===originalTurnId&&
      (r.objectiveRevision??1)===o.revision));
   if(drafts.length!==1)throw error();
   const deps=new Set<string>();
   function verifiedAncestors(objective:Objective,seen=new Set<string>()):boolean{
    if(seen.has(objective.id))return false;
    const path=new Set(seen);path.add(objective.id);
    for(const dependency of objective.dependsOn){
     const parent=rows.find(row=>row.id===dependency);
     if(!parent||parent.status!=='verified'||!verifiedAncestors(parent,path))return false;
     deps.add(parent.id);
    }
    return true;
   }
   const sends=rows.filter(o=>o.requirement==='send_prompt'&&o.status==='pending');
   if(sends.length!==1||!verifiedAncestors(sends[0])||!deps.has(drafts[0].id))throw error();
   const local=(id:string)=>id.startsWith(task.id+':')?id.slice(task.id.length+1):'';
   const ordered=new Set<string>(),objectives:ObjectiveSpec[]=[],remaining=[...rows];
   while(remaining.length){
    const index=remaining.findIndex(o=>o.dependsOn.every(d=>ordered.has(d)));
    if(index<0)throw error();
    const [row]=remaining.splice(index,1);
    objectives.push({id:local(row.id),requirement:row.requirement,dependsOn:row.dependsOn.map(local)});
    ordered.add(row.id);
   }
   validateObjectiveSpecs(objectives);
   const actionId=1+Math.max(0,...attempts.map(a=>Number(local(a.id))));
   if(!Number.isSafeInteger(actionId)||actionId>MAX_ACTIONS)throw error();
   const claim={objectiveId:local(sends[0].id),objectiveRevision:sends[0].revision,actionId},t=now();
   await db.add('conversationTurns',{id:scope.turnId,conversationId:scope.conversationId,createdAt:t});
   await db.add('turnTaskLinks',{id:scope.taskId+':'+scope.turnId,turnId:scope.turnId,taskId:scope.taskId,relation:'continued'});
   await db.put('tasks',{...task,activeTurnId:scope.turnId,submissionClaim:claim,status:'running',updatedAt:t});
   return {scope,claim,objectives};
  }),
  linkTurn:(scope,relation)=>transact(true,async db=>{
   if(!validId(scope.turnId)||!relations.has(relation))throw error();
   const task=await db.get('tasks',scope.taskId);
   if(!task||task.conversationId!==scope.conversationId||task.originTurnId===scope.turnId)throw error();
   const id=scope.taskId+':'+scope.turnId;
   const existing=await db.get('turnTaskLinks',id);
   if(existing?.relation===relation)return; // Idempotent, never gives superseded turns control again.
   if(existing||(await db.all('turnTaskLinks','taskId',scope.taskId)).length>=MAX_TASK_TURNS)throw error();
   if(activeRelations.has(relation)&&(task.summaryClaim||task.readOnlyClaim||task.submissionClaim||(await pendingFor(db,scope.taskId)).length))
    throw new Error('An earlier action remains uncertain. The task was not continued.');
   const turn=await db.get('conversationTurns',scope.turnId);
   if(turn&&turn.conversationId!==scope.conversationId)throw error();
   const t=now();
   if(!turn)await db.add('conversationTurns',{id:scope.turnId,conversationId:scope.conversationId,createdAt:t});
   await db.add('turnTaskLinks',{id,taskId:scope.taskId,turnId:scope.turnId,relation});
   if(activeRelations.has(relation))
    await db.put('tasks',{...task,activeTurnId:scope.turnId,updatedAt:t});
  }),
  reviseObjectives:(scope,correction)=>transact(true,async db=>{
   const task=await requireScope(db,scope);
   const link=await db.get('turnTaskLinks',scope.taskId+':'+scope.turnId);
   if(task.activeTurnId!==scope.turnId||link?.relation!=='corrected'||task.revision!==correction.expectedRevision||
      task.revision>=MAX_GRAPH_REVISIONS||(await pendingFor(db,scope.taskId)).length)throw error();
   const valid=validateObjectiveSpecs(correction.objectives);
   const explicit=new Set(correction.changedObjectiveIds??[]);
   if(explicit.size!==(correction.changedObjectiveIds?.length??0)||[...explicit].some(id=>!valid.has(id)))throw error();
   const prior=await db.all('objectives','taskId',task.id);
   const byId=new Map(prior.map(o=>[o.id,o]));
   const replacements=correction.objectives.map(spec=>{
    const id=objectiveId(scope,spec.id),current=byId.get(id);
    const dependsOn=spec.dependsOn.map(d=>objectiveId(scope,d));
    const changed=!current||current.requirement!==spec.requirement||!sameSet(current.dependsOn,dependsOn)||explicit.has(spec.id);
    if(current?.status==='retired'||(current?.status==='verified'&&changed&&!explicit.has(spec.id)))throw error();
    return {id,current,requirement:spec.requirement,dependsOn,changed};
   });
   const retained=new Set(replacements.map(x=>x.id));
   const removed=prior.filter(o=>o.status!=='retired'&&!retained.has(o.id));
   if(removed.some(o=>o.status==='verified'||o.status==='needs_review'))throw error();
   const affected=new Set([...removed.map(o=>o.id),...replacements.filter(o=>o.changed).map(o=>o.id)]);
   if(!affected.size)return {revision:task.revision,objectives:prior.filter(o=>o.status!=='retired')};
   // Dependencies on the corrected branch may invalidate their current interpretation,
   // but neither the old revision nor its verified receipts are rewritten.
   for(let pass=0;pass<replacements.length;pass++){
    const count=affected.size;
    for(const row of replacements)
     if(row.dependsOn.some(d=>affected.has(d))||row.current?.dependsOn.some(d=>affected.has(d)))affected.add(row.id);
    if(affected.size===count)break;
   }
   const t=now(),revision=task.revision+1;
   const saved:Objective[]=[];
   for(const row of replacements){
    if(row.current&&!affected.has(row.id)){saved.push(row.current);continue}
    const item:Objective={id:row.id,taskId:scope.taskId,requirement:row.requirement,dependsOn:row.dependsOn,
     revision:(row.current?.revision??0)+1,sourceTurnId:scope.turnId,
     status:row.current?.status==='verified'||row.current?.status==='needs_review'?'needs_review':'pending'};
    await db.put('objectives',item);
    await db.add('objectiveRevisions',revisionSnapshot(item,revision,t));
    saved.push(item);
   }
   for(const previous of removed){
    const item:Objective={...previous,revision:previous.revision+1,status:'retired',sourceTurnId:scope.turnId};
    await db.put('objectives',item);
    await db.add('objectiveRevisions',revisionSnapshot(item,revision,t));
   }
   await db.put('tasks',{...task,revision,status:task.status==='completed'?'partial':task.status,updatedAt:t});
   return {revision,objectives:saved};
  }),
  listObjectives:scope=>transact(false,async db=>{
   await requireScope(db,scope);
   return db.all('objectives','taskId',scope.taskId);
  }),
  objectiveHistory:(scope,localId)=>transact(false,async db=>{
   await requireScope(db,scope);
   if(!validObjectiveId(localId))throw error();
   return (await db.all('objectiveRevisions','objectiveId',objectiveId(scope,localId))).sort((a,b)=>a.revision-b.revision);
  }),
  linksByTask:scope=>transact(false,async db=>{
   await requireScope(db,scope);
   return db.all('turnTaskLinks','taskId',scope.taskId);
  }),
  linksByTurn:(conversationId,turnId)=>transact(false,async db=>{
   if((await db.get('conversationTurns',turnId))?.conversationId!==conversationId)return [];
   return db.all('turnTaskLinks','turnId',turnId);
  }),
  recentInterrupted:(limit=6)=>transact(false,async db=>{
   const bounded=Number.isFinite(limit)?Math.max(0,Math.min(MAX_INTERRUPTED_TASKS,Math.trunc(limit))):6;
   const groups=await Promise.all(reviewedStatuses.map(status=>db.all('tasks','status',status)));
   const selected=groups.flat().filter(t=>validId(t.id)&&validId(t.conversationId)&&Number.isFinite(t.updatedAt))
    .sort((a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id)).filter((task):task is Task&{status:InterruptedTaskSummary['status']}=>reviewedStatuses.some(status=>task.status===status));
   const summaries=await Promise.all(selected.map(async(task):Promise<InterruptedTaskSummary|undefined>=>{
    const [objectives,receipts,pending]=await Promise.all([
     db.all('objectives','taskId',task.id),db.all('actionReceipts','taskId',task.id),pendingFor(db,task.id)]);
    const candidate=resumableStatuses.some(status=>status===task.status)&&!pending.length
     ?readOnlyEligibility(task,objectives,await db.all('actionAttempts','taskId',task.id),receipts)?.candidate:undefined;
    if(task.status!=='running'&&task.status!=='uncertain'&&!candidate)return;
    const summary=(row:Receipt|Attempt)=>({operation:metadata(row.operation,35),objectiveId:row.objectiveId,
     objectiveRevision:row.objectiveRevision,createdAt:row.createdAt});
    return {taskId:task.id,conversationId:task.conversationId,updatedAt:task.updatedAt,status:task.status,
     readOnlyContinuation:candidate?{...candidate,activeTurnId:task.activeTurnId}:undefined,
     pendingCount:pending.length,receiptCount:receipts.length,
     objectiveSummaries:objectives.filter(o=>o.status!=='retired').slice(0,10)
      .map(o=>({id:o.id,requirement:metadata(o.requirement,48),status:o.status,revision:o.revision})),
     receiptSummaries:receipts.sort((a,b)=>b.createdAt-a.createdAt).slice(0,12).map(summary),
     pendingAttempts:pending.slice(0,12).map(a=>({...summary(a),status:a.status}))};
   }));
   return summaries.filter((row):row is InterruptedTaskSummary=>Boolean(row)).slice(0,bounded);
  }),
  record:(scope,event)=>transact(true,async db=>{
   validateJournalEvent(scope,event);
   const task=await requireScope(db,scope);
   if(task.activeTurnId!==scope.turnId)throw error();
   // Records carrying the old claim type cannot be dispatched by a new client.
   const claim=task.readOnlyClaim;
   if(task.summaryClaim||claim&&(task.status!=='running'||event.operation!==readOnlyContinuationOperations[claim.requirement]||
      event.objectiveId!==claim.objectiveId||event.objectiveRevision!==claim.objectiveRevision))throw error();
   const sendClaim=task.submissionClaim;
   if(sendClaim&&(task.status!=='running'||event.operation!=='send_prompt'||event.actionId!==sendClaim.actionId||
      event.objectiveId!==sendClaim.objectiveId||event.objectiveRevision!==sendClaim.objectiveRevision))throw error();
   const t=now(),id=attemptIdentity(scope.taskId,event.actionId);
   const objective=objectiveId(scope,event.objectiveId??'unscoped-'+event.actionId);
   const previous=await db.get('actionAttempts',id);
   if(event.phase==='dispatching'){
    if(previous||(await pendingFor(db,scope.taskId)).length)
     throw new Error('A previous action attempt may already have run. No action was replayed.');
    if(task.status==='completed'||task.status==='cancelled'||task.status==='uncertain')throw error();
    for(const spec of event.objectives){
     const oid=objectiveId(scope,spec.id);
     const existing=await db.get('objectives',oid),dependsOn=spec.dependsOn.map(d=>objectiveId(scope,d));
     if(!existing){
      if(claim||sendClaim||task.revision!==1)throw error();
      const row:Objective={id:oid,taskId:scope.taskId,requirement:spec.requirement,dependsOn,revision:1,status:'pending',sourceTurnId:scope.turnId};
      await db.add('objectives',row);
      await db.add('objectiveRevisions',revisionSnapshot(row,task.revision,t));
     }else if((task.revision>1||existing.sourceTurnId!==scope.turnId)&&(existing.status==='retired'||existing.requirement!==spec.requirement||!sameSet(existing.dependsOn,dependsOn)))throw error();
    }
    let current=await db.get('objectives',objective);
    if(!current){
     if(claim||sendClaim||task.revision!==1)throw error();
     current={id:objective,taskId:scope.taskId,requirement:'unscoped_action',dependsOn:[],revision:1,status:'pending',sourceTurnId:scope.turnId};
     await db.add('objectives',current);
     await db.add('objectiveRevisions',revisionSnapshot(current,task.revision,t));
    }
    if(current.status!=='pending'||current.revision!==(event.objectiveRevision??1))throw error();
    if(event.operation===SECTION_LINK_OPERATION&&(await db.all('actionAttempts','taskId',scope.taskId)).filter(row=>
     row.operation===event.operation&&row.objectiveId===objective&&(row.objectiveRevision??1)===current.revision).length>=MAX_SECTION_LINKS)
     throw Error('The section navigation limit was reached. No page was opened.');
    if((event.operation===ZOOM_SETTINGS_OPERATION||event.operation===MEDIA_NAVIGATION_OPERATION)&&(await db.all('actionAttempts','taskId',scope.taskId)).some(row=>
     row.operation===event.operation&&row.objectiveId===objective))
     throw Error('This prerequisite already has an attempt for this objective.');
    for(const dependency of current.dependsOn)
     if((await db.get('objectives',dependency))?.status!=='verified')throw error();
    if(event.operation==='undo_tab'){
     if(!event.reverses)throw error();
     const original=await db.get('actionReceipts',event.reverses);
     const originalTask=original&&await db.get('tasks',original.taskId);
     const link=originalTask&&await db.get('turnTaskLinks',originalTask.id+':'+scope.turnId);
     if(!original||!originalTask||originalTask.id===scope.taskId||originalTask.conversationId!==scope.conversationId||
        link?.relation!=='undo_requested'||original.operation!=='tab'||original.actionAttemptId!==original.id)throw error();
     const originalAttempt=await db.get('actionAttempts',original.actionAttemptId);
     if(!originalAttempt||originalAttempt.status!=='verified'||originalAttempt.operation!=='tab'||
        originalAttempt.taskId!==original.taskId||originalAttempt.objectiveId!==original.objectiveId)throw error();
    }
    const attempt:Attempt={id,objectiveId:objective,objectiveRevision:current.revision,taskId:scope.taskId,
     executedInTurnId:scope.turnId,operation:event.operation,status:'prepared',createdAt:t,
     ...(event.reverses?{reverses:event.reverses}:{})};
    await db.add('actionAttempts',attempt);
    await db.put('actionAttempts',{...attempt,status:'dispatching',dispatchedAt:t});
    await db.put('tasks',{...task,status:'running',updatedAt:t});
   }else{
    if(!previous||previous.objectiveId!==objective||previous.operation!==event.operation||previous.reverses!==event.reverses||
       previous.executedInTurnId!==scope.turnId||(previous.objectiveRevision??1)!==(event.objectiveRevision??1)||
       !canTransition(previous.status,event.phase))throw error();
    await db.put('actionAttempts',{...previous,status:event.phase});
    if(event.phase==='verified'){
     await db.add('actionReceipts',{id,actionAttemptId:id,objectiveId:objective,objectiveRevision:previous.objectiveRevision,taskId:scope.taskId,executedInTurnId:scope.turnId,operation:event.operation,createdAt:t,...(previous.reverses?{reverses:previous.reverses}:{})});
     if(event.objectiveVerified){
      const o=await db.get('objectives',objective);
      if(!o||!event.objectiveId||o.status!=='pending'||o.revision!==(previous.objectiveRevision??1))throw error();
      for(const dep of o.dependsOn)if((await db.get('objectives',dep))?.status!=='verified')throw error();
      await db.put('objectives',{...o,status:'verified'});
      const savedRevision=await db.get('objectiveRevisions',o.id+':'+o.revision);
      if(!savedRevision)throw error();
      await db.put('objectiveRevisions',{...savedRevision,status:'verified'});
     }
    }
    await db.put('tasks',{...task,status:event.phase==='uncertain'?'uncertain':task.status,updatedAt:t});
   }
  }),
  finish:(scope,status)=>transact(true,async db=>{
   const task=await requireScope(db,scope);
   if(task.activeTurnId!==scope.turnId)throw error();
   const possible=(await pendingFor(db,scope.taskId)).length>0;
   let revalidation=false;
   if(status==='completed'&&!possible){
    const active=(await db.all('objectives','taskId',task.id)).filter(o=>o.status!=='retired');
    const receipts=await db.all('actionReceipts','taskId',task.id);
    revalidation=!active.length||active.some(o=>o.status!=='verified'||!receipts.some(r=>
     r.objectiveId===o.id&&(r.objectiveRevision??1)===o.revision));
   }
   await db.put('tasks',{...task,summaryClaim:undefined,readOnlyClaim:undefined,submissionClaim:undefined,status:possible?'uncertain':revalidation?'partial':status,updatedAt:now()});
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
