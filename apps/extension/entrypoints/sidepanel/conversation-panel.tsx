import {ConversationResponse,speechResponse} from '../../core/conversation-format';
import React,{useEffect,useRef,useState} from 'react';
import {type PanelEvent,type PanelInput,CONVERSATION_PORT,PANEL_KEEPALIVE_MS} from '../../core/conversation-runtime';
import {type Review} from '../../core/conversation-executor';
import {startLocalDictation,DictationUnavailable,installEnglishSpeechPack,type DictationControls,type DictationStatus} from '../../core/on-device';
import {companionDraftKey} from '../../core/companion-draft';
import type {PanelUtilityRequest} from '@browser-assistant/shared';
import {createBundledVoice} from '../../core/bundled-voice';
import {createResultSpeech,readVoicePreference,BUNDLED_VOICES,installedResultVoices} from '../../core/result-speech';
import {createConversationSpeech} from '../../core/conversation-speech';
import {Profile,ProfileValuesKey,emptyProfile} from '../../core/profile';
import {WebsiteAccess} from './website-access';
import {CloudAccountPanel,type CloudUsage} from './cloud-account-panel';

type Message={role:'user'|'assistant';text:string;id:string};
export function ConversationPanel({usage,onUsage}:{usage:CloudUsage;onUsage:(next:CloudUsage|null)=>void}){
 const [messages,setMessages]=useState<Message[]>([]),[draft,setDraft]=useState(''),[stream,setStream]=useState('');
 const [busy,setBusy]=useState(false),[ready,setReady]=useState(false),[notice,setNotice]=useState('Opening conversation…');
 const [connectionAttempt,setConnectionAttempt]=useState(0),[reconnectAvailable,setReconnectAvailable]=useState(false);
 const hadTurn=useRef(false);
 const [review,setReview]=useState<Review>(),[settings,setSettings]=useState(false),[speaking,setSpeaking]=useState(false),[listening,setListening]=useState(false);
 const [dictationNotice,setDictationNotice]=useState(''),[speechPack,setSpeechPack]=useState<DictationStatus|null>(null),[installing,setInstalling]=useState(false),[micSetup,setMicSetup]=useState(false);
 const [incomingDraft,setIncomingDraft]=useState<string>();
 const [voicePreference,setVoicePreference]=useState('auto'),[installedVoices,setInstalledVoices]=useState(installedResultVoices);
 const [profile,setProfile]=useState<Profile>(emptyProfile),[profileNotice,setProfileNotice]=useState('');
 const windowId=useRef<number|undefined>(undefined);
 const [voice]=useState(createBundledVoice);
 const [speech]=useState(()=>createConversationSpeech(createResultSpeech(voice),()=>setNotice('Audio unavailable; the response is still visible.')));
 const speakRef=useRef(false),preference=useRef('auto'),active=useRef<string|undefined>(undefined),delta=useRef(''),dictation=useRef<DictationControls|undefined>(undefined),dictationAbort=useRef<AbortController|undefined>(undefined);
 const port=useRef<ReturnType<typeof browser.runtime.connect>|undefined>(undefined);
 const end=useRef<HTMLDivElement>(null);
 const disconnectPort=useRef<(()=>void)|undefined>(undefined);
 function send(event:PanelInput){
  try{if(!port.current)throw new Error('Disconnected');port.current.postMessage(event);return true}
  catch{disconnectPort.current?.();return false}
 }
 async function utility(type:PanelUtilityRequest['type']){
  if(windowId.current===undefined)throw new Error('Could not identify the browser window.');
  const request:PanelUtilityRequest={type,windowId:windowId.current};
  const result=await browser.runtime.sendMessage(request);
  if(result?.ok!==true)throw new Error(typeof result?.error==='string'?result.error:'Unable to use the page launcher.');
  return result as {ok:true;draft?:string|null};
 }
 useEffect(()=>{
  const refresh=()=>setInstalledVoices(installedResultVoices());
  refresh();globalThis.speechSynthesis?.addEventListener?.('voiceschanged',refresh);
  return()=>globalThis.speechSynthesis?.removeEventListener?.('voiceschanged',refresh);
 },[]);
 useEffect(()=>{
  let live=true;
  void browser.storage.local.get(['assistant.speakResults','assistant.speakerVoice']).then(value=>{
   if(live){speakRef.current=value['assistant.speakResults']===true;setSpeaking(speakRef.current);preference.current=readVoicePreference(value['assistant.speakerVoice']);setVoicePreference(preference.current)}
  }).catch(()=>{});
  return()=>{live=false;voice.dispose()};
 },[]);
 useEffect(()=>{
  let live=true,initialized=false,disconnected=false,initialError:string|undefined;
  let retry:ReturnType<typeof setTimeout>|undefined;
  setReady(false);setReconnectAvailable(false);setNotice('Opening conversation…');
  let session:ReturnType<typeof browser.runtime.connect>;
  try{session=browser.runtime.connect({name:CONVERSATION_PORT})}
  catch{setNotice('Conversation could not connect. Try reconnecting.');setReconnectAvailable(true);return}
  port.current=session;
  // Chrome 114+ does not keep an MV3 worker alive merely because a port is
  // open. Send a local-only heartbeat while the panel is mounted, including
  // before its first user turn and while website permissions are configured.
  const heartbeat=setInterval(()=>{try{session.postMessage({type:'keepalive'})}catch{disconnect()}},PANEL_KEEPALIVE_MS);
  const initTimeout=setTimeout(()=>{initialError='Conversation connection timed out. Try reconnecting.';disconnect()},12_000);
  function onDisconnect(){
   if(disconnected)return;disconnected=true;
   clearInterval(heartbeat);clearTimeout(initTimeout);
   if(!live)return;
   port.current=undefined;active.current=undefined;speech.cancel();
   dictationAbort.current?.abort();dictationAbort.current=undefined;dictation.current?.abort();dictation.current=undefined;
   setListening(false);setReady(false);setBusy(false);setReview(undefined);setStream('');
   if(initialized&&!hadTurn.current&&!document.hidden){
    setNotice('Reconnecting…');
    // An idle panel has no command or history to replay. Only reconnect;
    // a new submission must always come from the user.
    retry=setTimeout(()=>setConnectionAttempt(value=>value+1),350);
   }else{
    setReconnectAvailable(true);
    setNotice(initialError??'Conversation interrupted. Check browser changes and reconnect. Your draft is preserved.');
   }
  }
  function disconnect(){onDisconnect();try{session.disconnect()}catch{/* Already disconnected. */}}
  disconnectPort.current=disconnect;
  session.onDisconnect.addListener(onDisconnect);
  session.onMessage.addListener((raw:unknown)=>{
   if(!live||disconnected)return;
   const event=raw as PanelEvent;
   if(event.type==='init_error'){initialError=event.message;setNotice(event.message);return}
   if(event.type==='state'){initialized=true;clearTimeout(initTimeout);setNotice(event.message);setReady(true);setReconnectAvailable(false);return}
   if(event.type==='review'){setReview(event.review);setNotice('Review browser operation');return}
   if(event.type==='review_closed'){setReview(undefined);return}
   if(event.type==='reset'){hadTurn.current=false;setMessages([]);setStream('');setReview(undefined);setNotice('Ready');speech.cancel();return}
   if(event.type==='disconnected'){
    speech.cancel();setBusy(false);setReview(undefined);setStream('');active.current=undefined;
    setNotice(event.active?'Connection interrupted. Verify any browser changes before starting a new chat.':'Connection closed. Start a new chat if previous context was lost.');return;
   }
   if(!('id' in event)||event.id!==active.current)return;
   if(event.type==='segment'){delta.current='';setStream('');speech.start(preference.current);return}
   if(event.type==='delta'){
    delta.current+=event.text;setStream(delta.current);
    // Speak only the finalized response, never provisional provider deltas.
    return;
   }
   if(event.type==='done'){
    if(speakRef.current){
     speech.start(preference.current);speech.append(speechResponse(event.text),true)
    }
    setMessages(old=>old.some(m=>m.id===event.id+'-assistant')?old:[...old,{id:event.id+'-assistant',role:'assistant',text:event.text}]);setNotice('Ready');
   }else if(event.type==='error'||event.type==='cancelled'){
    speech.cancel();
    const message=event.type==='error'?event.message:'Stopped. Verify any changes that may already have occurred.';
    if(event.type==='error')setMessages(old=>[...old,{id:event.id+'-error',role:'assistant',text:message}]);
    setNotice(message);
   }else return;
   setBusy(false);setReview(undefined);setStream('');active.current=undefined;
  });
  function receiveDraft(){void utility('COMPANION_DRAFT_TAKE').then(result=>{if(live&&typeof result.draft==='string')setIncomingDraft(result.draft)}).catch(()=>{})}
  const listener=(changes:Record<string,unknown>,area:string)=>{if(area==='session'&&windowId.current!==undefined&&companionDraftKey(windowId.current) in changes)receiveDraft()};
  browser.storage.onChanged.addListener(listener);
  void browser.windows.getCurrent().then(window=>{
   if(!live||disconnected)return;
   if(window.id===undefined)throw new Error('Window unavailable');
   windowId.current=window.id;session.postMessage({type:'init',windowId:window.id,interrupted:hadTurn.current});receiveDraft()
  }).catch(()=>{if(!live||disconnected)return;initialError='Could not identify the browser window. Try reconnecting.';disconnect()});
  return()=>{live=false;clearInterval(heartbeat);clearTimeout(initTimeout);clearTimeout(retry);browser.storage.onChanged.removeListener(listener);if(port.current===session)port.current=undefined;disconnectPort.current=undefined;disconnect();speech.cancel();dictationAbort.current?.abort();dictation.current?.abort()};
 },[connectionAttempt]);
 useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[messages,stream,review]);
 function submit(){
  const text=draft.trim();
  if(!text||busy||!ready||listening||installing||active.current)return;
  voice.arm();speech.start(preference.current);
  const id=crypto.randomUUID();active.current=id;delta.current='';
  if(!send({type:'turn',id,text}))return;
  hadTurn.current=true;setMessages(old=>[...old.slice(-39),{role:'user',id,text}]);setDraft('');setBusy(true);setStream('');
 }
 useEffect(()=>{
  if(settings)void browser.storage.local.get(ProfileValuesKey).then(value=>{const parsed=Profile.safeParse(value[ProfileValuesKey]);setProfile(parsed.success?parsed.data:emptyProfile)}).catch(()=>setProfileNotice('Saved details unavailable.'));
 },[settings]);
 async function saveProfile(clear=false){
  const parsed=Profile.safeParse(clear?emptyProfile:profile);
  if(!parsed.success){setProfileNotice('Check the email address and phone number.');return}
  try{
   if(clear)await browser.storage.local.remove(ProfileValuesKey);else await browser.storage.local.set({[ProfileValuesKey]:parsed.data});
   setProfile(parsed.data);setProfileNotice(clear?'Saved details cleared.':'Saved locally. Ask me to fill this form using my saved details.');
  }catch{setProfileNotice('Could not update saved details.')}
 }
 function toggleSpeak(){
  voice.arm();
  speakRef.current=!speakRef.current;setSpeaking(speakRef.current);
  if(!speakRef.current)speech.cancel();else speech.start(preference.current);
  void browser.storage.local.set({'assistant.speakResults':speakRef.current}).catch(()=>{});
 }
 async function dictate(){
  if(listening){setDictationNotice('Finishing dictation…');if(dictation.current)dictation.current.stop();else dictationAbort.current?.abort();return}
  speech.cancel();const controller=new AbortController();dictationAbort.current=controller;
  setListening(true);setSpeechPack(null);setMicSetup(false);setDictationNotice('Starting the microphone…');
  try{
   const controls=await startLocalDictation(text=>{if(dictationAbort.current===controller)setDraft(text)},(error,code)=>{
    if(dictationAbort.current!==controller)return;
    dictationAbort.current=undefined;dictation.current=undefined;setListening(false);
    if(code==='not-allowed'){setMicSetup(true);setDictationNotice('Microphone access is needed. Open microphone setup to allow it in a Chrome tab.')}
    else setDictationNotice(error??'Review your message and send it when ready.');
   },{signal:controller.signal,onAudioStart:()=>setDictationNotice('Listening… speak now (up to 3 minutes).')});
   if(dictationAbort.current===controller)dictation.current=controls;
  }catch(error){
   if(dictationAbort.current!==controller)return;
   dictationAbort.current=undefined;setListening(false);
   if(controller.signal.aborted){setDictationNotice('Dictation stopped.');return}
   if(error instanceof DictationUnavailable){setSpeechPack(error.status);setDictationNotice(error.message)}
   else setDictationNotice(error instanceof Error?error.message:'Could not start dictation.');
  }
 }
 async function installPack(){
  if(installing)return;setInstalling(true);setDictationNotice('Downloading the English speech pack. The microphone is off.');
  try{
   const installed=await installEnglishSpeechPack();
   setSpeechPack(installed?'available':'downloadable');
   setDictationNotice(installed?'English speech pack ready. Click Dictate to start the microphone.':'Chrome could not download the English speech pack. Retry or type your message.');
  }catch{setSpeechPack('downloadable');setDictationNotice('Chrome did not let the extension install the speech pack. Retry or type your message.')}
  finally{setInstalling(false)}
 }
 async function openMicSetup(){
  try{
   await browser.tabs.create({windowId:windowId.current,url:browser.runtime.getURL('/microphone.html'),active:true});
   setMicSetup(false);setDictationNotice('Complete microphone setup in the new tab. Close it, then click Dictate here.');
  }catch{setDictationNotice('Could not open microphone setup. Please try again.')}
 }
 function changeVoice(value:string){
  const next=readVoicePreference(value);preference.current=next;setVoicePreference(next);speech.cancel();
  void browser.storage.local.set({'assistant.speakerVoice':next}).catch(()=>{});
 }
 const latestAnswer=[...messages].reverse().find(message=>message.role==='assistant')?.text;
 return <main className="panel conversation-panel">
  <header className="hero"><h1>Browser Assistant</h1><p>Ask questions and work across your browser.</p>
   <CloudAccountPanel usage={usage} onUsage={onUsage} firstAction={<button type="button" disabled={busy||listening||installing||!ready} onClick={()=>{speech.cancel();send({type:'reset'})}}>New chat</button>}/>
  </header>
  <div className="conversation-toolbar">
   <button className="secondary" disabled={busy||listening} aria-expanded={settings} onClick={()=>setSettings(value=>!value)}>Website access</button>
   <button className="secondary" disabled={busy||!ready} onClick={()=>send({type:'current_tab'})}>Use current tab</button>
  </div>
   {settings&&<section className="card settings-body" aria-label="Conversation settings">
   <WebsiteAccess disabled={busy}/>
   <details><summary>Saved contact details</summary>
    <p className="muted">Stored locally. Only entered into a reviewed form; never submitted automatically or shared with the cloud model.</p>
    {(['firstName','lastName','email','phone'] as const).map((key,i)=><label key={key}>{['First name','Last name','Email','Phone'][i]}<input type={key==='email'?'email':key==='phone'?'tel':'text'} value={profile[key]} disabled={busy} onChange={e=>setProfile(old=>({...old,[key]:e.target.value}))}/></label>)}
    <div className="composer-actions"><button type="button" className="secondary" disabled={busy} onClick={()=>void saveProfile()}>Save details</button><button type="button" className="secondary" disabled={busy} onClick={()=>void saveProfile(true)}>Clear details</button></div>
    {profileNotice&&<p role="status">{profileNotice}</p>}
   </details>
   <button className="secondary" disabled={busy||listening||!ready} onClick={()=>void utility('SHOW_OVERLAY').then(()=>setNotice('Page launcher is ready.'),error=>setNotice(error instanceof Error?error.message:'Could not show the launcher.'))}>Show assistant on page</button>
   <label htmlFor="conversation-voice">Response voice</label>
   <select id="conversation-voice" disabled={busy||listening} value={voicePreference} onChange={event=>changeVoice(event.target.value)}>
    <option value="auto">Automatic local voice</option>
    {[...BUNDLED_VOICES,...installedVoices].map(voice=><option key={voice.id} value={voice.id}>{voice.label}</option>)}
    {voicePreference!=='auto'&&![...BUNDLED_VOICES,...installedVoices].some(voice=>voice.id===voicePreference)&&<option value={voicePreference}>Previously selected local voice</option>}
   </select>
   <button type="button" className="secondary" disabled={busy||listening} onClick={()=>{voice.arm();speech.start(preference.current);speech.append('Hello. This is how Browser Assistant will sound.',true)}}>Preview voice</button>
  </section>}
  <section className="card conversation-transcript" aria-label="Conversation" role="log" aria-live="polite">
   {!messages.length&&!stream&&<p className="muted">Ask about a page, give a browser task, or continue a conversation. Enable page context and screenshots in Website access.</p>}
   {messages.map(message=><article key={message.id} className={'conversation-message '+message.role}><strong>{message.role==='user'?'You':'Assistant'}</strong>{message.role==='assistant'?<ConversationResponse text={message.text}/>:<p>{message.text}</p>}</article>)}
   {stream&&<article className="conversation-message assistant"><strong>Assistant · responding</strong><p>{stream}</p></article>}
   <div ref={end}/>
  </section>
  {review&&<section className="card review" aria-label="Browser action review"><h2>{review.title}</h2><p className="target">{review.site}</p><p className="conversation-review-detail">{review.detail}</p><div className="composer-actions"><button className="primary" onClick={()=>send({type:'review',id:review.id,allow:true})}>Approve</button><button className="secondary" onClick={()=>send({type:'review',id:review.id,allow:false})}>Decline</button></div></section>}
  <p role="status" className="muted" aria-label="Conversation status">{notice}</p>
  {reconnectAvailable&&<button type="button" className="secondary" onClick={()=>setConnectionAttempt(value=>value+1)}>Reconnect</button>}
  {latestAnswer&&speaking&&!busy&&!listening&&<button type="button" className="quiet" onClick={()=>{voice.arm();speech.start(preference.current);speech.append(speechResponse(latestAnswer),true)}}>Play response</button>}
  <form className="card composer" onSubmit={event=>{event.preventDefault();submit()}}>
   <label htmlFor="conversation-draft">Message</label>
    {incomingDraft&&<div className="tool-stack" aria-label="Page message draft"><p className="muted">A page message draft is ready to review.</p><button className="secondary" type="button" disabled={busy||listening} onClick={()=>{setDraft(incomingDraft);setIncomingDraft(undefined)}}>Use draft</button><button className="quiet" type="button" onClick={()=>setIncomingDraft(undefined)}>Dismiss draft</button></div>}
   <textarea id="conversation-draft" value={draft} maxLength={4000} onChange={event=>setDraft(event.target.value)} placeholder="Ask a question or give a browser task…" disabled={busy||listening}/>
   <div className="composer-actions">
    <button type="button" className="secondary" aria-label={listening?'Stop listening':'Dictate locally (English)'} disabled={busy||installing||!ready} onClick={()=>void dictate()}>{listening?'Stop listening':'Dictate'}</button>
    <button type="button" className="secondary" aria-pressed={speaking} onClick={toggleSpeak}>Voice {speaking?'on':'off'}</button>
    {busy?<button type="button" className="secondary" onClick={()=>{speech.cancel();send({type:'cancel'})}}>Stop</button>:<button className="primary" disabled={!ready||listening||installing||!draft.trim()} type="submit">Send</button>}
   </div>
   {dictationNotice&&<p className="muted helper" role="status" aria-label="Dictation status">{dictationNotice}</p>}
   {micSetup&&<button type="button" className="secondary" disabled={busy||listening} onClick={()=>void openMicSetup()}>Open microphone setup</button>}
   {speechPack==='downloadable'&&<button type="button" className="secondary" disabled={busy||listening||installing} onClick={()=>void installPack()}>{installing?'Downloading English speech pack…':'Download English speech pack'}</button>}
  </form>
 </main>;
}
