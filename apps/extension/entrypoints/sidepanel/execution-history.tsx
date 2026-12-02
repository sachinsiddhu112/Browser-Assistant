import {useEffect,useState} from 'react';
import {HISTORY_KEY,RETENTION_DAYS} from '../../core/context/contracts';
import {createIndexedJournal} from '../../core/context/indexeddb';

export function ExecutionHistory({active,disabled,conversationId}:{active:boolean;disabled:boolean;conversationId?:string}){
 const [enabled,setEnabled]=useState<boolean>(),[working,setWorking]=useState(false);
 const [message,setMessage]=useState(''),[confirm,setConfirm]=useState<'conversation'|'all'>();
 useEffect(()=>{
  if(!active)return;
  let mounted=true;
  void browser.storage.local.get(HISTORY_KEY).then(values=>{if(mounted)setEnabled(values[HISTORY_KEY]===true)},()=>{
   if(mounted)setMessage('Could not read the history setting.');
  });
  return ()=>{mounted=false;setConfirm(undefined)};
 },[active,conversationId]);
 async function change(next:boolean){
  setWorking(true);setMessage('');
  try{await browser.storage.local.set({[HISTORY_KEY]:next});setEnabled(next)}
  catch{setMessage('Could not save the history setting.')}
  finally{setWorking(false)}
 }
 async function erase(){
  setWorking(true);setMessage('');
  try{
   const journal=createIndexedJournal(indexedDB);
   if(confirm==='conversation'&&conversationId)await journal.removeConversation(conversationId);
   else if(confirm==='all')await journal.clear();
   setConfirm(undefined);setMessage('Local execution history deleted.');
  }catch{setMessage('Could not delete local execution history.')}
  finally{setWorking(false)}
 }
 return <div className="tool-stack" aria-label="Execution history">
  <h3>Execution history</h3>
  <label><input type="checkbox" checked={enabled===true} disabled={disabled||working||enabled===undefined}
   onChange={e=>void change(e.currentTarget.checked)}/> Keep execution history on this device</label>
  <p className="muted">Off by default. Saves operation types and verification records, not conversations, website contents, or draft text. Finished records expire after {RETENTION_DAYS} days. Turning this off does not erase existing records.</p>
  <button type="button" className="secondary" disabled={disabled||working||!conversationId}
   onClick={()=>setConfirm('conversation')}>Delete this chat’s execution history</button>
  <button type="button" className="secondary" disabled={disabled||working} onClick={()=>setConfirm('all')}>Clear all execution history</button>
  {confirm&&<div className="tool-stack">
   <p>{confirm==='all'?'Delete all saved execution history for this Chrome profile?':'Delete execution records associated with this chat?'}</p>
   <button type="button" className="secondary" disabled={disabled||working} onClick={()=>void erase()}>Confirm delete</button>
   <button type="button" className="quiet" disabled={working} onClick={()=>setConfirm(undefined)}>Cancel</button>
  </div>}
  {message&&<small aria-live="polite">{message}</small>}
 </div>;
}
