import {useEffect,useState} from 'react';
import {HISTORY_KEY,RETENTION_DAYS,type InterruptedTaskSummary} from '../../core/context/contracts';
import {createIndexedJournal} from '../../core/context/indexeddb';
import type {ExplicitReadOnlySelection} from '../../core/context/read-only-continuation';

export function ExecutionHistory({active,disabled,conversationId,onContinueReadOnly}:{active:boolean;disabled:boolean;conversationId?:string;onContinueReadOnly(selection:ExplicitReadOnlySelection):void}){
 const [enabled,setEnabled]=useState<boolean>(),[working,setWorking]=useState(false);
 const [available,setAvailable]=useState<boolean>();
 const [interrupted,setInterrupted]=useState<InterruptedTaskSummary[]>();
 const [message,setMessage]=useState(''),[confirm,setConfirm]=useState<'conversation'|'all'>();
 useEffect(()=>{
  if(!active)return;
  let mounted=true;
  setAvailable(undefined);setEnabled(undefined);setInterrupted(undefined);
  void (async()=>{
   try{
    const window=await browser.windows.getCurrent();
    if(!mounted)return;
    setAvailable(!window.incognito);
    if(!window.incognito){
     const values=await browser.storage.local.get(HISTORY_KEY);
     if(mounted)setEnabled(values[HISTORY_KEY]===true);
    }
   }catch{if(mounted)setMessage('Could not read the history setting.')}
  })();
  return ()=>{mounted=false;setConfirm(undefined)};
 },[active,conversationId]);
 async function change(next:boolean){
  setWorking(true);setMessage('');
  try{await browser.storage.local.set({[HISTORY_KEY]:next});setEnabled(next);setInterrupted(undefined)}
  catch{setMessage('Could not save the history setting.')}
  finally{setWorking(false)}
 }
 async function reviewInterrupted(){
  setWorking(true);setMessage('');setInterrupted(undefined);
  try{
   const window=await browser.windows.getCurrent();
   const settings=await browser.storage.local.get(HISTORY_KEY);
   if(window.incognito||settings[HISTORY_KEY]!==true)return;
   // Read only: this path never turns a saved operation or browser identity
   // into executable instructions, and it never reads a page or contacts inference.
   const rows=await createIndexedJournal(indexedDB).recentInterrupted(6);
   setInterrupted(rows);
  }catch{setMessage('Could not read unfinished tasks. No actions were run.')}
  finally{setWorking(false)}
 }
 async function erase(){
  setWorking(true);setMessage('');
  try{
   const journal=createIndexedJournal(indexedDB);
   if(confirm==='conversation'&&conversationId)await journal.removeConversation(conversationId);
   else if(confirm==='all')await journal.clear();
   setConfirm(undefined);setInterrupted(undefined);setMessage('Local execution history deleted.');
  }catch{setMessage('Could not delete local execution history.')}
  finally{setWorking(false)}
 }
 return <div className="tool-stack" aria-label="Execution history">
  <h3>Execution history</h3>
  {available===false?<p className="muted">Execution history is unavailable in incognito.</p>:available===true&&<>
  <label><input type="checkbox" checked={enabled===true} disabled={disabled||working||enabled===undefined}
   onChange={e=>void change(e.currentTarget.checked)}/> Keep execution history on this device</label>
  <p className="muted">Off by default. Saves operation types and verification records, not conversations, website contents, or draft text. Finished records expire after {RETENTION_DAYS} days. Turning this off does not erase existing records.</p>
  {enabled&&<button type="button" className="secondary" disabled={disabled||working} onClick={()=>void reviewInterrupted()}>
   Review unfinished tasks
  </button>}
  {enabled&&interrupted&&<section className="tool-stack" aria-label="Unfinished execution history">
   <p className="muted">Read-only history. This does not reopen tabs, restore permissions, or repeat actions.</p>
   {!interrupted.length&&<p>No unfinished tasks found.</p>}
   {interrupted.map(row=><details key={row.taskId}>
    <summary>{new Date(row.updatedAt).toLocaleString()} · {row.status==='running'?'Not finalized':row.status==='uncertain'?'Uncertain':'Unfinished read-only step'}</summary>
    <p>{row.receiptCount} recorded {row.receiptCount===1?'receipt':'receipts'}; {row.objectiveSummaries.filter(objective=>objective.status==='verified').length} verified {row.objectiveSummaries.filter(objective=>objective.status==='verified').length===1?'objective':'objectives'}.</p>
    {row.pendingCount>0?<p>One or more operations may have run without a verified receipt. Check the website manually before trying that step again.</p>:
     <p>No unresolved operation is recorded. Open the relevant page and give a fresh command for the unfinished step.</p>}
    {row.pendingAttempts.length>0&&<ul>{row.pendingAttempts.map((attempt,index)=><li key={index}>{attempt.operation.replaceAll('_',' ')}: {attempt.status==='prepared'?'dispatch not recorded':'outcome unverified'}</li>)}</ul>}
    {row.readOnlyContinuation&&<button type="button" className="secondary" disabled={disabled||working}
     onClick={()=>{
      const selected=row.readOnlyContinuation;
      if(!selected)return;
      const {requirement,...proofScope}=selected;
      onContinueReadOnly({taskId:row.taskId,requirement,pin:{conversationId:row.conversationId,...proofScope}});
     }}>
      Continue this read-only {row.readOnlyContinuation.requirement==='summarize_page'?'summary':'list'}
    </button>}
   </details>)}
  </section>}
  <button type="button" className="secondary" disabled={disabled||working||!conversationId}
   onClick={()=>setConfirm('conversation')}>Delete this chat’s execution history</button>
  <button type="button" className="secondary" disabled={disabled||working} onClick={()=>setConfirm('all')}>Clear all execution history</button>
  {confirm&&<div className="tool-stack">
   <p>{confirm==='all'?'Delete all saved execution history for this Chrome profile?':'Delete execution records associated with this chat?'}</p>
   <button type="button" className="secondary" disabled={disabled||working} onClick={()=>void erase()}>Confirm delete</button>
   <button type="button" className="quiet" disabled={working} onClick={()=>setConfirm(undefined)}>Cancel</button>
  </div>}
  </>}
  {message&&<small aria-live="polite">{message}</small>}
 </div>;
}
