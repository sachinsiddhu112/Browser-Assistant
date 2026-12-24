import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {accountUsage} from '../../core/cloud-account';
import {CloudAccountPanel,type CloudUsage} from './cloud-account-panel';
import {ConversationPanel} from './conversation-panel';
import './style.css';

declare const __ASSISTANT_BUILD_COMMIT__:string|null;
if(__ASSISTANT_BUILD_COMMIT__)document.documentElement.dataset.buildCommit=__ASSISTANT_BUILD_COMMIT__;

function App(){
 const [usage,onUsage]=useState<CloudUsage|null|undefined>(undefined);
 const [checkFailed,setCheckFailed]=useState(false);
 const status=useRef(0);
 const refresh=useCallback(()=>{
  const request=++status.current;
  setCheckFailed(false);
  void accountUsage().then(value=>{
   if(request===status.current)onUsage(value);
  }).catch(()=>{
   if(request===status.current)setCheckFailed(true);
  });
 },[]);
 useEffect(()=>{
  refresh();
  const timer=window.setInterval(()=>{if(!document.hidden)refresh()},30_000);
  return ()=>{++status.current;window.clearInterval(timer)};
 },[refresh]);
 const updateUsage=(value:CloudUsage|null)=>{++status.current;setCheckFailed(false);onUsage(value)};
 if(usage)return <ConversationPanel usage={usage} onUsage={updateUsage}/>;
 return <main className="panel login-panel">
  <header className="hero"><h1>Browser Assistant</h1><p>Chat with your browser assistant.</p>
   {usage===undefined?(checkFailed?<>
    <p role="alert">Could not verify your session. Try again.</p>
    <button className="google-login" type="button" onClick={refresh}>Retry</button>
   </>:<p role="status">Checking sign-in…</p>):<CloudAccountPanel usage={null} onUsage={updateUsage}/>}
  </header>
 </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
