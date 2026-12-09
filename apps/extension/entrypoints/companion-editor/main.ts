import './style.css';
import {MAX_DICTATION_CHARS,startLocalDictation,type DictationControls} from '../../core/on-device';

const input=document.querySelector<HTMLTextAreaElement>('#command')!;
const submit=document.querySelector<HTMLButtonElement>('#send')!;
const mic=document.querySelector<HTMLButtonElement>('#mic')!;
const status=document.querySelector<HTMLParagraphElement>('#status')!;
const form=document.querySelector('form')!;
const params=new URLSearchParams(location.hash.slice(1));
const token=params.get('editor');
const recording=window===window.top&&params.has('dictation')&&!!window.opener;
let collector:Window|null=null;
let sending=false;
const sync=()=>{submit.disabled=sending||!input.value.trim()};
input.addEventListener('input',sync);

if(recording){
 submit.textContent='Use transcript';
 const owner=window.opener as Window;
 const enable=document.createElement('button');enable.type='button';enable.hidden=true;
 enable.textContent='Allow microphone access';status.after(enable);
 enable.addEventListener('click',async event=>{
  if(!event.isTrusted)return;
  enable.disabled=true;
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
   for(const track of stream.getTracks())track.stop();
   enable.hidden=true;status.textContent='Microphone access is ready. Click Dictate.';
  }catch{status.textContent='Chrome did not grant microphone access. You can still type.'}
  finally{enable.disabled=false}
 });
 let controls:DictationControls|undefined;
 let active:AbortController|undefined;
 async function dictate(){
  if(active){if(controls)controls.stop();else active.abort();return}
  const session=new AbortController();active=session;
  mic.textContent='Stop dictation';status.textContent='Starting the microphone…';
  try{
   const started=await startLocalDictation(text=>{
    input.value=text;sync();
   },(reason,code)=>{
    if(active!==session)return;
    active=undefined;controls=undefined;mic.textContent='Dictate';
    enable.hidden=code!=='not-allowed';
    status.textContent=reason??'Review your transcript.';
   },{signal:session.signal,onAudioStart:()=>{status.textContent='Listening…'}});
   if(active===session)controls=started;
  }catch(error){
   active=undefined;controls=undefined;mic.textContent='Dictate';
   status.textContent=error instanceof Error?error.message:'Could not start dictation.';
  }
 }
 mic.addEventListener('click',event=>{if(event.isTrusted)void dictate()});
 window.addEventListener('pagehide',()=>active?.abort(),{once:true});
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(!event.isTrusted||submit.disabled)return;
  active?.abort();
  owner.postMessage({type:'companion-transcript',text:input.value},location.origin);
  window.close();
 });
}else{
 mic.addEventListener('click',event=>{
  if(!event.isTrusted)return;
  if(collector&&!collector.closed){collector.focus();return}
  collector=window.open(browser.runtime.getURL('/companion-editor.html')+'#dictation','_blank','popup,width=400,height=310');
  status.textContent=collector?'Click Dictate in the microphone window.':'Could not open the microphone window.';
 });
 window.addEventListener('message',event=>{
  if(!collector||event.source!==collector||event.origin!==location.origin||event.data?.type!=='companion-transcript'||
     typeof event.data.text!=='string'||event.data.text.length>MAX_DICTATION_CHARS)return;
  input.value=event.data.text;status.textContent='Review your transcript.';sync();input.focus();
 });
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(!event.isTrusted||submit.disabled||!token)return;
  sending=true;sync();
  void browser.runtime.sendMessage({type:'COMPANION_EDITOR_DRAFT',token,text:input.value.trim()})
   .then(result=>{
    if(!result?.accepted)throw Error();
    input.value='';status.textContent='Draft is ready in the side panel.';
   }).catch(()=>{status.textContent='Could not send this draft. Check that the original tab is active.'})
   .finally(()=>{sending=false;sync()});
 });
}
