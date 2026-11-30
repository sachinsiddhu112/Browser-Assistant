import React,{useEffect,useState} from 'react';
import {HTTPS_ACCESS} from '../../core/page-access';

export function WebsiteAccess({disabled}:{disabled:boolean}){
 const [granted,setGranted]=useState<boolean|null>(null);
 const [working,setWorking]=useState(false);
 const [message,setMessage]=useState('');
 useEffect(()=>{
  let live=true;
  const check=()=>void browser.permissions.contains({origins:[HTTPS_ACCESS]}).then(
   value=>{if(live)setGranted(value)},
   ()=>{if(live){setGranted(null);setMessage('Could not check website access. Manage it in Chrome’s extension settings.');}},
  );
  check();
  browser.permissions.onAdded.addListener(check);
  browser.permissions.onRemoved.addListener(check);
  return()=>{live=false;browser.permissions.onAdded.removeListener(check);browser.permissions.onRemoved.removeListener(check)};
 },[]);
 async function toggle(){
  if(granted===null||working)return;
  setWorking(true);setMessage('');
  try{
   const scope={origins:[HTTPS_ACCESS]};
   // Request directly in the click handler to preserve the user gesture.
   if(granted)await browser.permissions.remove(scope);
   else await browser.permissions.request(scope);
   const active=await browser.permissions.contains(scope);
   setGranted(active);
   setMessage(active?(granted?'Access is still on. You can revoke it in Chrome’s extension settings.':'All HTTPS sites access is on.'):
    granted?'All HTTPS sites access is off.':'Broad access wasn’t granted. Per-site access still works.');
  }catch{
   setMessage('Could not change website access. Check Chrome’s extension settings.');
  }finally{setWorking(false)}
 }
 return <details className="card settings">
  <summary>Website access</summary>
  <div className="settings-body tool-stack">
   <p><strong>{granted===true?'All HTTPS sites':granted===false?'Per-site access':'Checking website access…'}</strong></p>
   <p className="muted">Optional: allow access to all HTTPS sites when you run a task, so Chrome does not have to ask on each new site. Turn it off here or in Chrome. Payment and banking tasks aren’t supported. The extension blocks pages it detects as sensitive; Chrome’s grant itself covers those sites too.</p>
   <p className="muted">This does not approve a destination, form fill, or payment. Existing reviews still apply.</p>
   <button type="button" className="secondary" disabled={disabled||working||granted===null} onClick={()=>void toggle()}>
    {granted?'Turn off all-sites access':'Allow all HTTPS sites'}
   </button>
   {message&&<p className="muted" role="status">{message}</p>}
  </div>
 </details>;
}
