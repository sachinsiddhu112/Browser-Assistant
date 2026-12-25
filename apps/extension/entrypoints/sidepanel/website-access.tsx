import React,{useEffect,useState} from 'react';
import {BLOCKED_ORIGINS_KEY,BLOCKED_ORIGIN_LIMIT,originFromInput,readBlockedOrigins} from '../../core/blocked-origins';
import {HTTPS_ACCESS} from '../../core/page-access';
import {PAGE_CONTEXT_KEY,VISION_CONTEXT_KEY} from '../../core/conversation-perception';
import {PRIVATE_CLOUD_VISION_KEY} from '../../core/conversation-private-read';

const ACCESS_SETUP_KEY='assistant.websiteAccessSetupDone';

export function WebsiteAccess({disabled}:{disabled:boolean}){
 const [pageContext,setPageContext]=useState(false),[vision,setVision]=useState(false),[savingCapture,setSavingCapture]=useState(false),[privateVision,setPrivateVision]=useState(false);
 useEffect(()=>{let live=true;void browser.storage.local.get([PAGE_CONTEXT_KEY,VISION_CONTEXT_KEY,PRIVATE_CLOUD_VISION_KEY]).then(value=>{if(live){setPageContext(value[PAGE_CONTEXT_KEY]===true);setVision(value[VISION_CONTEXT_KEY]===true);setPrivateVision(value[PRIVATE_CLOUD_VISION_KEY]===true)}},()=>{});return()=>{live=false}},[]);
 async function changeCapture(key:string,enabled:boolean){
  const oldPage=pageContext,oldVision=vision,oldPrivate=privateVision;
  setSavingCapture(true);
  if(key===PAGE_CONTEXT_KEY){setPageContext(enabled);if(!enabled){setVision(false);setPrivateVision(false)}}else if(key===VISION_CONTEXT_KEY){setVision(enabled);if(!enabled)setPrivateVision(false)}else setPrivateVision(enabled);
  try{
   await browser.storage.local.set(key===PAGE_CONTEXT_KEY&&!enabled?{[PAGE_CONTEXT_KEY]:false,[VISION_CONTEXT_KEY]:false,[PRIVATE_CLOUD_VISION_KEY]:false}:key===VISION_CONTEXT_KEY&&!enabled?{[VISION_CONTEXT_KEY]:false,[PRIVATE_CLOUD_VISION_KEY]:false}:{[key]:enabled});
  }catch{setPageContext(oldPage);setVision(oldVision);setPrivateVision(oldPrivate);setMessage('Could not save the page context setting.')}
  finally{setSavingCapture(false)}
 }
 const [granted,setGranted]=useState<boolean|null>(null);
 const [working,setWorking]=useState(false);
 const [setupDone,setSetupDone]=useState<boolean|null>(null);
 const [message,setMessage]=useState('');
 const [blocked,setBlocked]=useState<string[]|null>(null);
 const [entry,setEntry]=useState('');
 const [blockMessage,setBlockMessage]=useState('');
 const [savingBlock,setSavingBlock]=useState(false);
 useEffect(()=>{
  let live=true;
  const refresh=()=>void readBlockedOrigins().then(list=>{if(live)setBlocked(list)},()=>{
   if(live){setBlocked(null);setBlockMessage('Could not load your blocked websites.')}
  });
  const listener=(changes:Record<string,unknown>,area:string)=>{if(area==='local'&&BLOCKED_ORIGINS_KEY in changes)refresh()};
  refresh();
  browser.storage.onChanged.addListener(listener);
  return()=>{live=false;browser.storage.onChanged.removeListener(listener)};
 },[]);
 async function changeBlock(raw:string,remove=false){
  const origin=originFromInput(raw);
  if(!origin){setBlockMessage('Enter a valid HTTP or HTTPS website, such as example.com.');return}
  setSavingBlock(true);setBlockMessage('');
  try{
   const current=await readBlockedOrigins();
   if(!remove&&current.includes(origin)){setBlockMessage(origin+' is already blocked.');return}
   if(!remove&&current.length>=BLOCKED_ORIGIN_LIMIT){setBlockMessage('Remove an entry before adding more than 100 websites.');return}
   const next=remove?current.filter(value=>value!==origin):[...current,origin];
   await browser.storage.local.set({[BLOCKED_ORIGINS_KEY]:next});
   setBlocked(next);
   if(!remove)setEntry('');
   setBlockMessage(remove?origin+' removed from the blocked list.':origin+' is blocked.');
  }catch{setBlockMessage('Could not save the blocked list. Please try again.')}
  finally{setSavingBlock(false)}
 }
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
    granted?'All HTTPS sites access is off.':'Broad access wasn’t granted. You can grant persistent access for individual sites in Chrome.');
  }catch{
   setMessage('Could not change website access. Check Chrome’s extension settings.');
  }finally{setWorking(false)}
 }
 const showSetup=setupDone===false&&granted===false;
 return <div className="settings-body tool-stack">
   <p><strong>{granted===true?'All HTTPS sites':granted===false?'Per-site access':'Checking website access…'}</strong></p>
   {showSetup&&<h2>Choose how Browser Assistant can access websites</h2>}
   <p className="muted"><strong>All HTTPS sites:</strong> Approve once in Chrome. Run tasks on supported sites without granting access one by one.</p>
   <p className="muted"><strong>Individual websites:</strong> Grant persistent access through Chrome’s extension site-access settings before asking the assistant to inspect those sites.</p>
   <p className="muted">Change this anytime here or in Chrome. The assistant blocks banking and payment pages it detects, but Chrome’s all-sites grant does not exclude those pages.</p>
   <p className="muted">This does not approve a destination, form fill, or payment. Existing reviews still apply.</p>
   <button type="button" className="secondary" disabled={disabled||working||granted===null} onClick={()=>void toggle()}>
    {granted?'Turn off all-sites access':'Allow all HTTPS sites'}
   </button>
   {showSetup&&<button type="button" className="secondary" disabled={disabled||working} onClick={()=>void finishSetup().catch(()=>setMessage('Could not save the choice. Per-site access is still on.'))}>Configure site access later</button>}
   <section className="tool-stack" aria-label="Conversation perception">
    <h2>Conversation page context</h2>
    <label><input type="checkbox" checked={pageContext} disabled={disabled||savingCapture} onChange={e=>void changeCapture(PAGE_CONTEXT_KEY,e.target.checked)}/> Share visible page context with the cloud agent on websites with persistent access</label>
    <p className="muted">This applies to future conversational turns, including a selected background tab. Blocked websites, banking, payment and sign-in pages remain excluded.</p>
    <label><input type="checkbox" checked={vision} disabled={disabled||savingCapture||!pageContext} onChange={e=>void changeCapture(VISION_CONTEXT_KEY,e.target.checked)}/> Allow screenshots and accessibility context on permitted websites</label>
    <p className="muted">Approve once; screenshots may be sent to the configured cloud model. Chrome shows a debugger warning when a capture is active. You can turn capture off here at any time.</p>
    <label><input type="checkbox" checked={privateVision} disabled={disabled||savingCapture||!pageContext||!vision} onChange={e=>void changeCapture(PRIVATE_CLOUD_VISION_KEY,e.target.checked)}/> Include private notification, message and inbox pages in cloud vision</label>
    <p className="muted">When you explicitly ask to read or navigate within a permitted private conversation, visible text, actionable controls or a screenshot may be sent to the backend and configured cloud model. The app does not save screenshots; the provider may apply its own retention policy. This is an ongoing opt-in, not a per-navigation approval. Block any website you want excluded or turn this off. Authentication, payment and detected sensitive forms stay excluded.</p>
   </section>
   <section className="blocked-websites" aria-labelledby="blocked-websites-title">
    <h2 id="blocked-websites-title">Blocked websites</h2>
    <p>The assistant won’t open, read, or act on these addresses, even with All HTTPS sites enabled. This does not block your own browsing.</p>
    <p>Each entry covers the exact scheme, hostname and port. For example, blocking https://example.com does not block https://www.example.com. Add each separately.</p>
    <form className="block-form" noValidate onSubmit={e=>{e.preventDefault();if(!disabled&&!savingBlock&&blocked)void changeBlock(entry)}}>
     <label htmlFor="blocked-origin">Website address</label>
     <input id="blocked-origin" type="text" maxLength={2048} placeholder="https://example.com" value={entry} disabled={disabled||savingBlock||blocked===null} onChange={e=>setEntry(e.target.value)}/>
     <button className="secondary" type="submit" disabled={disabled||savingBlock||blocked===null||!entry.trim()}>Block website</button>
    </form>
    {blocked?.length===0&&<p>No websites blocked.</p>}
    {!!blocked?.length&&<ul className="blocked-list">{blocked.map(origin=><li key={origin}>
     <span>{origin}</span><button type="button" className="quiet" aria-label={'Remove '+origin+' from blocked websites'} disabled={disabled||savingBlock} onClick={()=>void changeBlock(origin,true)}>Remove</button>
    </li>)}</ul>}
    {blockMessage&&<p role="status" aria-label="Blocked website status">{blockMessage}</p>}
   </section>
   {message&&<p className="muted" aria-live="polite">{message}</p>}
 </div>;
}
