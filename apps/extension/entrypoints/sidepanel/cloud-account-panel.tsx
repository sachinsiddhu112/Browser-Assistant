import {useEffect,useState} from 'react';
import {accountUsage,endAccountSession,signIn} from '../../core/cloud-account';

export function CloudAccountPanel(){
 const [usage,setUsage]=useState<Awaited<ReturnType<typeof accountUsage>>>(null);
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [confirmDelete,setConfirmDelete]=useState(false);

 useEffect(()=>{
  let active=true;
  const refresh=()=>void accountUsage().then(value=>{if(active)setUsage(value)}).catch(()=>{});
  refresh();
  const timer=window.setInterval(()=>{if(!document.hidden)refresh()},30_000);
  return ()=>{active=false;window.clearInterval(timer)};
 },[]);

 async function run(work:()=>Promise<void>){
  setBusy(true);
  setMessage('');
  try{await work();setUsage(await accountUsage());setConfirmDelete(false)}
  catch(error){setMessage(error instanceof Error?error.message:'Account request failed.')}
  finally{setBusy(false)}
 }

 return <section aria-label="Cloud account">
  {usage?<>
   <p>{usage.remaining} of 100 cloud requests left. Resets {new Date(usage.resetsAt).toLocaleString()}.</p>
   <button type="button" disabled={busy} onClick={()=>void run(()=>endAccountSession())}>Sign out</button>
   {confirmDelete?<><p>Sign out on all devices and delete your account?</p>
    <button type="button" disabled={busy} onClick={()=>void run(()=>endAccountSession(true))}>Confirm account deletion</button>
    <button type="button" disabled={busy} onClick={()=>setConfirmDelete(false)}>Cancel</button></>:
    <button type="button" disabled={busy} onClick={()=>setConfirmDelete(true)}>Delete account</button>}
  </>:<button type="button" disabled={busy} onClick={()=>void run(signIn)}>Continue with Google for cloud AI</button>}
  {message&&<p role="alert">{message}</p>}
 </section>;
}
