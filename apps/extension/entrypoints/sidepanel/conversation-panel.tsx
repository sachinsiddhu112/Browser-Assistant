import React,{useEffect,useRef,useState} from 'react';
import {type PanelEvent,type PanelInput,CONVERSATION_PORT} from '../../core/conversation-runtime';
import {type Review} from '../../core/conversation-executor';
import {startLocalDictation,type DictationControls} from '../../core/on-device';
import {createBundledVoice} from '../../core/bundled-voice';
import {createResultSpeech,readVoicePreference} from '../../core/result-speech';
import {createConversationSpeech} from '../../core/conversation-speech';
import {WebsiteAccess} from './website-access';
import {CloudAccountPanel,type CloudUsage} from './cloud-account-panel';

type Message={role:'user'|'assistant';text:string;id:string};
export function ConversationPanel({usage,onUsage,onClassic}:{usage:CloudUsage;onUsage:(next:CloudUsage|null)=>void;onClassic:()=>void}){
 const [messages,setMessages]=useState<Message[]>([]),[draft,setDraft]=useState(''),[stream,setStream]=useState('');
 const [busy,setBusy]=useState(false),[ready,setReady]=useState(false),[notice,setNotice]=useState('Opening conversation…');
 const [review,setReview]=useState<Review>(),[settings,setSettings]=useState(false),[speaking,setSpeaking]=useState(false),[listening,setListening]=useState(false);
 const [voice]=useState(createBundledVoice);
 const [speech]=useState(()=>createConversationSpeech(createResultSpeech(voice),()=>setNotice('Audio unavailable; the response is still visible.')));
 const speakRef=useRef(false),preference=useRef('auto'),active=useRef<string|undefined>(undefined),delta=useRef(''),dictation=useRef<DictationControls|undefined>(undefined),dictationAbort=useRef<AbortController|undefined>(undefined);
 const port=useRef<ReturnType<typeof browser.runtime.connect>|undefined>(undefined);
 const end=useRef<HTMLDivElement>(null);
 function send(event:PanelInput){try{port.current?.postMessage(event)}catch{setNotice('Conversation disconnected. Reopen the side panel.');setBusy(false);setReady(false)}}
 useEffect(()=>{
  let live=true;
  void browser.storage.local.get(['assistant.speakResults','assistant.speakerVoice']).then(value=>{
   if(live){speakRef.current=value['assistant.speakResults']===true;setSpeaking(speakRef.current);preference.current=readVoicePreference(value['assistant.speakerVoice'])}
  }).catch(()=>{});
  const session=browser.runtime.connect({name:CONVERSATION_PORT});port.current=session;
  session.onDisconnect.addListener(()=>{if(live){speech.cancel();setReady(false);setBusy(false);setReview(undefined);setNotice('Conversation interrupted. Check browser changes and reopen this panel.')}});
  session.onMessage.addListener((raw:unknown)=>{
   if(!live)return;
   const event=raw as PanelEvent;
   if(event.type==='state'){setNotice(event.message);setReady(true);return}
   if(event.type==='review'){setReview(event.review);setNotice('Review browser operation');return}
   if(event.type==='review_closed'){setReview(undefined);return}
   if(event.type==='reset'){setMessages([]);setStream('');setReview(undefined);setNotice('Ready');speech.cancel();return}
   if(event.type==='disconnected'){
    speech.cancel();setBusy(false);setReview(undefined);setStream('');active.current=undefined;
    setNotice(event.active?'Connection interrupted. Verify any browser changes before starting a new chat.':'Connection closed. Start a new chat if previous context was lost.');return;
   }
   if(!('id' in event)||event.id!==active.current)return;
   if(event.type==='segment'){delta.current='';setStream('');speech.start(preference.current);return}
   if(event.type==='delta'){
    delta.current+=event.text;setStream(delta.current);
    if(speakRef.current)speech.append(event.text);
    return;
   }
   if(event.type==='done'){
    if(speakRef.current){
     if(event.text===delta.current)speech.append('',true);
     else{speech.start(preference.current);speech.append(event.text,true)}
    }
    setMessages(old=>[...old,{id:event.id+'-assistant',role:'assistant',text:event.text}]);setNotice('Ready');
   }else if(event.type==='error'||event.type==='cancelled'){
    speech.cancel();
    setNotice(event.type==='error'?event.message:'Stopped. Verify any changes that may already have occurred.');
   }else return;
   setBusy(false);setReview(undefined);setStream('');active.current=undefined;
  });
  void browser.windows.getCurrent().then(window=>{if(live&&window.id!==undefined)session.postMessage({type:'init',windowId:window.id})}).catch(()=>setNotice('Could not identify the browser window.'));
  return()=>{live=false;session.disconnect();speech.cancel();voice.dispose();dictationAbort.current?.abort();dictation.current?.abort()};
 },[]);
 useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[messages,stream,review]);
 function submit(){
  const text=draft.trim();
  if(!text||busy||!ready||listening||active.current)return;
  voice.arm();speech.start(preference.current);
  const id=crypto.randomUUID();active.current=id;delta.current='';
  setMessages(old=>[...old.slice(-39),{role:'user',id,text}]);setDraft('');setBusy(true);setStream('');
  send({type:'turn',id,text});
 }
 function toggleSpeak(){
  voice.arm();
  speakRef.current=!speakRef.current;setSpeaking(speakRef.current);
  if(!speakRef.current)speech.cancel();else speech.start(preference.current);
  void browser.storage.local.set({'assistant.speakResults':speakRef.current}).catch(()=>{});
 }
 async function dictate(){
  if(listening){dictation.current?.stop();return}
  speech.cancel();const controller=new AbortController();dictationAbort.current=controller;setListening(true);
  try{dictation.current=await startLocalDictation(setDraft,(error)=>{setListening(false);dictation.current=undefined;if(error)setNotice(error)},{signal:controller.signal})}
  catch{setListening(false);setNotice('On-device dictation is unavailable. Use Classic mode to set up the speech pack, or type your message.')}
 }
 return <main className="panel conversation-panel">
  <header className="hero"><h1>Browser Assistant</h1><p>Conversational agent · Preview</p>
   <CloudAccountPanel usage={usage} onUsage={onUsage} firstAction={<button type="button" disabled={busy||listening} onClick={()=>{speech.cancel();send({type:'reset'})}}>New chat</button>}/>
  </header>
  <div className="conversation-toolbar">
   <button className="secondary" disabled={busy||listening} onClick={onClassic}>Classic mode</button>
   <button className="secondary" disabled={busy||listening} onClick={()=>setSettings(value=>!value)}>Website access</button>
   <button className="secondary" disabled={busy||!ready} onClick={()=>send({type:'current_tab'})}>Use current tab</button>
  </div>
  {settings&&<section className="card"><WebsiteAccess disabled={busy}/></section>}
  <section className="card conversation-transcript" aria-label="Conversation" role="log" aria-live="polite">
   {!messages.length&&!stream&&<p className="muted">Ask about a page, give a browser task, or continue a conversation. Enable page context and screenshots in Website access.</p>}
   {messages.map(message=><article key={message.id} className={'conversation-message '+message.role}><strong>{message.role==='user'?'You':'Assistant'}</strong><p>{message.text}</p></article>)}
   {stream&&<article className="conversation-message assistant"><strong>Assistant · responding</strong><p>{stream}</p></article>}
   <div ref={end}/>
  </section>
  {review&&<section className="card review" aria-label="Browser action review"><h2>{review.title}</h2><p className="target">{review.site}</p><p className="conversation-review-detail">{review.detail}</p><div className="composer-actions"><button className="primary" onClick={()=>send({type:'review',id:review.id,allow:true})}>Approve</button><button className="secondary" onClick={()=>send({type:'review',id:review.id,allow:false})}>Decline</button></div></section>}
  <p role="status" className="muted">{notice}</p>
  <form className="card composer" onSubmit={event=>{event.preventDefault();submit()}}>
   <label htmlFor="conversation-draft">Message</label>
   <textarea id="conversation-draft" value={draft} maxLength={4000} onChange={event=>setDraft(event.target.value)} placeholder="Ask a question or give a browser task…" disabled={busy}/>
   <div className="composer-actions">
    <button type="button" className="secondary" disabled={busy} onClick={()=>void dictate()}>{listening?'Stop mic':'Mic'}</button>
    <button type="button" className="secondary" aria-pressed={speaking} onClick={toggleSpeak}>Voice {speaking?'on':'off'}</button>
    {busy?<button type="button" className="secondary" onClick={()=>{speech.cancel();send({type:'cancel'})}}>Stop</button>:<button className="primary" disabled={!ready||listening||!draft.trim()} type="submit">Send</button>}
   </div>
  </form>
 </main>;
}
