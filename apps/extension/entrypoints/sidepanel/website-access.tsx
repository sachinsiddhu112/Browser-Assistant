import React,{useEffect,useState} from 'react';
import {HTTPS_ACCESS} from '../../core/page-access';

const ACCESS_SETUP_KEY='assistant.websiteAccessSetupDone';

export function WebsiteAccess({disabled}:{disabled:boolean}){
 const [granted,setGranted]=useState<boolean|null>(null);
 const [working,setWorking]=useState(false);
 const [setupDone,setSetupDone]=useState<boolean|null>(null);
 const [message,setMessage]=useState('');
 useEffect(()=>{
  let live=true;
  const check=()=>void browser.permissions.contains({origins:[HTTPS_ACCESS]}).then(
   value=>{if(live)setGranted(value)},
   ()=>{if(live){setGranted(null);setMessage('Could not check website access. Manage it in Chrome’s extension settings.');}},
  );
  check();
  void browser.storage.local.get(ACCESS_SETUP_KEY).then(
   settings=>{if(live)setSetupDone(settings[ACCESS_SETUP_KEY]===true)},
   ()=>{if(live)setSetupDone(false)},
  );
  browser.permissions.onAdded.addListener(check);
  browser.permissions.onRemoved.addListener(check);
  return()=>{live=false;browser.permissions.onAdded.removeListener(check);browser.permissions.onRemoved.removeListener(check)};
 },[]);
 async function finishSetup(){
  await browser.storage.local.set({[ACCESS_SETUP_KEY]:true});
  setSetupDone(true);
 }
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
   if(active&&!setupDone)await finishSetup();
   setMessage(active?(granted?'Access is still on. You can revoke it in Chrome’s extension settings.':'All HTTPS sites access is on.'):
    granted?'All HTTPS sites access is off.':'Broad access wasn’t granted. Per-site access still works.');
  }catch{
   setMessage('Could not change website access. Check Chrome’s extension settings.');
  }finally{setWorking(false)}
 }
 const showSetup=setupDone===false&&granted===false;
 return <details className="card settings" open={showSetup||undefined}>
  <summary>Website access</summary>
  <div className="settings-body tool-stack">
   <p><strong>{granted===true?'All HTTPS sites':granted===false?'Per-site access':'Checking website access…'}</strong></p>
   {showSetup&&<h2>Choose how Browser Assistant can access websites</h2>}
   <p className="muted"><strong>All HTTPS sites:</strong> Approve once in Chrome. Run tasks on supported sites without granting access one by one.</p>
   <p className="muted"><strong>Only when I click:</strong> Use the toolbar icon on the tab you want to work on. Chrome may ask before the assistant reads a new destination.</p>
   <p className="muted">Change this anytime here or in Chrome. The assistant blocks banking and payment pages it detects, but Chrome’s all-sites grant does not exclude those pages.</p>
   <p className="muted">This does not approve a destination, form fill, or payment. Existing reviews still apply.</p>
   <button type="button" className="secondary" disabled={disabled||working||granted===null} onClick={()=>void toggle()}>
    {granted?'Turn off all-sites access':'Allow all HTTPS sites'}
   </button>
   {showSetup&&<button type="button" className="secondary" disabled={disabled||working} onClick={()=>void finishSetup().catch(()=>setMessage('Could not save the choice. Per-site access is still on.'))}>Only when I click</button>}
   {message&&<p className="muted" aria-live="polite">{message}</p>}
  </div>
 </details>;
}
