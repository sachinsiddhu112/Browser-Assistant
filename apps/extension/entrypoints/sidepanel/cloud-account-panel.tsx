import {useState,type ReactNode} from 'react';
import {accountUsage,endAccountSession,signIn} from '../../core/cloud-account';

export type CloudUsage=NonNullable<Awaited<ReturnType<typeof accountUsage>>>;

export function CloudAccountPanel({usage,onUsage,firstAction}:{usage:CloudUsage|null;onUsage:(value:CloudUsage|null)=>void;firstAction?:ReactNode}){
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [confirmDelete,setConfirmDelete]=useState(false);

 async function run(work:()=>Promise<void>){
  setBusy(true);
  setMessage('');
  try{await work();onUsage(await accountUsage());setConfirmDelete(false)}
  catch(error){setMessage(error instanceof Error?error.message:'Account request failed.')}
  finally{setBusy(false)}
 }

 return <section aria-label="Cloud account">
  {usage?<>
   <div className="account-actions">
    {firstAction}
    <button type="button" disabled={busy} onClick={()=>void run(()=>endAccountSession())}>Sign out</button>
    <button type="button" disabled={busy||confirmDelete} onClick={()=>setConfirmDelete(true)}>Delete account</button>
   </div>
   <p className="account-quota" title={'Resets '+new Date(usage.resetsAt).toLocaleString()+'. Shared LLM-call allowance is separate.'}>{usage.remaining}/100 account tasks left</p>
   {confirmDelete&&<div className="account-confirm">
    <p>Sign out on all devices and delete your account?</p>
    <button type="button" disabled={busy} onClick={()=>void run(()=>endAccountSession(true))}>Confirm account deletion</button>
    <button type="button" disabled={busy} onClick={()=>setConfirmDelete(false)}>Cancel</button>
   </div>}
  </>:<button className="google-login" type="button" disabled={busy} onClick={()=>void run(signIn)}>{busy?'Signing in…':'Continue with Google'}</button>}
  {message&&<p role="alert">{message}</p>}
 </section>;
}
