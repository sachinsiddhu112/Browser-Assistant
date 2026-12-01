import {runChromeAgent} from '../../core/agent/chrome-agent';
import {Replan,runAdaptive,type AdaptiveState,type PlanView} from '../../core/adaptive-plan';
import {localOrderedFormat,orderedPrompt,orderedSites,prepareOrderedPlan} from '../../core/ordered-plan';
import {captureMailPreviews,mailboxPage,privateMailbox,type MailSearch} from '../../core/private-mail';
import {chatKey,chatSources,contextAfterNavigation,modelContext,pendingQuestion,taskKey,WorkingChat,type ChatNote} from '../../core/working-chat';
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Session,terminal} from '../../core/session';
import {DictationUnavailable,installEnglishSpeechPack,startLocalDictation,suggestOnDevice,MAX_DICTATION_CHARS,type DictationControls,type DictationStatus} from '../../core/on-device';
import {parseFormIntent} from '../../core/form-intent';
import {parseSiteIntent,siteCommand,type SiteIntent,type TabPlacement} from '../../core/site-intent';
import {assertOriginAllowed,assertTabOriginAllowed} from '../../core/blocked-origins';
import {assertSiteAccess,pageTarget,requireWebTab} from '../../core/page-access';
import {WebsiteAccess} from './website-access';
import {GuidedSnapshot} from '../../core/guided-contract';
import {runGuided} from '../../core/guided-planner';
import {checkGuidedModel,createGuidedModel,createLocalTaskModel,GUIDE_TIMEOUT,type LocalModelAvailability} from '../../core/guided-model';
import {askCloud,askOrderedCloud,cloudPayload,InvalidOrderedReply} from '../../core/cloud-client';
import {BUNDLED_VOICES,createResultSpeech,installedResultVoices,readVoicePreference} from '../../core/result-speech';
import {createBundledVoice} from '../../core/bundled-voice';
import {discoverResearchSources,parseResearch,validateResearchSources} from '../../core/research';
import {ResearchCards,useResearch} from './research-ui';
import {applicationIntent} from '../../core/application-intent';
import {ApplicationCards,SavedDetails,useApplication} from './application-ui';
import './style.css';
const SPEAK_KEY='assistant.speakResults';
const SPEAKER_VOICE_KEY='assistant.speakerVoice';
const TOOL_SECTIONS=[['website','Website access'],['profile','Saved details'],['tools','More tools']] as const;
type ToolSection=(typeof TOOL_SECTIONS)[number][0];
const QUICK_COMMANDS=['Scroll down','Zoom in','Mute this tab','YouTube in new tab'];
function Icon({name}:{name:'brand'|'mic'|'arrow'|'shield'|'settings'|'stop'}){
 const paths={
  brand:<><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M11 9v11m4-6 2 2-2 2"/></>,
  mic:<><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1m-7 8v3"/></>,
  arrow:<path d="M4 12h15m-6-6 6 6-6 6"/>,
  shield:<path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10zm-3-10 2 2 4-4"/>,
  settings:<><path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="2" fill="currentColor"/><circle cx="16" cy="17" r="2" fill="currentColor"/></>,
  stop:<rect x="6" y="6" width="12" height="12" rx="2"/>,
 };
 return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
function App(){
 const research=useResearch();
 const [activeTools,setActiveTools]=useState<ToolSection|null>(null);
 const [speakingEnabled,setSpeakingEnabled]=useState(false),[speechNotice,setSpeechNotice]=useState('');
 const [offlineVoice]=useState(createBundledVoice);
 const [speaker]=useState(()=>createResultSpeech(offlineVoice));
 const [preferredVoice,setPreferredVoice]=useState('auto');
 const [installedVoices,setInstalledVoices]=useState(installedResultVoices);
 const voiceTouched=useRef(false);
 useEffect(()=>{
  const refresh=()=>setInstalledVoices(installedResultVoices());
  refresh();
  const synthesis=globalThis.speechSynthesis;
  synthesis?.addEventListener?.('voiceschanged',refresh);
  return()=>synthesis?.removeEventListener?.('voiceschanged',refresh);
 },[]);
 function changeVoice(value:string){
  speaker.cancel();setSpeechNotice('');
  voiceTouched.current=true;setPreferredVoice(value);
  void browser.storage.local.set({[SPEAKER_VOICE_KEY]:value}).catch(()=>{});
 }
 function previewVoice(){
  offlineVoice.arm();setSpeechNotice('');
  const queued=speaker.speak('Hello. This is how Browser Assistant will sound.',{voicePreference:preferredVoice,onError:()=>setSpeechNotice('Could not play the voice preview.')});
  if(queued!=='queued')setSpeechNotice('Could not play the voice preview.');
 }
 const lastSpoken=useRef(''),ignoredSession=useRef(''),speechArmed=useRef(false),speechPreferenceTouched=useRef(false);
 const [draftValues,setDraftValues]=useState<string[]>([]);
 const [draftSkipped,setDraftSkipped]=useState<number[]>([]);
 const commandSource=useRef<'typed'|'dictated'>('typed');
 const [session,setSession]=useState<Session|null>(null),[command,setCommand]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState(false);
 const application=useApplication(setSession);
 const [preparing,setPreparing]=useState(false),[listening,setListening]=useState(false),[draftNotice,setDraftNotice]=useState('');
 const [speechPack,setSpeechPack]=useState<DictationStatus|null>(null);
 const [installingSpeechPack,setInstallingSpeechPack]=useState(false);
 const [dictationNotice,setDictationNotice]=useState('');
 const [micSetupNeeded,setMicSetupNeeded]=useState(false);
 const [siteReview,setSiteReview]=useState<SiteIntent|null>(null);
 const choiceGate=useRef<((site:SiteIntent|null)=>void)|null>(null);
 const reviewGate=useRef<{resolve:(allowed:boolean)=>void;needsPermission:boolean}|null>(null);
 function reviewPlanSite(site:SiteIntent,needsPermission:boolean,signal:AbortSignal){
  signal.throwIfAborted();
  return new Promise<void>((resolve,reject)=>{
   const abort=()=>finish(false);
   function finish(allowed:boolean){
    signal.removeEventListener('abort',abort);
    reviewGate.current=null;setSiteReview(null);
    if(allowed)resolve();else reject(new Error('The destination was not approved. No later steps ran.'));
   }
   reviewGate.current={resolve:finish,needsPermission};
   setSiteReview(site);
   signal.addEventListener('abort',abort,{once:true});
  });
 }
 function confirmPlanSite(){
  const gate=reviewGate.current,site=siteReview;
  if(!gate||!site||pending)return;
  if(!gate.needsPermission){gate.resolve(true);return}
  setPending(true);
  void browser.permissions.request({origins:[site.origin+'/*']})
   .then(granted=>{if(reviewGate.current===gate)gate.resolve(granted)},
    ()=>{if(reviewGate.current===gate)gate.resolve(false)})
   .finally(()=>setPending(false));
 }
 const [siteChoices,setSiteChoices]=useState<{name:string;options:{label:string;site:SiteIntent}[];source:{id:number;url?:string}}|null>(null);
 async function chooseSiteForPlan(name:string,tabMode:TabPlacement,signal:AbortSignal):Promise<SiteIntent>{
  let temporary:number|undefined;
  const [source]=await browser.tabs.query({active:true,windowId:windowRef.current});
  if(source?.id===undefined)throw new Error('Select the tab you want to start from.');
  await assertTabOriginAllowed(source,tabMode==='current');
  const url='https://www.google.com/search?q='+encodeURIComponent(name+' official website');
  await assertSiteAccess(url);
  const options:{label:string;site:SiteIntent}[]=[];
  try{
   signal.throwIfAborted();
   temporary=(await browser.tabs.create({windowId:source.windowId,active:false,url})).id;
   if(temporary===undefined)throw new Error('Could not start website lookup.');
   let result:unknown;
   for(let attempt=0;attempt<60;attempt++){
    signal.throwIfAborted();
    const tab=await browser.tabs.get(temporary);
    await assertTabOriginAllowed(tab);
    const landed=tab.url?new URL(tab.url):null;
    if(tab.status==='complete'&&landed?.origin==='https://www.google.com'&&landed.pathname==='/search'&&
     landed.searchParams.get('q')===name+' official website'){
     const [capture]=await browser.scripting.executeScript({target:await pageTarget({tabId:temporary}),func:discoverResearchSources});
     result=capture?.result;break;
    }
    if(tab.status==='complete'&&tab.url&&tab.url!=='about:blank'&&tab.url!==url)
     throw new Error('Website lookup redirected. Paste the official address instead.');
    await new Promise(resolve=>setTimeout(resolve,160));
   }
   const seen=new Set<string>();
   for(const item of validateResearchSources(result)){
    const site=parseSiteIntent('Open '+item.url+' in '+(tabMode==='current'?'the same':'a new')+' tab');
    if(!site||seen.has(site.origin))continue;
    try{await assertSiteAccess(site.url)}catch{continue}
    seen.add(site.origin);options.push({label:item.title,site});
    if(options.length===4)break;
   }
  }finally{if(temporary!==undefined)await browser.tabs.remove(temporary).catch(()=>{})}
  signal.throwIfAborted();
  if(!options.length)throw new Error('I couldn’t verify an address for '+name+'. Paste the official URL to open it.');
  return new Promise<SiteIntent>((resolve,reject)=>{
   const abort=()=>finish(null);
   function finish(selected:SiteIntent|null){
    signal.removeEventListener('abort',abort);
    choiceGate.current=null;setSiteChoices(null);
    if(selected)resolve(selected);else reject(new Error('No website was chosen. No later steps ran.'));
   }
   choiceGate.current=finish;
   setSiteChoices({name,options,source:{id:source.id!,url:source.url}});
   signal.addEventListener('abort',abort,{once:true});
  });
 }
 const [agentPreview,setAgentPreview]=useState(false);
 const [agentProgress,setAgentProgress]=useState('');
 const [composerReview,setComposerReview]=useState<{origin:string;label:string;text:string}|null>(null);
 const composerGate=useRef<((allow:boolean)=>void)|null>(null);
 function approveComposer(draft:{origin:string;label:string;text:string},signal:AbortSignal){
  signal.throwIfAborted();
  return new Promise<boolean>(resolve=>{
   const abort=()=>complete(false);
   const complete=(allow:boolean)=>{
    signal.removeEventListener('abort',abort);
    composerGate.current=null;setComposerReview(null);resolve(allow);
   };
   composerGate.current=complete;setComposerReview(draft);
   signal.addEventListener('abort',abort,{once:true});
  });
 }
 const [intentQuestion,setIntentQuestion]=useState('');
 const [mailAnswer,setMailAnswer]=useState<{id:string;text:string}|null>(null);
 const [chat,setChat]=useState<WorkingChat|null>(null);
 const [resetting,setResetting]=useState(false);
 const windowRef=useRef<number|undefined>(undefined),chatTurn=useRef<string|undefined>(undefined);
 const startingChat=useRef(false);
 const workingContextRef=useRef<string|undefined>(undefined);
 async function rawMessage(type:string,extra:object={},track=true){
  const windowId=windowRef.current??(await browser.windows.getCurrent()).id;
  if(windowId===undefined)throw new Error('The Chrome window is unavailable.');
  windowRef.current=windowId;
  const taskTurnId=track?chatTurn.current:undefined;
  const r=await browser.runtime.sendMessage({type,windowId,...(taskTurnId?{taskTurnId}:{}),...extra});
  if(!r?.ok)throw new Error(r?.error??'Browser task did not respond');
  return r;
 }
 async function noteChat(note:ChatNote,resumes?:string){
  const turnId=chatTurn.current;
  if(!turnId)return;
  await rawMessage('CHAT_NOTE',{turnId,note,...(resumes?{resumes}:{})},false);
 }

 const initialAvailability=useRef<Promise<LocalModelAvailability>|null>(null);
 const [guiding,setGuiding]=useState(false);
 const [noticeHidden,setNoticeHidden]=useState(false);
 const guidedAbort=useRef<AbortController|null>(null);
 const modelAbort=useRef<AbortController|null>(null),stopSpeech=useRef<DictationControls|null>(null),dictationAbort=useRef<AbortController|null>(null);
 useEffect(()=>{
  initialAvailability.current=checkGuidedModel();
  return()=>{modelAbort.current?.abort();guidedAbort.current?.abort();dictationAbort.current?.abort();speaker.cancel();offlineVoice.dispose()};
 },[speaker,offlineVoice]);
 useEffect(()=>{
  let mounted=true;
  void browser.storage.local.get([SPEAK_KEY,SPEAKER_VOICE_KEY]).then(values=>{
   if(mounted&&!speechPreferenceTouched.current)setSpeakingEnabled(values[SPEAK_KEY]===true);
   if(mounted&&!voiceTouched.current)setPreferredVoice(readVoicePreference(values[SPEAKER_VOICE_KEY]));
  }).catch(()=>{});
  return()=>{mounted=false};
 },[]);
 const answer=mailAnswer??(research.result?{id:research.result.id,text:research.result.answer}:
  (session?.phase==='success'||session?.phase==='answered')?{id:session.id,text:session.message}:null);
 function playResult(value:{id:string;text:string}){
  const state=speaker.speak(value.text,{voicePreference:preferredVoice,onError:code=>setSpeechNotice(code==='not-allowed'?'Playback needs a click. Use Play result.':'Could not play the offline voice. Retry with Play result.')});
  if(state==='queued'){lastSpoken.current=value.id;setSpeechNotice('')}
  if(state==='unavailable')setSpeechNotice('Could not play this result.');
 }
 useEffect(()=>{
  if(!speakingEnabled||!speechArmed.current||listening||!answer||(lastSpoken.current===answer.id||ignoredSession.current===answer.id))return;
  playResult(answer);
 },[speakingEnabled,listening,answer?.id,answer?.text,speaker]);
 function toggleSpeech(){
  const enabled=!speakingEnabled;
  speechPreferenceTouched.current=true;
  setSpeechNotice('');setSpeakingEnabled(enabled);
  void browser.storage.local.set({[SPEAK_KEY]:enabled}).catch(()=>{});
  if(!enabled){speaker.cancel();return}
  offlineVoice.arm();
  if(answer&&!listening){speechArmed.current=true;ignoredSession.current='';playResult(answer)}
 }
 useEffect(()=>{
  setDraftValues(session?.draft?.map(field=>field.value)??[]);setDraftSkipped([]);
 },[session?.id,session?.draft?.length]);
 async function prepare(){
  if(preparing||listening||!command.trim())return;
  setSiteReview(null);setPreparing(true);setError('');setDraftNotice('');
  const controller=new AbortController();modelAbort.current=controller;
  const timer=setTimeout(()=>controller.abort(),10000);
  try{
   const suggestion=await suggestOnDevice(command,controller.signal);
   controller.signal.throwIfAborted();
   setCommand(suggestion);setDraftNotice('Suggested on this device. Review the draft and click Run task.');
  }catch(e){setError(controller.signal.aborted?'On-device suggestion timed out.':e instanceof Error?e.message:'Could not suggest a command.')}
  finally{clearTimeout(timer);modelAbort.current=null;setPreparing(false)}
 }
 async function dictate(){
  if(listening){
   setDictationNotice('Finishing dictation…');
   if(stopSpeech.current)stopSpeech.current.stop();
   else dictationAbort.current?.abort();
   return;
  }
  speaker.cancel();setSiteReview(null);setListening(true);setError('');setMicSetupNeeded(false);setDraftNotice('');setDictationNotice('Starting the microphone…');setSpeechPack(null);
  const controller=new AbortController();dictationAbort.current=controller;
  try{
   const controls=await startLocalDictation(
   text=>{commandSource.current='dictated';setCommand(text);setDraftNotice('Dictated on this device. Review the draft before running it.')},
   (reason,code)=>{
    if(dictationAbort.current!==controller)return;
    dictationAbort.current=null;stopSpeech.current=null;setListening(false);
    if(code==='not-allowed'){setMicSetupNeeded(true);setDictationNotice('Allow microphone access once, then return here and click Dictate.')}
    else setDictationNotice(reason??'');
   },
   {signal:controller.signal,onAudioStart:()=>setDictationNotice('Listening… speak now. Stop when you’re done (up to 3 minutes).')},
   );
   if(dictationAbort.current===controller)stopSpeech.current=controls;
  }catch(e){
   if(dictationAbort.current===controller)dictationAbort.current=null;
   setListening(false);
   if(controller.signal.aborted){setDictationNotice('');return}
   if(e instanceof DictationUnavailable){setSpeechPack(e.status);setDictationNotice(e.message)}
   else setError(e instanceof Error?e.message:'Could not start dictation.');
  }
 }
 async function openMicSetup(){
  try{await browser.tabs.create({url:browser.runtime.getURL('/microphone.html'),active:true})}
  catch{setDictationNotice('Could not open microphone setup. Please try again.')}
 }
 async function installSpeechPack(){
  if(installingSpeechPack)return;
  setInstallingSpeechPack(true);setError('');setDictationNotice('Downloading the English speech pack. The microphone is off.');
  try{
   const installed=await installEnglishSpeechPack();
   if(installed){setSpeechPack('available');setDictationNotice('English speech pack ready. Click Dictate to start the microphone.')}
   else{setSpeechPack('downloadable');setDictationNotice('Chrome couldn’t download the English speech pack. Try again or type your command.')}
  }catch{
   setSpeechPack('downloadable');setDictationNotice('Chrome didn’t let the extension install the speech pack. You can retry or type your command.');
  }finally{setInstallingSpeechPack(false)}
 }
 async function send(type:string,extra:object={}){
  setPending(true);setError('');
  try{const r=await rawMessage(type,extra);setSession(r.session??null)}catch(e){setError(e instanceof Error?e.message:'Request failed')}finally{setPending(false)}
 }
 async function run(){
  const goal=command.trim();
  if(startingChat.current||resetting||!goal||guidedAbort.current||research.busy||research.review||application.busy||application.review||pending||preparing||listening||session&&!terminal(session))return;
  const controller=new AbortController(),signal=controller.signal;
  guidedAbort.current=controller;
  setGuiding(true);setAgentProgress('');setError('');setIntentQuestion('');setSession(null);setMailAnswer(null);setDraftNotice('');
  if(speakingEnabled)offlineVoice.arm();
  speaker.cancel();speechArmed.current=true;lastSpoken.current=answer?.id??'';ignoredSession.current=session?.id??'';setSpeechNotice('');
  const deadline=setTimeout(()=>controller.abort('timeout'),180000);
  const source=commandSource.current;
  const wait=async(id:string,review='wait')=>{
   while(true){
    signal.throwIfAborted();
    const response=await rawMessage('GET_STATE');
    const current=Session.parse(response.session);
    if(current.id!==id)throw new Error('Another browser task replaced this plan.');
    if(terminal(current)||current.phase==='waiting-confirmation'&&review==='handoff')return current;
    await new Promise(resolve=>setTimeout(resolve,120));
   }
  };
  async function active(){
   const [tab]=await browser.tabs.query({windowId:windowRef.current,active:true});
   if(tab?.id===undefined)throw new Error('No active Chrome tab.');
   await assertTabOriginAllowed(tab);
   return {id:tab.id,url:tab.url,incognito:tab.incognito};
  }
  function verified(result:Session){
   if(result.phase==='success'||result.phase==='answered')return true;
   if(result.phase==='needs-input'||result.phase==='waiting-confirmation')return false;
   throw new Error(result.message);
  }
  async function skill(commandValue:string,expected:{id:number;url?:string},handoff=false){
   const started=Session.parse((await rawMessage('START',{command:commandValue,...(expected.url?{expectedTab:{id:expected.id,url:expected.url}}:{})})).session);
   return wait(started.id,handoff?'handoff':'wait');
  }
  async function mailPreview(count:number,tab:{id:number;url?:string}){
   const expected=requireWebTab(tab,true);
   if(!privateMailbox(expected.url))throw new Error('The active destination is not the Gmail inbox. No message was read.');
   const bound=await pageTarget({tabId:expected.id});
   const [capture]=await browser.scripting.executeScript({target:bound,func:captureMailPreviews,args:[count,expected.url]});
   signal.throwIfAborted();
   const latest=await active();
   if(latest.id!==expected.id||latest.url!==expected.url||capture?.documentId!==bound.documentIds[0]||!Array.isArray(capture.result))
    throw new Error('The inbox changed. No preview was returned.');
   if(!capture.result.length)throw new Error('No visible email rows found. Open the inbox and try again.');
   const lines=capture.result.map((row,index)=>(index+1)+'. '+[row.sender,row.subject,row.snippet].filter(Boolean).join(' · '));
   setMailAnswer({id:crypto.randomUUID(),text:'Visible email previews ('+lines.length+' of '+count+' requested). No messages were opened.\n\n'+lines.join('\n')});
  }
  type MailTab={id:number;url?:string};
  const mailPageChanged='The Gmail tab changed. No results were used.';
  async function inspectMail(search:MailSearch,tab:MailTab,advance=false,fingerprint?:string){
   const expected=requireWebTab(tab,true);
   if(!privateMailbox(expected.url))throw new Error('Open your Gmail inbox before searching it.');
   const bound=await pageTarget({tabId:expected.id});
   const [capture]=await browser.scripting.executeScript({target:bound,func:mailboxPage,args:[expected.url,{query:search.query,application:search.application},advance,fingerprint??null]});
   signal.throwIfAborted();
   const latest=await active();
   if(latest.id!==expected.id||capture?.documentId!==bound.documentIds[0]||!latest.url||!privateMailbox(latest.url)||
     (!advance&&latest.url!==expected.url))throw new Error(mailPageChanged);
   return {tab:latest,bound,snapshot:capture?.result};
  }
  let resumePage:ChatNote['page'];
  async function pageTask(taskGoal:string,tab:{id:number;url?:string;incognito?:boolean}){
   const expectedTab=requireWebTab(tab,true);
   if(privateMailbox(expectedTab.url))throw new Error('Ask for visible email previews instead. Inbox content is not sent to a planner.');
   await pageTarget({tabId:expectedTab.id});
   signal.throwIfAborted();
   let reader:Awaited<ReturnType<typeof createGuidedModel>>|undefined;
   if(await checkGuidedModel()==='available'){
    try{reader=await createGuidedModel(signal)}catch{signal.throwIfAborted()}
   }
   if(!reader&&tab.incognito)throw new Error('Chrome’s on-device model is required in incognito.');
   let activeSession:string|undefined;
   let phaseGoal=taskGoal;
   try{
    await runGuided({
     begin:async()=>{
      const r=await rawMessage(reader?'START_GUIDED':'START_CLOUD',{mode:reader?'local':'cloud',goal:phaseGoal,expectedTab,...(resumePage?{resumePage}:{})});
      activeSession=Session.parse(r.session).id;resumePage=undefined;
      return {sessionId:activeSession,snapshot:GuidedSnapshot.parse(r.snapshot)};
     },
     step:async(sessionId,decision)=>{
      let r=await rawMessage('STEP_GUIDED',{sessionId,decision});
      if(decision.type==='follow_link'||decision.type==='expand'){
       while(true){
        signal.throwIfAborted();
        const state=Session.parse((await rawMessage('GET_STATE')).session);
        if(state.id!==sessionId)throw new Error('The page task changed.');
        if(state.phase==='thinking')break;
        if(terminal(state))throw new Error(state.message);
        await new Promise(resolve=>setTimeout(resolve,140));
       }
       r=await rawMessage('RESUME_GUIDED',{sessionId});
       if(decision.type==='follow_link')phaseGoal=decision.after;
      }
      return r.snapshot===undefined?undefined:GuidedSnapshot.parse(r.snapshot);
     },
     fail:async sessionId=>{await rawMessage('FAIL_GUIDED',{sessionId})},
    },async input=>{
     const target=await active();
     const state=Session.parse((await rawMessage('GET_STATE')).session);
     if(state.id!==activeSession||target.id!==state.tabId||target.url!==state.guided?.url||!target.url||privateMailbox(target.url))throw new Error('This page cannot be processed by the general planner.');
     return reader?reader.propose(phaseGoal,{...input,workingChat:workingContextRef.current}):
      askCloud(cloudPayload(phaseGoal,input.snapshot,input.previous,workingContextRef.current),input.signal);
    },signal);
    if(!activeSession)throw new Error('No page task was started.');
    const latest=Session.parse((await rawMessage('GET_STATE')).session);
    // Form reviews stay with the existing draft UI; never execute later steps past a draft.
    if(latest.draft)return null;
    const final=await wait(activeSession);
    return verified(final)?final:null;
   }finally{reader?.close()}
  }
  try{
   const window=await browser.windows.getCurrent();
   windowRef.current=window.id;
   let focus=await active();
   let past:WorkingChat|null=null;
   if(!window.incognito){
    const started=await rawMessage('CHAT_BEGIN',{input:goal},false);
    chatTurn.current=started.turn?.id;past=WorkingChat.parse(started.past);
    setChat(WorkingChat.parse(started.chat));
   }else chatTurn.current=undefined;
   workingContextRef.current=past?.turns.length?modelContext(past):undefined;
   if(agentPreview){
    if(window.id===undefined)throw new Error('Chrome window unavailable.');
    const result=await runChromeAgent({windowId:window.id,goal,signal,incognito:window.incognito,
     previous:workingContextRef.current,progress:setAgentProgress,
     selectSite:(name,placement)=>chooseSiteForPlan(name,placement,signal),
     reviewSite:(site,permission)=>reviewPlanSite(site,permission,signal),
     reviewDraft:draft=>approveComposer(draft,signal),
     skill:async(command,tab)=>{const done=await skill(command,tab);return {ok:verified(done),tabId:done.tabId}},
    });
    if(result.kind==='question')setIntentQuestion(result.message);
    else setMailAnswer({id:crypto.randomUUID(),text:result.message});
    await noteChat({kind:result.kind,result:result.message.slice(0,650)});
    return;
   }

   const previous=past?pendingQuestion(past):undefined;
   const availability=await checkGuidedModel();
   signal.throwIfAborted();
   const readyPreviousMail=previous?.mail&&previous.page&&focus.id===previous.page.tabId&&focus.url===previous.page.url&&!!focus.url&&privateMailbox(focus.url);
   let didResume=false,resumeRecorded=false;
   const requestedSites=orderedSites(goal);
   const readonlyMailContext=readyPreviousMail&&previous?JSON.stringify({recent:[],pending:{request:previous.request,question:'Check the next inbox page?'}}):undefined;
   const view=():PlanView=>{
    if(!focus.url||focus.url==='about:blank'||focus.url.startsWith('chrome://newtab'))return 'blank';
    if(privateMailbox(focus.url))return 'gmail';
    return focus.url.startsWith('https://')?'web':'restricted';
   };
   function checkPlan(raw:unknown,state:AdaptiveState){
    try{
     const reply=raw as {steps?:{action?:string}[]};
     const mailFlow=Array.isArray(reply?.steps)&&reply.steps.some(x=>x?.action==='mail_find'||x?.action==='mail_find_application');
     const prepared=prepareOrderedPlan(raw,goal,source,previous,{replanning:state.completed.length>0,mailFlow,canFinish:state.remaining.length===0&&state.completed.some(x=>x.outcome==='verified')&&state.completed.at(-1)?.outcome==='verified'});
     if(prepared.resume&&previous?.mail&&(!readyPreviousMail||!prepared.question&&!prepared.steps.some(x=>x.kind==='mail-next')))
      throw new Error('The previous inbox page is no longer available. Start the mail search again.');
     if(prepared.resume&&previous&&!didResume){
      didResume=true;resumePage=previous.mail?undefined:previous.page;
     }
     return prepared;
    }catch(error){
     throw new Replan('invalid_plan',error instanceof Error?error.message:'The model returned an invalid plan.');
    }
   }
   async function plan(state:AdaptiveState){
    let validation:Replan|undefined;
    if(availability==='available'){
     let local:Awaited<ReturnType<typeof createLocalTaskModel>>|undefined;
     try{
      local=await createLocalTaskModel(orderedPrompt,signal);
      const raw=await local.prompt(JSON.stringify({goal,source,state,sites:requestedSites.map(site=>site.origin),
       ...(workingContextRef.current?{workingChat:JSON.parse(workingContextRef.current)}:{})}),{signal,responseConstraint:localOrderedFormat});
      if(raw.length>9000)throw new Replan('invalid_plan','The local plan was too large.');
      let json:unknown;
      try{json=JSON.parse(raw)}catch{throw new Replan('invalid_plan','The local planner did not return a valid plan.')}
      return checkPlan(json,state);
     }catch(e){signal.throwIfAborted();if(e instanceof Replan)validation=e}finally{local?.destroy()}
    }
    if(validation)throw validation;
    if(window.incognito||parseFormIntent(goal)||/\b(?:password|passcode|otp|secret|api\s*key|access token|fill|enter|type)\b/i.test(goal))
     throw new Error('This command needs Chrome’s on-device model. It was not sent to the cloud.');
    try{return checkPlan(await askOrderedCloud(goal,source,requestedSites,signal,
     state.view==='gmail'?readonlyMailContext:workingContextRef.current,fetch,state),state)}
    catch(error){if(error instanceof InvalidOrderedReply)throw new Replan('invalid_plan',error.message);throw error}
   }
   async function foundMail(search:MailSearch,page:number,captured:Awaited<ReturnType<typeof inspectMail>>){
    const result=captured.snapshot;
    if(!result)throw new Error('I couldn’t verify a Gmail message list. Open the inbox list and try again.');
    if(result.total){
     const lines=result.matches.map(row=>[row.subject,row.sender,row.snippet].filter(Boolean).join(' · '));
     setMailAnswer({id:crypto.randomUUID(),text:`Found ${result.total} matching email preview${result.total===1?'':'s'} on inbox page ${page}`+
      (result.total>lines.length?` (showing ${lines.length})`:'')+'. No messages were opened.\n\n'+lines.join('\n')});
     await noteChat({kind:'result',result:'Matching email previews found locally.'},didResume?previous?.id:undefined);
     return 'verified' as const;
    }
    if(result.next&&page<8){
     const question=`No match on inbox page ${page} (${result.scanned} email previews checked). Check the next page?`;
     setIntentQuestion(question);
     await noteChat({kind:'question',result:question,mail:{query:search.query,application:search.application,page,fingerprint:result.page},
      page:{tabId:captured.tab.id,url:captured.tab.url!,documentId:captured.bound.documentIds[0]}},didResume?previous?.id:undefined);
     return 'needs-input' as const;
    }
    setMailAnswer({id:crypto.randomUUID(),text:`No match on inbox page ${page} (${result.scanned} preview${result.scanned===1?'':'s'} checked). `+
     (result.next?'I reached the page limit for this search.':'No next page was verified.')});
    await noteChat({kind:'result',result:'No matching email previews on the checked page.'},didResume?previous?.id:undefined);
    return 'verified' as const;
   }
   await runAdaptive({pendingMail:!!readyPreviousMail,view:async()=>view(),plan,signal,
    ask:async(question,resume)=>{
     setIntentQuestion(question);
     if(resume&&readyPreviousMail&&previous?.mail&&previous.page)
      await noteChat({kind:'question',result:question,mail:previous.mail,page:previous.page},previous.id);
     else await noteChat({kind:'question',result:question});
    },
    perform:async(step,continuation)=>{
    const observed=await active();
    if(observed.id!==focus.id||observed.url!==focus.url){
     focus=observed;
     if(step.kind==='mail-next')throw new Error('The previous inbox page changed. Start a new mail search.');
     throw new Replan('tab_changed','The active tab changed. I could not safely continue.');
    }
    if(didResume&&previous&&!previous.mail&&!resumeRecorded){
     if(past)workingContextRef.current=modelContext(past,goal);
     await noteChat({kind:'status',result:'Continuing the previous request.'},previous.id);
     resumeRecorded=true;
    }
    if(step.kind==='native'){
     if(step.newFirst){
      const blank=await skill('Open a blank new tab',focus);
      if(!verified(blank))return 'needs-input';
      focus=await active();
      if(focus.id!==blank.tabId)throw new Error('The new tab changed before the next step.');
     }
     const result=await skill(step.command,focus,step.handoff);
     if(!verified(result))return 'needs-input';
     const next=await active();
     if(next.id!==result.tabId||!step.changesTab&&next.id!==focus.id)throw new Error('The browser did not stay on the verified tab.');
     if(result.verified?.length)workingContextRef.current=contextAfterNavigation(workingContextRef.current,result.verified);
     focus=next;
    }else if(step.kind==='open'){
     const saved=step.sourceIndex===undefined?undefined:past?chatSources(past)[step.sourceIndex]:undefined;
     if(step.sourceIndex!==undefined&&!saved)throw new Error('That verified comparison source is no longer available.');
     const restored=saved?parseSiteIntent('Open '+saved.url):null;
     if(saved&&!restored)throw new Error('The comparison destination cannot be opened.');
     const site=step.site??(restored?{...restored,tab:step.tab}:await chooseSiteForPlan(step.name!,step.tab,signal));
     signal.throwIfAborted();
     await assertSiteAccess(site.url);
     if(step.reuse&&focus.url&&new URL(focus.url).origin===site.origin)return 'verified';
     const readsNext=continuation?.kind==='page'||continuation?.kind==='mail'||continuation?.kind==='mail-find'||
      continuation?.kind==='native'&&/^(?:Inspect page|Scroll |Page |Fill )/.test(continuation.command)||
      continuation?.kind==='workflow'&&continuation.workflow==='profile';
     const origin=site.origin+'/*';
     const needsPermission=readsNext&&!await browser.permissions.contains({origins:[origin]});
     if(step.review||needsPermission)await reviewPlanSite({...site,goal:
      continuation?.kind==='page'?continuation.goal:continuation?.kind==='mail'?'Read '+continuation.count+' visible inbox previews':
      continuation?.kind==='mail-find'?'Find matching email previews locally':continuation?.kind==='native'?continuation.command:undefined},needsPermission,signal);
     const before=await active();
     if(before.id!==focus.id||before.url!==focus.url)throw new Error('The starting tab changed before navigation.');
     const result=await skill(siteCommand(site),focus);
     if(!verified(result))return 'needs-input';
     const next=await active();
     focus=next;
     if(next.id!==result.tabId||continuation&&(!next.url||new URL(next.url).origin!==site.origin))
      throw new Replan('destination_changed','The destination was not verified for the next step.',true);
    }else if(step.kind==='mail'){
     await mailPreview(step.count,focus);
    }else if(step.kind==='mail-find'){
     if(!focus.url||!privateMailbox(focus.url))throw new Replan('destination_changed','Open Gmail before looking for a matching email.');
     return foundMail(step,1,await inspectMail(step,focus));
    }else if(step.kind==='mail-next'){
     if(!previous?.mail||!previous.page||!readyPreviousMail)throw new Error('The previous inbox page is no longer available.');
     const search=previous.mail;
     const before=await inspectMail(search,focus);
     if(before.bound.documentIds[0]!==previous.page.documentId||before.snapshot?.page!==search.fingerprint)
      throw new Error('The inbox page changed. Start a new search before continuing.');
     const moved=await inspectMail(search,focus,true,search.fingerprint);
     if(!moved.snapshot)throw new Error('Gmail no longer shows a verified next-page control.');
     for(let i=0;i<40;i++){
      await new Promise(resolve=>setTimeout(resolve,160));
      signal.throwIfAborted();
      const current=await browser.tabs.get(focus.id);
      if(!current.active||current.windowId!==window.id||!current.url||!privateMailbox(current.url))
       throw new Error('The Gmail tab changed during pagination.');
      await assertTabOriginAllowed(current);
      if(current.status==='loading')continue;
      try{
       const captured=await inspectMail(search,{id:focus.id,url:current.url});
       if(captured.snapshot&&captured.snapshot.page!==search.fingerprint&&captured.snapshot.scanned>0){
        focus=captured.tab;return foundMail(search,search.page+1,captured);
       }
      }catch(error){
       // The already-approved click can replace the document mid-probe.
       // Retry only the read, never the click or any permission/security error.
       if(!(error instanceof Error)||![
        mailPageChanged,'The page changed during the safety check.','The frame was removed.',
       ].includes(error.message))throw error;
      }
     }
     throw new Error('The next inbox page could not be verified. No further page was opened.');
    }else if(step.kind==='page'){
     const original=didResume&&previous?previous.request:goal;
     const literal=[original,goal].some(text=>text.toLowerCase().includes(step.goal.toLowerCase()));
     const result=await pageTask(literal?step.goal:'User request: '+original+'\nPerform only this part of the request: '+step.goal,focus);
     if(!result)return 'needs-input';
     focus=await active();
     if(focus.id!==result.tabId)throw new Error('The tab changed after the page operation.');
    }else{
     if(step.workflow==='profile')await send('DRAFT_PROFILE',{...(focus.url?{expectedTab:{id:focus.id,url:focus.url}}:{})});
     else if(step.workflow==='job'){
      const intent=applicationIntent(step.value??'')??applicationIntent(goal);
      if(!intent)throw new Error('Specify the job title and company.');
      await application.start(intent);
     }else{
      const intent=parseResearch(step.workflow+' '+step.value);
      if(!intent)throw new Error('Specify the research topic or sources.');
      await research.start(intent,workingContextRef.current);
     }
     return 'needs-input';
    }
    return 'verified';
   }});
  }catch(e){
   if(signal.reason==='timeout'){await rawMessage('STOP').catch(()=>{});setError('The browser task timed out. No later steps ran.');}
   else if(!signal.aborted)setError(e instanceof Error?e.message:'The browser task stopped.');
  }finally{
   clearTimeout(deadline);
   if(guidedAbort.current===controller){guidedAbort.current=null;setGuiding(false)}
  }
 }
 async function approveLink(){
  if(!session?.guided||session.review?.type!=='link')return;
  const url=new URL(session.review.target.url);
  try{await assertSiteAccess(url.href)}catch(e){setError(e instanceof Error?e.message:'Could not verify website access.');return}
  if(session.review.tab==='new'||url.origin!==new URL(session.guided.url).origin){
   setPending(true);setError('');
   try{
    if(!await browser.permissions.request({origins:[url.origin+'/*']})){
     setError('Chrome did not grant access to '+url.origin+'. No page was opened.');return;
    }
   }catch{setError('Could not get access to the reviewed destination. No page was opened.');return}
   finally{setPending(false)}
  }
  await send('APPROVE_GUIDED',{sessionId:session.id});
 }
 function stop(){
  if(siteReview||siteChoices){guidedAbort.current?.abort();return}
  speaker.cancel();guidedAbort.current?.abort('stopped');
  if(research.busy)research.stop();
  if(application.busy)application.stop();
  void send('STOP');
 }
 async function resetChat(){
  if(resetting||startingChat.current)return;
  setResetting(true);
  guidedAbort.current?.abort('new chat');research.stop();application.stop();speaker.cancel();
  modelAbort.current?.abort();dictationAbort.current?.abort();chatTurn.current=undefined;workingContextRef.current=undefined;
  try{
   const r=await rawMessage('CHAT_RESET',{},false);
   setChat(WorkingChat.parse(r.chat));setSession(null);research.clear();application.clear();
   setCommand('');setMailAnswer(null);setIntentQuestion('');setSiteReview(null);setSiteChoices(null);setError('');setDraftNotice('');
  }catch(e){setError(e instanceof Error?e.message:'Could not clear the current chat.')}
  finally{setResetting(false)}
 }
 useEffect(()=>{
  let mounted=true;
  const listener=(changes:Record<string,{newValue?:unknown}>,area:string)=>{
   const windowId=windowRef.current;
   if(area!=='session'||windowId===undefined)return;
   if(changes[taskKey(windowId)]){
    const p=Session.safeParse(changes[taskKey(windowId)].newValue);setSession(p.success?p.data:null);
   }
   if(changes[chatKey(windowId)]){
    const p=WorkingChat.safeParse(changes[chatKey(windowId)].newValue);setChat(p.success?p.data:null);
   }
  };
  browser.storage.onChanged.addListener(listener);
  void rawMessage('CHAT_GET',{},false).then(r=>{if(mounted)setChat(WorkingChat.parse(r.chat))}).catch(()=>{});
  void send('GET_STATE');
  return()=>{mounted=false;browser.storage.onChanged.removeListener(listener)};
 },[]);
 useEffect(()=>{
   if(!research.result)return;
  void noteChat({kind:research.result.question?'question':'result',result:research.result.answer.slice(0,600),sources:research.result.sources}).catch(()=>{});
 },[research.result?.id]);
 const running=!!session&&!terminal(session);
 const busy=resetting||pending||running||guiding||preparing||listening||research.busy||!!research.review||application.busy||!!application.review;
 const changeCommand=(value:string)=>{commandSource.current='typed';setMailAnswer(null);setIntentQuestion('');setCommand(value);research.clear();application.clear();setSiteReview(null);setSiteChoices(null);setDraftNotice('');setError('')};
 const savedQuestion=chat?.turns.at(-1)?.note;
 const question=intentQuestion||(!session&&savedQuestion?.kind==='question'?savedQuestion.result:'');
 const phase=(siteReview||siteChoices)?'waiting-confirmation':guiding&&!running?'thinking':question?'needs-input':mailAnswer?'answered':session?.phase??'idle';
 const result=(siteReview||siteChoices)?'Review the destination below.':guiding&&!running?(agentProgress||'Planning or verifying browser steps…'):question||(mailAnswer?.text??session?.message??'Your result will appear here.');
 return <main className="panel">
  <header className="hero">
   <div className="brand-row"><span className="mark"><Icon name="brand"/></span><span className="eyebrow">CHROME EXTENSION</span></div>
   <h1>Browser Assistant</h1>
   <p>Read pages and navigate with your approval.</p>
   <button className="quiet" type="button" disabled={resetting||pending} onClick={()=>void resetChat()}>New chat</button>
  </header>

  <aside className="card privacy-note" aria-label="Privacy note" hidden={noticeHidden}>
   <Icon name="shield"/>
   <p>Some tasks may send your command and visible page excerpts to our online service, along with relevant recent context. Use public pages and non-confidential commands.</p>
   <button className="quiet" type="button" onClick={()=>setNoticeHidden(true)} aria-label="Hide privacy note">Hide</button>
  </aside>

  <form className="composer card" noValidate onSubmit={e=>{e.preventDefault();if(!siteReview&&!siteChoices)void run()}}>
   <label htmlFor="command">Command</label>
   <textarea id="command" maxLength={MAX_DICTATION_CHARS} placeholder="Try Scroll down or Research a topic" value={command} disabled={preparing||listening||guiding||running||research.busy||application.busy} onChange={e=>changeCommand(e.target.value)}/>
   <div className="examples" aria-label="Example commands">
    {QUICK_COMMANDS.map(label=><button className="chip" key={label} type="button" disabled={busy} onClick={()=>changeCommand(label==='YouTube in new tab'?'Open YouTube in a new tab':label)}>{label}</button>)}
   </div>
   <label><input type="checkbox" checked={agentPreview} disabled={busy} onChange={e=>setAgentPreview(e.target.checked)}/> Dynamic agent preview</label>
   <div className="composer-actions">
    {!siteReview&&!siteChoices&&<button className="primary" type="submit" disabled={busy||!command.trim()}>Run task <Icon name="arrow"/></button>}
    <button className="secondary mic" type="button" disabled={installingSpeechPack||pending||running||guiding||preparing||research.busy||application.busy||!!application.review} onClick={()=>void dictate()} title={listening?'Stop listening':'Dictate locally (English)'} aria-label={listening?'Stop listening':'Dictate locally (English)'}><Icon name="mic"/>{listening?'Stop listening':'Dictate'}</button>
   </div>
   {dictationNotice&&<p className="muted helper" role="status" aria-label="Dictation status">{dictationNotice}</p>}
   {micSetupNeeded&&<button className="secondary" type="button" disabled={busy} onClick={()=>void openMicSetup()}>Enable microphone</button>}
   {speechPack==='downloadable'&&<button className="secondary" type="button" disabled={installingSpeechPack||busy}
    onClick={()=>void installSpeechPack()}>{installingSpeechPack?'Downloading English speech pack…':'Download English speech pack'}</button>}
   {draftNotice&&<p className="muted helper">{draftNotice}</p>}
  </form>

  {composerReview&&<section className="card review" aria-label="Review browser draft">
   <h2>Enter this draft without sending?</h2>
   <p>{composerReview.label} on {composerReview.origin}</p><p>{composerReview.text}</p>
   <button type="button" className="primary" onClick={()=>composerGate.current?.(true)}>Enter draft</button>
   <button type="button" className="quiet" onClick={()=>composerGate.current?.(false)}>Cancel draft</button>
  </section>}
  {siteReview&&<section className="card review" aria-label="Website access review">
   <h2>{siteReview.tab==='current'?'Open this site in the current tab?':'Open this site in a new tab?'}</h2><p className="target">{siteReview.url}</p>
   {siteReview.goal&&<p>After it loads: {siteReview.goal}</p>}
   {reviewGate.current?.needsPermission&&<p className="muted">{privateMailbox(siteReview.url)?'Only visible inbox previews are read. They stay on this device.':'Chrome needs access to this site for the next planned step.'}</p>}
   <button className="primary full" type="button" disabled={pending} onClick={confirmPlanSite}>Open and continue <Icon name="arrow"/></button>
   <button className="quiet full" type="button" onClick={()=>reviewGate.current?.resolve(false)}>Cancel</button>
  </section>}
  {siteChoices&&<section className="card review" aria-label="Website choices">
   <h2>Which website is {siteChoices.name}?</h2>
   <p>Check the address before opening it. Search results may include unofficial sites.</p>
   <ul className="choice-list">{siteChoices.options.map(({label,site})=><li key={site.origin}>
    <button className="secondary full application-destination" type="button" disabled={pending} onClick={()=>choiceGate.current?.(site)}>{label}<small>{site.url}</small></button>
   </li>)}</ul>
   <button className="quiet" type="button" onClick={()=>choiceGate.current?.(null)}>Cancel</button>
  </section>}
  <section className="card result" aria-labelledby="result-title">
   <div className="result-head"><h2 id="result-title">Task result</h2>
    <button className="quiet speech-toggle" type="button" aria-label="Speak results" aria-pressed={speakingEnabled} onClick={toggleSpeech}>Speak results: {speakingEnabled?'On':'Off'}</button>
    {(running||guiding)&&<button className="quiet stop" type="button" onClick={stop}><Icon name="stop"/>Stop task</button>}
   </div>
   <div className="voice-settings">
    <label htmlFor="speaker-voice">Voice</label>
    <select id="speaker-voice" value={preferredVoice} onChange={e=>changeVoice(e.target.value)}>
     <option value="auto">Automatic</option>
     {[...BUNDLED_VOICES,...installedVoices].map(voice=><option key={voice.id} value={voice.id}>{voice.label}</option>)}
     {preferredVoice.startsWith('local:')&&!installedVoices.some(voice=>voice.id===preferredVoice)&&<option value={preferredVoice}>Saved voice unavailable (automatic fallback)</option>}
    </select>
    <button type="button" className="quiet" disabled={listening} onClick={previewVoice}>Preview</button>
   </div>
   <div className="result-status" role="status"><span className="phase" data-phase={phase}>{phase}</span><p className="result-message" key={phase}>{result}</p></div>
   {!!session?.verifiedSteps&&<p className="muted helper">{session.verifiedSteps} verified browser {session.verifiedSteps===1?'step':'steps'}{phase==='error'?'. The next step did not finish.':'.'}</p>}
   {error&&<p className="error" role="alert">{error}</p>}
   {speechNotice&&<p className="muted helper" role="status">{speechNotice}</p>}
   {speakingEnabled&&answer&&<button className="quiet replay-result" type="button" disabled={listening} onClick={()=>{offlineVoice.arm();playResult(answer)}}>Play result</button>}
  </section>
  <ResearchCards research={research}/>
  <ApplicationCards flow={application}/>

  {session?.phase==='waiting-confirmation'&&session.videoApproval&&<section className="card review" aria-label="YouTube choices">
   <h2>Choose a YouTube result</h2>
   <ul className="choice-list">{session.videoApproval.choices.map(choice=><li key={choice.id}><button className="secondary full" type="button" disabled={pending} onClick={()=>void send('PLAY_VIDEO',{sessionId:session.id,videoId:choice.id})}>{choice.title}</button></li>)}</ul>
  </section>}
  {session?.draft&&<section className="card review" aria-label="Form draft">
   <h2>Review form draft</h2>{session.guided&&<p className="target">{new URL(session.guided.url).origin}</p>}
   <div className="draft-fields">{session.draft.map((field,i)=><div className="draft-row" key={i}><label>{field.label}
    <input disabled={draftSkipped.includes(i)} type="text" value={draftValues[i]??field.value} maxLength={160} onChange={e=>{const value=e.currentTarget.value;setDraftValues(values=>values.map((v,j)=>j===i?value:v))}}/>
   </label>
   <label className="skip-field"><input type="checkbox" checked={draftSkipped.includes(i)} onChange={()=>setDraftSkipped(prev=>prev.includes(i)?prev.filter(j=>j!==i):[...prev,i])}/> Skip {field.label}</label>
   </div>)}</div>
   <p className="muted">The site can react to entered text immediately. Review every value. Upload files and submit on the website yourself.</p>
   <button className="primary full" type="button" disabled={pending||guiding||draftValues.length!==session.draft.length||draftSkipped.length===session.draft.length||draftValues.some((x,i)=>!draftSkipped.includes(i)&&!x.trim())} onClick={()=>void send('APPROVE_GUIDED',{sessionId:session.id,values:draftValues.map((x,i)=>draftSkipped.includes(i)?null:x)})}>Fill these fields</button>
  </section>}
  {session?.review?.type==='expand'&&<section className="card review" aria-label="Disclosure review">
   <h2>Expand this section?</h2><p>{session.review.target.label}</p>
   <button className="primary full" type="button" disabled={pending} onClick={()=>void send('APPROVE_GUIDED',{sessionId:session.id})}>Expand and continue</button>
  </section>}
  {session?.review?.type==='link'&&<section className="card review" aria-label="Link review">
   <h2>{session.review.tab==='new'?'Review link for a new tab':'Review link'}</h2><p>{session.review.target.label}</p><p className="target">{session.review.target.url}</p>
   <button className="primary full" type="button" disabled={pending} onClick={()=>void approveLink()}>{session.review.play?'Play this video':'Open this link'} <Icon name="arrow"/></button>
  </section>}

  <div className="tool-controls">
   <div className="tool-buttons" role="group" aria-label="Assistant settings">
    {TOOL_SECTIONS.map(([id,label])=><button key={id} id={`tool-button-${id}`} className="secondary tool-button" type="button"
     aria-controls={`tool-panel-${id}`} aria-expanded={activeTools===id} onClick={()=>setActiveTools(current=>current===id?null:id)}>{label}</button>)}
   </div>
   <section id="tool-panel-website" className="card tool-section" aria-labelledby="tool-button-website" hidden={activeTools!=='website'}>
    <WebsiteAccess disabled={busy||!!siteReview}/>
   </section>
   <section id="tool-panel-profile" className="card tool-section" aria-labelledby="tool-button-profile" hidden={activeTools!=='profile'}>
    <SavedDetails active={activeTools==='profile'} disabled={busy} onFill={()=>{application.clear();research.clear();void send('DRAFT_PROFILE')}}/>
   </section>
   <section id="tool-panel-tools" className="card tool-section" aria-labelledby="tool-button-tools" hidden={activeTools!=='tools'}>
    <div className="settings-body tool-stack">
     <button className="secondary" type="button" disabled={pending} onClick={()=>void send('SHOW_OVERLAY')}>Show assistant on page</button>
     <button className="secondary" type="button" disabled={busy||!command.trim()} onClick={()=>void prepare()}>{preparing?'Preparing…':'Suggest a supported command'}</button>
    </div>
   </section>
  </div>
  <footer><Icon name="shield"/><span>You review links and form changes before they happen.</span></footer>
 </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
