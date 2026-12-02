import {useEffect,useState} from 'react';
import {checkedSite,destinationKey,SAVED_DESTINATIONS,verifiedSiteRecords,type VerifiedSite} from '../../core/agent/site-resolver';
import {assertSiteAccess} from '../../core/page-access';

export function SavedWebsites({active,disabled}:{active:boolean;disabled:boolean}){
 const [records,setRecords]=useState<VerifiedSite[]>([]);
 const [name,setName]=useState(''),[url,setUrl]=useState(''),[aliases,setAliases]=useState('');
 const [editing,setEditing]=useState<string>(),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const load=async()=>verifiedSiteRecords((await browser.storage.local.get(SAVED_DESTINATIONS))[SAVED_DESTINATIONS],Date.now(),true);
 useEffect(()=>{if(active)void load().then(setRecords,()=>setNotice('Saved websites are unavailable.'))},[active]);
 const clear=()=>{setEditing(undefined);setName('');setUrl('');setAliases('')};
 const change=async(deleteKey?:string)=>{
  setBusy(true);setNotice('');
  try{
   const records=await navigator.locks.request('browser-assistant-destination-cache',async()=>{
    const current=await load();
    if(deleteKey){
     const next=current.filter(x=>x.key!==deleteKey);await browser.storage.local.set({[SAVED_DESTINATIONS]:next});return next;
    }
    const label=name.trim(),key=destinationKey(label),aliasKeys=[...new Set(aliases.split(',').map(destinationKey).filter(x=>x&&x!==key))];
    const site=checkedSite(url.trim(),'new');
    if(!site||!/^[\p{L}\p{N}][\p{L}\p{N} &'.-]{0,79}$/u.test(label)||!key||
       aliasKeys.length>8||aliasKeys.some(x=>x.length>80))throw new Error('Use a website name, a public HTTPS address and at most eight aliases.');
    await assertSiteAccess(site.url);
    const others=current.filter(x=>x.key!==editing);
    if(editing&&others.length===current.length)throw new Error('This entry changed. Open Saved details again to refresh it.');
    if(others.length>=24)throw new Error('Remove an existing entry before saving another website.');
    if(others.some(x=>[x.key,...x.aliases??[]].some(k=>k===key||aliasKeys.includes(k))))throw new Error('That name or alias already belongs to a saved website.');
    const next:VerifiedSite[]=[{key,url:site.url,at:current.find(x=>x.key===editing)?.at??Date.now(),name:label,aliases:aliasKeys,source:'user_saved'},...others];
    await browser.storage.local.set({[SAVED_DESTINATIONS]:next});return next;
   });
   setRecords(records);
   if(!deleteKey||editing===deleteKey)clear();
   setNotice(deleteKey?'Website removed.':'Website saved on this device.');
  }catch(error){setNotice(error instanceof Error?error.message:'The website could not be saved.')}
  finally{setBusy(false)}
 };
 return <div className="settings-body tool-stack" aria-label="Saved websites">
  <h3>Saved websites</h3>
  <p className="muted">Save a name or alias to open a website by name. This does not grant Chrome access or override blocked websites. Private email stays on this device.</p>
  {records.map(row=><div key={row.key} className="tool-stack">
   <span>{row.name??row.key} · {new URL(row.url).hostname}</span>
   <div className="toolbar">
    <button type="button" className="secondary" disabled={disabled||busy} aria-label={'Edit '+(row.name??row.key)} onClick={()=>{setEditing(row.key);setName(row.name??row.key);setUrl(row.url);setAliases(row.aliases?.join(', ')??'')}}>Edit</button>
    <button type="button" className="secondary" disabled={disabled||busy} aria-label={'Remove '+(row.name??row.key)} onClick={()=>void change(row.key)}>Remove</button>
   </div>
  </div>)}
  <label>Website name<input value={name} maxLength={80} onChange={e=>setName(e.target.value)} disabled={disabled||busy}/></label>
  <label>Website address<input value={url} maxLength={450} placeholder="https://" onChange={e=>setUrl(e.target.value)} disabled={disabled||busy}/></label>
  <label>Aliases (optional, separated by commas)<input value={aliases} maxLength={500} onChange={e=>setAliases(e.target.value)} disabled={disabled||busy}/></label>
  <button type="button" className="secondary" disabled={disabled||busy||!name.trim()||!url.trim()} onClick={()=>void change()}>{editing?'Save changes':'Save website'}</button>
  {editing&&<button type="button" className="secondary" disabled={disabled||busy} onClick={clear}>Cancel edit</button>}
  {notice&&<small aria-live="polite">{notice}</small>}
 </div>;
}
