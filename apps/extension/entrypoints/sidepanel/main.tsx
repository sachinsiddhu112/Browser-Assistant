import {getCurrentTabDetails,requestsCurrentTabDetails} from '../../core/agent/current-tab-details';
import {createChromeBrowserAdapter} from '../../core/agent/browser-adapter';
import {interpretShortCommand} from '../../core/agent/short-command';
import {companionDraftKey} from '../../core/companion-draft';
import {accountUsage} from '../../core/cloud-account';
import {CloudAccountPanel, type CloudUsage} from './cloud-account-panel';
import {tabHeadingComparison} from '../../core/agent/tab-comparison';
import {SessionResources} from '../../core/context/resource-registry';
import {privateInferenceIntent,privateInferenceSurface} from '../../core/agent/data-policy';
import {outcomeReport,type TaskOutcomeReport} from '../../core/agent/outcomes';
import {diagnosticBuildReport} from '../../core/agent/diagnostic-build';
import type {Diagnostic} from '../../core/agent/diagnostics';
import type {AgentRunResult} from '../../core/agent/runtime';
import {resolveStructuredTurnIntent,resolveRunTaskContext} from '../../core/context/context-manager';
import {createIndexedJournal} from '../../core/context/indexeddb';
import {sessionRelationshipReader} from '../../core/context/session-relationships';
import {HISTORY_KEY} from '../../core/context/contracts';
import {contextualOrdinal,referenceKey} from '../../core/agent/item-catalog';
import {runChromeAgent} from '../../core/agent/chrome-agent';
import {readOnlyContinuationObjective,type ExplicitReadOnlySelection} from '../../core/context/read-only-continuation';
import {approvesNextMailPage,privateMailbox,type VisibleApplicationReview} from '../../core/private-mail';
import {chatKey,chatSources,modelContext,pendingQuestion,taskKey,WorkingChat,type ChatNote} from '../../core/working-chat';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Session,terminal} from '../../core/session';
import {DictationUnavailable,installEnglishSpeechPack,startLocalDictation,suggestOnDevice,MAX_DICTATION_CHARS,type DictationControls,type DictationStatus} from '../../core/on-device';
import {parseSiteIntent,type SiteIntent,type TabPlacement} from '../../core/site-intent';
import {assertTabOriginAllowed} from '../../core/blocked-origins';
import {assertSiteAccess,pageTarget} from '../../core/page-access';
import {SavedWebsites} from './saved-websites';
import {ExecutionHistory} from './execution-history';
import {WebsiteAccess} from './website-access';
import {BUNDLED_VOICES,createResultSpeech,installedResultVoices,readVoicePreference} from '../../core/result-speech';
import {createBundledVoice} from '../../core/bundled-voice';
import {discoverResearchSources,validateResearchSources} from '../../core/research';
import {SiteLookupDispatch} from '../../core/site-lookup-dispatch';
import {ResearchCards,useResearch} from './research-ui';
import {ApplicationCards,SavedDetails,useApplication} from './application-ui';
import './style.css';
declare const __ASSISTANT_BUILD_COMMIT__:string|null;
const SPEAK_KEY='assistant.speakResults';
const SPEAKER_VOICE_KEY='assistant.speakerVoice';
const TOOL_SECTIONS=[['website','Website access'],['profile','Saved details'],['tools','More tools']] as const;
type ToolSection=(typeof TOOL_SECTIONS)[number][0];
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
function Workspace({usage,onUsage}:{usage:CloudUsage;onUsage:(value:CloudUsage|null)=>void}){
 const research=useResearch();
 const [configurationOpen,setConfigurationOpen]=useState(false);
 const [diagnosticsVisible,setDiagnosticsVisible]=useState(false);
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
 const [session,setSession]=useState<Session|null>(null),[command,setCommand]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState(false);
 const application=useApplication(setSession);
 const [preparing,setPreparing]=useState(false),[listening,setListening]=useState(false),[draftNotice,setDraftNotice]=useState('');
 const [speechPack,setSpeechPack]=useState<DictationStatus|null>(null);
 const [installingSpeechPack,setInstallingSpeechPack]=useState(false);
 const [dictationNotice,setDictationNotice]=useState('');
 const [micSetupNeeded,setMicSetupNeeded]=useState(false);
 const [siteReview,setSiteReview]=useState<SiteIntent|null>(null);
 const choiceGate=useRef<((site:SiteIntent|null)=>void)|null>(null);
 const [rememberDestination,setRememberDestination]=useState(false);
 const reviewGate=useRef<{resolve:(allowed:boolean|'search',remember?:boolean)=>void;needsPermission:boolean;rememberEligible:boolean;canDiscover:boolean}|null>(null);
 function reviewPlanSite(site:SiteIntent,needsPermission:boolean,signal:AbortSignal,rememberEligible=false,canDiscover=false){
  signal.throwIfAborted();
  return new Promise<boolean|'search'>((resolve,reject)=>{
   const abort=()=>finish(false);
   function finish(allowed:boolean|'search',remember=false){
    signal.removeEventListener('abort',abort);
    reviewGate.current=null;setSiteReview(null);
    if(allowed)resolve(allowed==='search'?'search':rememberEligible&&remember);else reject(new Error('The destination was not approved. No later steps ran.'));
   }
   reviewGate.current={resolve:finish,needsPermission,rememberEligible,canDiscover};
   setRememberDestination(false);
   setSiteReview(site);
   signal.addEventListener('abort',abort,{once:true});
  });
 }
 function confirmPlanSite(){
  const gate=reviewGate.current,site=siteReview;
  if(!gate||!site||pending)return;
  if(!gate.needsPermission){gate.resolve(true,rememberDestination);return}
  setPending(true);
  void browser.permissions.request({origins:[site.origin+'/*']})
   .then(granted=>{if(reviewGate.current===gate)gate.resolve(granted,rememberDestination)},
    ()=>{if(reviewGate.current===gate)gate.resolve(false)})
   .finally(()=>setPending(false));
 }
 const [siteChoices,setSiteChoices]=useState<{name:string;options:{label:string;site:SiteIntent}[];source:{id:number;url?:string}}|null>(null);
 async function chooseSiteForPlan(name:string,tabMode:TabPlacement,signal:AbortSignal,onLookupDispatched:()=>void,conversationId?:string,turnId?:string):Promise<SiteIntent>{
  const [source]=await browser.tabs.query({active:true,windowId:windowRef.current});
  if(source?.id===undefined)throw new Error('Select the tab you want to start from.');
  await assertTabOriginAllowed(source,tabMode==='current');
  const dispatch=new SiteLookupDispatch({id:source.id,windowId:source.windowId,url:source.url},name+' official website',
   conversationId&&turnId?{conversationId,turnId}:undefined);
  const options:{label:string;site:SiteIntent}[]=[];
  try{
   const lookup=await dispatch.open(signal,tabMode==='current',onLookupDispatched);
   const target=await dispatch.target(lookup);
   const [capture]=await browser.scripting.executeScript({target,func:discoverResearchSources});
   await dispatch.target(lookup);
   if(capture?.documentId!==lookup.documentId)throw Error('The address lookup document changed.');
   const result=capture.result;
   const seen=new Set<string>();
   for(const item of validateResearchSources(result)){
    const site=parseSiteIntent('Open '+item.url+' in '+(tabMode==='current'?'the same':'a new')+' tab');
    if(!site||seen.has(site.origin))continue;
    try{await assertSiteAccess(site.url)}catch{continue}
    seen.add(site.origin);options.push({label:item.title,site});
    if(options.length===4)break;
   }
  }finally{await dispatch.close()}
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
 type ItemChoice={id:string;title:string;url:string;position:number;groupId:string};
 const [itemChoices,setItemChoices]=useState<ItemChoice[]|null>(null);
 const itemGate=useRef<((id?:string)=>void)|null>(null);
 function pickItem(items:ItemChoice[],signal:AbortSignal){
  signal.throwIfAborted();
  return new Promise<string|undefined>(resolve=>{
   const abort=()=>finish();
   function finish(id?:string){
    signal.removeEventListener('abort',abort);itemGate.current=null;setItemChoices(null);resolve(id);
   }
   itemGate.current=finish;setItemChoices(items);signal.addEventListener('abort',abort,{once:true});
  });
 }
 const [referenceChoices,setReferenceChoices]=useState<{id:string;label:string;current:boolean;available:boolean;token:string;kind?:'page'}[]|null>(null);
 const [referenceAnswer,setReferenceAnswer]=useState('');
 const referenceGate=useRef<{token:string;finish:(id?:string)=>void}|null>(null);
 function pickReference(choices:NonNullable<typeof referenceChoices>,signal:AbortSignal){
  signal.throwIfAborted();
  return new Promise<string|undefined>(resolve=>{
   referenceGate.current?.finish();
   const token=choices[0]?.token??crypto.randomUUID();
   let settled=false;
   const abort=()=>finish();
   const expiry=setTimeout(abort,300_000);
   function finish(id?:string){
    if(settled)return;
    settled=true;clearTimeout(expiry);signal.removeEventListener('abort',abort);
    if(referenceGate.current?.token===token){referenceGate.current=null;setReferenceChoices(null)}
    resolve(!signal.aborted&&choices.some(choice=>choice.id===id&&choice.available)?id:undefined);
   }
   referenceGate.current={token,finish};setReferenceAnswer('');setReferenceChoices(choices);
   signal.addEventListener('abort',abort,{once:true});
   if(signal.aborted)finish();
  });
 }
 const [agentProgress,setAgentProgress]=useState('');
 const [taskOutcome,setTaskOutcome]=useState<TaskOutcomeReport|null>(null);
 type Result=Extract<AgentRunResult,{kind:'result'}>;
 const responseRecheck=useRef<Result['recheckOutcome']>(undefined);
 const submissionRecheck=useRef<Result['reconcileOutcome']>(undefined);
 const objectiveCorrection=useRef<Result['correctOutcome']>(undefined);
 const clearOutcomeActions=()=>{responseRecheck.current=undefined;submissionRecheck.current=undefined;objectiveCorrection.current=undefined};
 const [executionLog,setExecutionLog]=useState<Diagnostic[]>([]);
 const [runElapsedMs,setRunElapsedMs]=useState<number>();
 const [diagnosticCopy,setDiagnosticCopy]=useState('');
 const [composerReview,setComposerReview]=useState<{origin:string;label:string;text:string;operation:'draft'|'send'|'select'|'expand'|'play'|'close_tab'|'open_unread_mail'|'open_mail'|'cloud_summary'|'cloud_objectives'|'site_search'|'short_command'}|null>(null);
 const [composerText,setComposerText]=useState('');
 const composerGate=useRef<((allow:boolean|string)=>void)|null>(null);
 function approveComposer(draft:{origin:string;label:string;text:string;operation:'draft'|'send'|'select'|'expand'|'play'|'close_tab'|'open_unread_mail'|'open_mail'|'cloud_summary'|'cloud_objectives'|'site_search'|'short_command'},signal:AbortSignal){
  signal.throwIfAborted();
  return new Promise<boolean|string>(resolve=>{
   const abort=()=>complete(false);
   const complete=(allow:boolean|string)=>{
    signal.removeEventListener('abort',abort);
    composerGate.current=null;setComposerReview(null);resolve(allow);
   };
   composerGate.current=complete;setComposerText(draft.text);setComposerReview(draft);
   signal.addEventListener('abort',abort,{once:true});
  });
 }
 const [intentQuestion,setIntentQuestion]=useState('');
 const shortClarification=useRef<{goal:string;tabId:number;url?:string}|null>(null);
 const [clarifying,setClarifying]=useState(false);
 const [mailAnswer,setMailAnswer]=useState<{id:string;text:string;visibleReview?:VisibleApplicationReview}|null>(null);
 const mailReviewGate=useRef<VisibleApplicationReview|undefined>(undefined);
 const [chat,setChat]=useState<WorkingChat|null>(null);
 const [continueReadOnly,setContinueReadOnly]=useState<ExplicitReadOnlySelection>();
 const [resetting,setResetting]=useState(false);
 const windowRef=useRef<number|undefined>(undefined),chatTurn=useRef<string|undefined>(undefined);
 const startingChat=useRef(false);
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

 const [guiding,setGuiding]=useState(false);
 const [noticeHidden,setNoticeHidden]=useState(false);
 const guidedAbort=useRef<AbortController|null>(null);
 const modelAbort=useRef<AbortController|null>(null),stopSpeech=useRef<DictationControls|null>(null),dictationAbort=useRef<AbortController|null>(null);
 useEffect(()=>{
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
   text=>{setCommand(text);setDraftNotice('Dictated on this device. Review the draft before running it.')},
   (reason,code)=>{
    if(dictationAbort.current!==controller)return;
    dictationAbort.current=null;stopSpeech.current=null;setListening(false);
    if(code==='not-allowed'){setMicSetupNeeded(true);setDictationNotice('Microphone access is needed. Open microphone setup to allow it in a Chrome tab.')}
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
  try{
   await browser.tabs.create({windowId:windowRef.current,url:browser.runtime.getURL('/microphone.html'),active:true});
   setDictationNotice('Complete microphone setup in the new tab. Close it, then click Dictate here.');
   setMicSetupNeeded(false);
  }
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
 async function run(visibleReview?:VisibleApplicationReview){
  let goal=visibleReview?'Review ambiguous Gmail application confirmations':command.trim();
  if(startingChat.current||resetting||!goal||guidedAbort.current||research.busy||research.review||application.busy||application.review||pending||preparing||listening||session&&!terminal(session))return;
  if(visibleReview&&(continueReadOnly||mailReviewGate.current!==visibleReview))return;
  mailReviewGate.current=undefined;
  if(!continueReadOnly&&/^(?:please\s+)?(?:try|retry) the failed step(?: again)?[.!?]*$/i.test(goal)){
   const retryable=taskOutcome?.objectives.filter(row=>row.retryEligible&&row.status!=='verified')??[];
   if(taskOutcome?.status==='uncertain'){
    setIntentQuestion('');
    setMailAnswer({id:crypto.randomUUID(),text:'The original action may already have run. Check its outcome; nothing was repeated.'});
    return;
   }
   if(objectiveCorrection.current&&retryable.length===1){await checkOutcome('correction',retryable[0].id);return}
   setIntentQuestion(retryable.length>1?'Which failed objective should I retry? Select its retry button.':
    'There’s no verified-safe failed step to retry. Nothing was repeated.');
   return;
  }
  if(continueReadOnly&&!readOnlyContinuationObjective(goal,continueReadOnly.requirement)){
   setError('Enter a new command for the selected read-only step, or cancel to start an unrelated task.');
   return;
  }
  if(continueReadOnly)setContinueReadOnly(undefined);
  const controller=new AbortController(),signal=controller.signal;
  guidedAbort.current=controller;
  const runStarted=performance.now();
  setGuiding(true);setAgentProgress('');setExecutionLog([]);setRunElapsedMs(undefined);setTaskOutcome(null);clearOutcomeActions();setDiagnosticCopy('');setError('');setIntentQuestion('');setSession(null);setMailAnswer(null);setDraftNotice('');
  if(speakingEnabled)offlineVoice.arm();
  speaker.cancel();speechArmed.current=true;lastSpoken.current=answer?.id??'';ignoredSession.current=session?.id??'';setSpeechNotice('');
  let activeRemaining=180_000,activeSince=performance.now();
  let deadline=setTimeout(()=>controller.abort('timeout'),activeRemaining);
  async function withApproval<T>(work:()=>Promise<T>){
   clearTimeout(deadline);
   activeRemaining-=performance.now()-activeSince;
   const approvalDeadline=setTimeout(()=>controller.abort('timeout'),600_000);
   try{return await work()}
   finally{
    clearTimeout(approvalDeadline);
    activeSince=performance.now();
    if(!signal.aborted)deadline=setTimeout(()=>controller.abort('timeout'),Math.max(0,activeRemaining));
   }
  }
  try{
   const window=await browser.windows.getCurrent();
   windowRef.current=window.id;
   if(window.id===undefined)throw new Error('Chrome window unavailable.');
   let past:WorkingChat|null=null;
   if(!window.incognito){
    const started=await rawMessage('CHAT_BEGIN',{input:goal},false);
    chatTurn.current=started.turn?.id;past=WorkingChat.parse(started.past);
    setChat(WorkingChat.parse(started.chat));
   }else chatTurn.current=undefined;
   const reportCurrentTab=async()=>{
    const text=await getCurrentTabDetails(window.id!,createChromeBrowserAdapter());
    signal.throwIfAborted();
    setMailAnswer({id:crypto.randomUUID(),text});
    await noteChat({kind:'result',result:'Current tab details were checked locally.'});
   };
   if(!visibleReview&&!continueReadOnly&&requestsCurrentTabDetails(goal)){await reportCurrentTab();return}
   if(!visibleReview&&!continueReadOnly&&!window.incognito&&!privateInferenceIntent(goal,false,!!past&&approvesNextMailPage(goal))){
    const [anchor]=await browser.tabs.query({active:true,windowId:window.id});
    const followUp=shortClarification.current;
    shortClarification.current=null;setClarifying(false);
    if(followUp&&(anchor?.id!==followUp.tabId||anchor.url!==followUp.url||anchor.pendingUrl)){
     setIntentQuestion('Your active page changed. Restate the command on the intended tab.');
     return;
    }
    if(followUp)goal=followUp.goal+'\nUser clarification: '+goal;
    const proposal=await interpretShortCommand(goal,anchor?.url,signal).catch(()=>undefined);
    signal.throwIfAborted();
    const backgroundRequested=/\b(?:in (?:the )?background|without switching (?:my |the )?tabs?)\b/i.test(goal);
    if(proposal?.kind==='get_current_tab_details'){await reportCurrentTab();return}
    if(proposal?.kind==='background_research'&&anchor?.id!==undefined&&
       backgroundRequested&&goal.includes(proposal.query)&&!/@|https?:|[\r\n]/.test(proposal.query)){
     const approved=await withApproval(()=>approveComposer({origin:'https://www.google.com',
      label:'Search in a background tab, then review sources to summarize',text:proposal.query,operation:'short_command'},signal));
     if(approved!==true){
      if(!signal.aborted)setMailAnswer({id:crypto.randomUUID(),text:'Canceled. No browser action was taken.'});
      return;
     }
     signal.throwIfAborted();
     const original=await browser.tabs.get(anchor.id);
     if(!original.active||original.windowId!==window.id||original.url!==anchor.url||original.pendingUrl){
      setIntentQuestion('Your active page changed. Run the command again from the intended tab.');
      return;
     }
     const cancel=()=>research.stop();
     signal.addEventListener('abort',cancel,{once:true});
     try{
      await research.start({goal,query:proposal.query,direct:[]},undefined,{windowId:window.id,placement:'background'});
     }finally{signal.removeEventListener('abort',cancel)}
     return;
    }
    if(proposal?.kind==='answer'||proposal?.kind==='clarify'){
     const kind=proposal.kind==='answer'?'result':'question';
     if(kind==='result')setMailAnswer({id:crypto.randomUUID(),text:proposal.text});
     else {
      setIntentQuestion(proposal.text);
      if(anchor?.id!==undefined){
       shortClarification.current={goal,tabId:anchor.id,url:anchor.url};
       setClarifying(true);setCommand('');
      }
     }
     await noteChat({kind,result:proposal.text});
     return;
    }
    if(backgroundRequested&&(proposal?.kind==='delegate'||proposal?.kind==='search'&&proposal.placement!=='background')){
     setIntentQuestion('I couldn’t confirm a background route for this request. No tab was opened or switched.');
     return;
    }
    if(proposal?.kind==='search'||proposal?.kind==='delegate'){
     const operand=proposal.kind==='search'?proposal.query:proposal.prompt;
     if(!goal.includes(operand)||anchor?.id===undefined||anchor.pendingUrl){
      setIntentQuestion('Please confirm the full search query or the prompt you want to send.');
      return;
     }
     const origin=proposal.kind==='delegate'?'https://chatgpt.com':proposal.site==='youtube'?'https://www.youtube.com':'https://www.google.com';
     const placement=proposal.kind==='search'?proposal.placement:'new';
     const label=proposal.kind==='delegate'?'Open ChatGPT and prepare this prompt':
      'Search '+(proposal.site==='youtube'?'YouTube':'Google')+' in '+(placement==='current'?'this tab':placement==='new'?'a new tab':'a background tab');
     const document=proposal.kind==='search'&&placement==='current'&&anchor.url?.startsWith('https:')?await pageTarget({tabId:anchor.id}):undefined;
     if(await withApproval(()=>approveComposer({origin,label,text:operand,operation:'short_command'},signal))!==true){
      if(!signal.aborted)setMailAnswer({id:crypto.randomUUID(),text:'Canceled. No browser action was taken.'});
      return;
     }
     signal.throwIfAborted();
     const active=await browser.tabs.get(anchor.id);
     if(!active.active||active.windowId!==window.id||active.url!==anchor.url||active.pendingUrl){
      setIntentQuestion('Your active page changed. Run the command again from the intended tab.');
      return;
     }
     await assertTabOriginAllowed(active);
     await assertSiteAccess(origin);
     if(document)await pageTarget(document);
     signal.throwIfAborted();
     if(proposal.kind==='search'){
      const address=new URL(proposal.site==='youtube'?'/results':'/search',origin);
      const key=proposal.site==='youtube'?'search_query':'q';
      address.searchParams.set(key,proposal.query);
      const tab=placement==='current'?await browser.tabs.update(anchor.id,{url:address.href}):
       await browser.tabs.create({windowId:window.id,active:placement==='new',url:address.href});
      let verified=false;
      if(tab?.id!==undefined)for(let attempt=0;attempt<20;attempt++){
       signal.throwIfAborted();
       const reached=await browser.tabs.get(tab.id).catch(()=>undefined);
       const url=reached?.url?new URL(reached.url):undefined;
       if(reached?.status==='complete'&&url?.origin===origin&&url.pathname===address.pathname&&url.searchParams.get(key)===proposal.query){
        verified=true;break;
       }
       await new Promise(resolve=>setTimeout(resolve,200));
      }
      const site=proposal.site==='youtube'?'YouTube':'Google';
      const where=placement==='background'?' in a background tab':placement==='new'?' in a new tab':' in this tab';
      const text=verified?'Opened '+site+' search results'+where+'.':'The search was requested, but I couldn’t verify that the results loaded.';
      setMailAnswer({id:crypto.randomUUID(),text});
      await noteChat({kind:'result',result:text});
      return;
     }
     goal='Open ChatGPT and ask it to '+proposal.prompt;
    }
   }
   if(/\b(?:in (?:the )?background|without switching (?:my |the )?tabs?)\b/i.test(goal)){
    setIntentQuestion('I couldn’t prepare this task to run in background tabs. Which public topic should I search and summarize in the background?');
    return;
   }
   const interpreted=past?resolveStructuredTurnIntent(past,goal):undefined;
   const referenceIntent=interpreted?.relationship;
   const ordinalScope=interpreted?.reference.scope==='task_output'||referenceIntent==='new_task'?undefined:contextualOrdinal(goal)?.scope;
   let liveReference:{tabId:number;documentId:string}|undefined;
   const pageRegistry=past&&referenceIntent==='reference_previous_page'?
    await new SessionResources(browser.storage.session).open(window.id,past.id):undefined;
   const historicalPages=new Map<string,{title?:string;restoreUrl?:string}>();
   for(const turn of past?.turns??[]){
    const id=turn.note?.resourceId;
    const page=id&&pageRegistry?.restorationRecord(id);
    if(page)historicalPages.set(page.id,{title:page.title,restoreUrl:page.restoreUrl});
   }
   if(referenceIntent==='reference_previous_page'||referenceIntent==='reference_previous_item'){
    const [tab]=await browser.tabs.query({active:true,windowId:window.id});
    if(tab?.id!==undefined&&tab.url?.startsWith('https:')&&!tab.pendingUrl&&!privateMailbox(tab.url)&&!privateInferenceSurface(tab.url)){
     try{
      const target=await pageTarget({tabId:tab.id});
      const current=await browser.tabs.get(tab.id);
      if(current.active&&current.windowId===window.id&&current.url===tab.url)
       liveReference={tabId:tab.id,documentId:target.documentIds[0]};
     }catch{/* Missing permission or active document is never evidence. */}
    }
   }
   const history=async()=>{
    const settings=await browser.storage.local.get(HISTORY_KEY);
    return settings[HISTORY_KEY]===true?createIndexedJournal(indexedDB):past&&window.id!==undefined?sessionRelationshipReader(browser.storage.session,window.id,past.id):undefined;
   };
   let scope=past?await resolveRunTaskContext(past,goal,{...liveReference,historicalPages},history):undefined;
   signal.throwIfAborted();
   if(ordinalScope==='user_presented'){
    setIntentQuestion('I don’t have a verified list you shared earlier. Open the list or share the exact result again.');
    return;
   }
   if(past&&scope?.resolved.status==='ambiguous'&&ordinalScope!=='current'&&
     scope.resolved.intent==='reference_previous_item'){
    const token=crypto.randomUUID();
    const choices=(await Promise.all(scope.resolved.candidates.map(async(candidate,index)=>{
     const turn=past?.turns.find(turn=>turn.id===candidate.reference);
     const list=turn?.note?.collection;
     if(!turn||!list)return undefined;
     let available=false,site='';
     const current=list.tabId===liveReference?.tabId&&list.documentId===liveReference.documentId;
     try{
      const tab=await browser.tabs.get(list.tabId);
      if(tab.windowId===window.id&&tab.url?.startsWith('https:')&&!privateMailbox(tab.url)){
       const target=await pageTarget({tabId:list.tabId});
       await assertTabOriginAllowed(tab,true);
       await assertSiteAccess(tab.url);
       available=target.documentIds[0]===list.documentId&&await referenceKey(tab.url)===list.sourceKey;
       if(available)site=new URL(tab.url).hostname;
      }
     }catch{/* Closed or inaccessible source is not selectable. */}
     const kind=list.kind==='search_results'?'Search results':list.kind==='video_results'?'Video results':'Page items';
     const time=new Date(list.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
     const description=privateInferenceIntent(turn.input)?'':turn.input.replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+/gi,'')
      .replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,100);
     return {id:turn.id,label:[kind+' '+(index+1),list.items.length+' items',time,site,description].filter(Boolean).join(' · '),current,available,token};
    }))).filter((choice):choice is NonNullable<typeof choice>=>!!choice);
    signal.throwIfAborted();
    if(!choices.some(choice=>choice.available)){
     setIntentQuestion('Which earlier result list do you mean? Name the search or open the result list again.');
     return;
    }
    await noteChat({kind:'result',result:'The earlier-reference choice was interrupted. Run the original request again to get fresh choices.'});
    const selection=await withApproval(()=>pickReference(choices,signal));
    await noteChat({kind:'result',result:selection?'A reference was chosen. Any interrupted work requires a fresh request.':'The earlier-reference choice ended. No action ran.'});
    signal.throwIfAborted();
    if(!selection){setIntentQuestion('No earlier list was chosen. No action ran.');return;}
    const stored=await browser.storage.session.get(chatKey(window.id));
    const latest=WorkingChat.safeParse(stored[chatKey(window.id)]);
    if(!latest.success||latest.data.id!==past.id||latest.data.turns.at(-1)?.id!==chatTurn.current){
     setIntentQuestion('The conversation changed while choosing a list. No action ran.');return;
    }
    const chosen=past.turns.find(t=>t.id===selection)?.note?.collection;
    if(!chosen){setIntentQuestion('That earlier list is no longer available. No action ran.');return;}
    try{
     const tab=await browser.tabs.get(chosen.tabId),doc=await pageTarget({tabId:chosen.tabId});
     if(tab.windowId!==window.id||!tab.url?.startsWith('https:')||tab.pendingUrl||privateMailbox(tab.url)||privateInferenceSurface(tab.url)||doc.documentIds[0]!==chosen.documentId||await referenceKey(tab.url)!==chosen.sourceKey)throw Error('Stale collection');
     await assertTabOriginAllowed(tab,true);
     await assertSiteAccess(tab.url);
     const fresh=await browser.tabs.get(chosen.tabId);
     if(fresh.windowId!==window.id||fresh.url!==tab.url||fresh.pendingUrl)throw Error('Stale collection');
     await pageTarget({tabId:chosen.tabId,documentIds:[chosen.documentId]});
    }catch{setIntentQuestion('The selected source page changed or closed. No action ran.');return;}
    scope=await resolveRunTaskContext(past,goal,{...liveReference,selectedByUser:selection},history);
    signal.throwIfAborted();
    if(scope.resolved.status!=='selected'||scope.resolved.turn.id!==selection||!scope.collections.length){
     setIntentQuestion('That earlier list is no longer verified. No action ran.');return;
    }
   }
   if(past&&scope?.resolved.status==='ambiguous'&&scope.resolved.intent==='reference_previous_page'){
    const registry=pageRegistry??await new SessionResources(browser.storage.session).open(window.id,past.id);
    const token=crypto.randomUUID();
    const unique=new Set<string>();
    const choices=(await Promise.all(scope.resolved.candidates.map(async(candidate,index)=>{
     const turn=past.turns.find(t=>t.id===candidate.reference),id=turn?.note?.resourceId;
     const resource=id?registry.get(id):undefined;
     if(!turn||!id||!resource||unique.has(id)||resource.windowId!==window.id||
        resource.classification==='private'||resource.classification==='sensitive')return;
     unique.add(id);
     let available=false,current=false,title=resource.title??'';
     try{
      const tab=await browser.tabs.get(resource.tabId);
      if(tab.windowId!==window.id||!tab.url?.startsWith('https:')||tab.pendingUrl||tab.status==='loading'||
       privateInferenceSurface(tab.url)||privateMailbox(tab.url))throw Error('Unavailable document');
      await assertTabOriginAllowed(tab,true);await assertSiteAccess(tab.url);
      const doc=await pageTarget({tabId:resource.tabId,documentIds:[resource.documentId]});
      const after=await browser.tabs.get(resource.tabId);
      if(after.url!==tab.url||after.windowId!==window.id||after.pendingUrl)throw Error('Changed document');
      available=!!registry.selectForRestoration(id,{browserSessionId:registry.browserSessionId,windowId:window.id,
       tabId:resource.tabId,documentId:doc.documentIds[0],origin:new URL(tab.url).origin,sourceKey:await referenceKey(tab.url),
       observedAt:Date.now(),permission:true,blocked:false,active:after.active});
      current=after.active;
      if(available)title=(after.title??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,95);
     }catch{/* Check separately for an eligible public restoration address. */}
     const replay=registry.restorationRecord(id);
     if(!available&&replay?.restoreUrl&&(replay.status==='closed'||replay.status==='navigated')){
      try{
       await assertSiteAccess(replay.restoreUrl);
       available=replay.sourceKey===await referenceKey(replay.restoreUrl)&&
        await browser.permissions.contains({origins:[replay.origin+'/*']});
      }catch{/* Permission and policy must still allow the route. */}
     }
     return {id:turn.id,label:'Page '+(index+1)+' · '+(title?title+' · ':'')+resource.origin+' · Tab '+resource.tabId,kind:'page' as const,token,current,available};
    }))).flatMap(choice=>choice?[choice]:[]);
    signal.throwIfAborted();
    if(!choices.some(choice=>choice.available)){
     setIntentQuestion('Which earlier page do you mean? Name it or open its tab first. No tab was switched.');return;
    }
    await noteChat({kind:'result',result:'The earlier-reference choice was interrupted. Run the original request again to get fresh choices.'});
    const selection=await withApproval(()=>pickReference(choices,signal));
    await noteChat({kind:'result',result:selection?'A reference was chosen. Any interrupted work requires a fresh request.':'The earlier-reference choice ended. No action ran.'});
    signal.throwIfAborted();
    if(!selection){setIntentQuestion('No earlier page was chosen. No tab was switched.');return;}
    const stored=WorkingChat.safeParse((await browser.storage.session.get(chatKey(window.id)))[chatKey(window.id)]);
    if(!stored.success||stored.data.id!==past.id||stored.data.turns.at(-1)?.id!==chatTurn.current){
     setIntentQuestion('The conversation changed while choosing a page. No tab was switched.');return;
    }
    scope=await resolveRunTaskContext(past,goal,{...liveReference,historicalPages,selectedByUser:selection},history);
    if(scope.resolved.status!=='selected'||scope.resolved.turn.id!==selection||!scope.resolved.turn.note?.resourceId){
     setIntentQuestion('That earlier page is no longer verified. No tab was switched.');return;
    }
   }
   const targetResource=scope?.resolved.status==='selected'&&scope.resolved.intent==='reference_previous_page'?
    scope.resolved.turn.note?.resourceId:undefined;
   const collections=ordinalScope==='current'||referenceIntent==='new_task'?[]:scope?.collections??[];
   if(ordinalScope==='presented'&&!collections.length){
    setIntentQuestion('I can’t verify which earlier list you mean. Name the search or open the result list again.');
    return;
   }
   const result=await runChromeAgent({windowId:window.id,goal,signal,incognito:window.incognito,continueReadOnly,visibleMailReview:visibleReview,
    chatId:past?.id,turnId:chatTurn.current,targetResource,previousTurnId:past?.turns.at(-1)?.id,previous:scope?.local,progress:setAgentProgress,
    diagnostic:event=>setExecutionLog(items=>[...items.slice(-79),{...event,referenceScope:interpreted?.reference.scope,taskRelationship:referenceIntent,clientContractVersion:1}]),
    selectSite:(name,placement,onLookupDispatched)=>withApproval(()=>chooseSiteForPlan(name,placement,signal,onLookupDispatched,past?.id,chatTurn.current)),
    selectItem:items=>withApproval(()=>pickItem(items,signal)),
    reviewSite:(site,permission,remember,discover)=>withApproval(()=>reviewPlanSite(site,permission,signal,remember,discover)),
    reviewDraft:draft=>withApproval(()=>approveComposer(draft,signal)),
     reviewCloudSummary:(preview,checkSignal)=>withApproval(async()=>await approveComposer({...preview,label:'Exact excerpt to be sent to the cloud AI provider',operation:'cloud_summary'},checkSignal)===true),
     reviewCloudObjectives:(preview,checkSignal)=>withApproval(async()=>await approveComposer({...preview,label:'Exact request to be sent for intent interpretation',operation:'cloud_objectives'},checkSignal)===true),
    pendingMail:scope?.question??(past&&approvesNextMailPage(goal)?pendingQuestion(past):undefined),
    previousSources:scope?.sources.length?scope.sources:past&&/\b(?:first|second|third) (?:verified )?source\b/i.test(goal)?chatSources(past):[],
    presented:collections,continuity:scope?.continuity,
    startResearch:async plan=>{
     const cancel=()=>research.stop();
     signal.addEventListener('abort',cancel,{once:true});
     try{signal.throwIfAborted();await research.start(plan)}finally{signal.removeEventListener('abort',cancel)}
    },
    startApplication:async intent=>{
     const cancel=()=>application.stop();
     signal.addEventListener('abort',cancel,{once:true});
     try{signal.throwIfAborted();await application.start(intent)}finally{signal.removeEventListener('abort',cancel)}
    },
    startYouTube:async(text,tab)=>{
     signal.throwIfAborted();
     const response=await rawMessage('START',{command:'Play '+text+' on YouTube',...(tab.url?{expectedTab:{id:tab.id,url:tab.url}}:{})});
     setSession(Session.parse(response.session));
    },
   });
   if(result.kind==='handoff')return;
   if(result.kind==='question'){setIntentQuestion(result.message);setTaskOutcome(result.outcome??null)}
   else {mailReviewGate.current=result.visibleReview;setMailAnswer({id:crypto.randomUUID(),text:result.message,visibleReview:result.visibleReview});setTaskOutcome(result.outcome??null);responseRecheck.current=result.recheckOutcome;submissionRecheck.current=result.reconcileOutcome;
    objectiveCorrection.current=result.correctOutcome}
   const pending=past?pendingQuestion(past):undefined;
   const mailQuestion=result.kind==='question'&&result.mail&&result.page?{mail:result.mail,page:result.page}:undefined;
   const privateResult=result.kind==='result'&&result.private;
   const localComparison=privateResult&&!!tabHeadingComparison(goal);
   const linkedResult=scope?.resolved.status==='selected'&&result.kind==='result'&&
    result.continuedCollection&&scope.collections.some(list=>list.id===result.continuedCollection?.id)?scope.resolved.turn.id:undefined;
   const resumes=pending?.mail&&approvesNextMailPage(goal)&&(privateResult||mailQuestion)?pending.id:linkedResult;
   const presented=result.kind==='result'?result.collection:undefined;
   const collection=presented??result.continuedCollection;
   const rows=result.kind==='result'?result.outcome?.objectives:undefined;
   const objectiveKinds=[...new Set(rows?.map(row=>localComparison?'page_task' as const:row.requirement==='destination_matches'?'navigation' as const:
    row.requirement==='text_matches'?'draft' as const:['submission_confirmed','response_generation_completed','requested_criteria_satisfied'].includes(row.requirement)?'ai_prompt' as const:'page_task' as const))];
   const outcomeKinds=rows?.slice(-8).map(row=>({
    kind:row.requirement==='result_count_matches'?'count' as const:row.requirement==='response_generation_completed'?'response_generation' as const:
     row.requirement==='requested_criteria_satisfied'?'response_quality' as const:'action' as const,
    status:row.status==='verified'?'verified' as const:row.status==='uncertain'?'uncertain' as const:
     row.status==='pending'?'pending' as const:'partial' as const,
   }));
   await noteChat({kind:result.kind,result:localComparison?'A local-only browser comparison was shown.':privateResult?'A private inbox result was shown locally.':
    presented?'A verified list of '+presented.items.length+' items was shown locally.':
    collection?'A reference to the earlier list was resolved locally.':result.message.slice(0,600),
    ...(result.resourceId?{resourceId:result.resourceId}:{}),...(collection?{collection}:{}),...(objectiveKinds.length?{objectiveKinds}:{}),...(outcomeKinds?.length?{outcomeKinds}:{}),...mailQuestion},resumes);

  }catch(e){
   if(signal.reason==='timeout'){await rawMessage('STOP').catch(()=>{});setError('The browser task timed out. No later steps ran.');}
   else if(!signal.aborted)setError(e instanceof Error?e.message:'The browser task stopped.');
  }finally{
   clearTimeout(deadline);
   if(guidedAbort.current===controller){
    setRunElapsedMs(Math.round(performance.now()-runStarted));
    guidedAbort.current=null;setGuiding(false);
   }
  }
 }
 async function checkOutcome(operation:'response'|'submission'|'correction',objectiveId?:string){
  const recheck=responseRecheck.current,reconcile=submissionRecheck.current,correct=objectiveCorrection.current;
  if(guidedAbort.current||pending||operation==='response'&&!recheck||operation==='submission'&&!reconcile||
    operation==='correction'&&(!correct||!objectiveId))return;
  const controller=new AbortController();guidedAbort.current=controller;
  const correctionTurn=chatTurn.current,correctionChat=chat?.id;
  if(operation==='correction'){
   // The runtime's callable is one-shot. Clear the control before awaiting it
   // so cancellation/timeout cannot leave UI pointing at a spent attempt.
   objectiveCorrection.current=undefined;
   setTaskOutcome(previous=>previous?{...previous,objectives:previous.objectives.map(row=>
    row.id===objectiveId?{...row,retryEligible:undefined}:row)}:null);
  }
  setGuiding(true);setAgentProgress(operation==='correction'?'Retrying only the selected objective…':
   operation==='submission'?'Checking the original submission without resending…':'Checking for the response without resending…');setError('');
  const timer=setTimeout(()=>controller.abort('timeout'),15_000);
  try{
   const result=operation==='response'?await recheck!(controller.signal):operation==='submission'?
    await reconcile!(controller.signal):await correct!([objectiveId!],controller.signal);
   if(guidedAbort.current!==controller||controller.signal.aborted&&operation!=='correction')return;
   setTaskOutcome(result.outcome);setMailAnswer({id:crypto.randomUUID(),text:result.message});
   if(operation==='submission'&&'recheckOutcome' in result)responseRecheck.current=result.recheckOutcome;
   if(operation==='submission'&&result.outcome.objectives.some(row=>row.requirement==='submission_confirmed'&&row.status==='verified'))
    submissionRecheck.current=undefined;
   if(operation==='response'&&!['uncertain','partially_completed'].includes(result.outcome.status))responseRecheck.current=undefined;
   if(operation==='correction'&&!result.outcome.objectives.some(row=>row.retryEligible))objectiveCorrection.current=undefined;
   // A corrected list replaces the earlier displayed collection only in the
   // same active turn. Future commands resolve against the corrected evidence;
   // no dependent browser effect is automatically replayed.
   if(operation==='correction'&&result.collection&&correctionTurn&&correctionChat&&
      chatTurn.current===correctionTurn&&!controller.signal.aborted){
    try{
     const windowId=windowRef.current;
     if(windowId===undefined)throw Error('Missing window');
     const stored=await browser.storage.session.get(chatKey(windowId));
     const current=WorkingChat.safeParse(stored[chatKey(windowId)]);
     const turn=current.success?current.data.turns.at(-1):undefined;
     const collection=result.collection;
     if(!current.success||current.data.id!==correctionChat||turn?.id!==correctionTurn||turn.note?.kind!=='result')
      throw Error('Changed conversation');
     const tab=await browser.tabs.get(collection.tabId);
     if(tab.windowId!==windowId||!tab.url?.startsWith('https:')||tab.pendingUrl||privateMailbox(tab.url)||
       await referenceKey(tab.url)!==collection.sourceKey)throw Error('Changed collection');
     await assertTabOriginAllowed(tab,true);await assertSiteAccess(tab.url);
     const doc=await pageTarget({tabId:collection.tabId,documentIds:[collection.documentId]});
     if(doc.documentIds[0]!==collection.documentId||chatTurn.current!==correctionTurn||controller.signal.aborted)throw Error('Changed document');
     const outcomeKinds=result.outcome.objectives.slice(-8).map(row=>({
      kind:row.requirement==='result_count_matches'?'count' as const:row.requirement==='response_generation_completed'?'response_generation' as const:
       row.requirement==='requested_criteria_satisfied'?'response_quality' as const:'action' as const,
      status:row.status==='verified'?'verified' as const:row.status==='uncertain'?'uncertain' as const:row.status==='pending'?'pending' as const:'partial' as const,
     }));
     await rawMessage('CHAT_NOTE',{turnId:correctionTurn,note:{...turn.note,collection,outcomeKinds,
      result:'A corrected list of '+collection.items.length+' verified items was shown locally.'},...(turn.resumes?{resumes:turn.resumes}:{})},false);
    }catch{setIntentQuestion('The corrected list was shown, but its source could not be saved for follow-up. Reopen the list before selecting an item.');}
   }
  }catch{if(!controller.signal.aborted)setError('The selected check did not finish. Check the current tab before continuing.')}
  finally{clearTimeout(timer);if(guidedAbort.current===controller){guidedAbort.current=null;setGuiding(false)}}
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
  modelAbort.current?.abort();dictationAbort.current?.abort();chatTurn.current=undefined;
  try{
   const r=await rawMessage('CHAT_RESET',{},false);
   setChat(WorkingChat.parse(r.chat));setSession(null);research.clear();application.clear();mailReviewGate.current=undefined;
   shortClarification.current=null;setClarifying(false);
   setCommand('');setContinueReadOnly(undefined);setMailAnswer(null);setIntentQuestion('');setSiteReview(null);setSiteChoices(null);setError('');setDraftNotice('');setExecutionLog([]);setRunElapsedMs(undefined);setTaskOutcome(null);clearOutcomeActions();setDiagnosticCopy('');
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
 const [incomingDraft,setIncomingDraft]=useState<string>();
 useEffect(()=>{
  let active=true;
  let key:string|undefined;
  const receive=()=>void rawMessage('COMPANION_DRAFT_TAKE',{},false).then(result=>{
   if(active&&typeof result?.draft==='string')setIncomingDraft(result.draft);
  }).catch(()=>{});
  const listener=(changes:Record<string,unknown>,area:string)=>{
   if(area==='session'&&key&&key in changes)receive();
  };
  browser.storage.onChanged.addListener(listener);
  void browser.windows.getCurrent().then(window=>{
   if(!active||window.id===undefined)return;
   key=companionDraftKey(window.id);
   receive();
  }).catch(()=>{});
  return()=>{active=false;browser.storage.onChanged.removeListener(listener)};
 },[]);
 const running=!!session&&!terminal(session);
 const busy=resetting||pending||running||guiding||preparing||listening||research.busy||!!research.review||application.busy||!!application.review;
 const changeCommand=(value:string)=>{mailReviewGate.current=undefined;setMailAnswer(null);if(!shortClarification.current)setIntentQuestion('');setCommand(value);research.clear();application.clear();setSiteReview(null);setSiteChoices(null);setDraftNotice('');setError('')};
 const savedQuestion=chat?.turns.at(-1)?.note;
 const question=intentQuestion||(!session&&savedQuestion?.kind==='question'?savedQuestion.result:'');
 const phase=(siteReview||siteChoices||itemChoices||referenceChoices||composerReview)?'waiting-confirmation':guiding&&!running?'thinking':question?'needs-input':mailAnswer?'answered':session?.phase??'idle';
 const resultState=phase==='waiting-confirmation'?'Review needed':phase==='needs-input'?'Waiting for your reply':
  phase==='thinking'?'Working on it':phase==='acting'?'Running task':phase==='cancelled'?'Stopped':
  error||phase==='error'||taskOutcome?.status==='failed'?'Couldn’t finish':
  taskOutcome?.status==='uncertain'?'Needs verification':taskOutcome?.status==='partially_completed'?'Partly complete':
  session?.phase==='success'||phase==='answered'?'Done':'Ready';
 const savedResult=(!session&&savedQuestion?.kind==='result'&&savedQuestion.result!=='A private inbox result was shown locally.')?savedQuestion.result:undefined;
 const result=(siteReview||siteChoices)?'Review the destination below.':guiding&&!running?(agentProgress||'Planning or verifying browser steps…'):question||(mailAnswer?.text??session?.message??savedResult??'Your result will appear here.');
 return <main className="panel">
  <AccountHeader signedIn headerAction={
   <button type="button" className="header-settings" aria-controls="assistant-configuration" aria-expanded={configurationOpen}
    aria-label={configurationOpen?'Close configuration':'Open configuration'}
    onClick={()=>{setConfigurationOpen(!configurationOpen);if(configurationOpen)setActiveTools(null)}}>
    <Icon name="settings"/>{configurationOpen?'Close settings':'Settings'}
   </button>
  }>
   <CloudAccountPanel usage={usage} onUsage={onUsage} firstAction={
    <button type="button" disabled={resetting||pending} onClick={()=>void resetChat()}>New chat</button>
   }/>
  </AccountHeader>

  <div id="assistant-configuration" className="tool-controls" hidden={!configurationOpen}>
   <div className="tool-buttons" role="group" aria-label="Assistant settings">
    {TOOL_SECTIONS.map(([id,label])=><button key={id} id={`tool-button-${id}`} className="secondary tool-button" type="button"
     aria-label={label} aria-controls={`tool-panel-${id}`} aria-expanded={activeTools===id} onClick={()=>setActiveTools(current=>current===id?null:id)}>{label} · {activeTools===id?'Close':'Open'}</button>)}
   </div>
   <section id="tool-panel-website" className="card tool-section" aria-labelledby="tool-button-website" hidden={activeTools!=='website'}>
    <WebsiteAccess disabled={busy||!!siteReview}/>
   </section>
   <section id="tool-panel-profile" className="card tool-section" aria-labelledby="tool-button-profile" hidden={activeTools!=='profile'}>
    <SavedDetails active={activeTools==='profile'} disabled={busy} onFill={()=>{application.clear();research.clear();void send('DRAFT_PROFILE')}}/>
    <SavedWebsites active={activeTools==='profile'} disabled={busy}/>
   </section>
   <section id="tool-panel-tools" className="card tool-section" aria-labelledby="tool-button-tools" hidden={activeTools!=='tools'}>
    <div className="settings-body tool-stack">
    <button className="quiet speech-toggle" type="button" aria-label="Speak results" aria-pressed={speakingEnabled} onClick={toggleSpeech}>Speak results: {speakingEnabled?'On':'Off'}</button>
     <div className="voice-settings">
      <label htmlFor="speaker-voice">Voice</label>
      <select id="speaker-voice" value={preferredVoice} onChange={e=>changeVoice(e.target.value)}>
       <option value="auto">Automatic</option>
       {[...BUNDLED_VOICES,...installedVoices].map(voice=><option key={voice.id} value={voice.id}>{voice.label}</option>)}
       {preferredVoice.startsWith('local:')&&!installedVoices.some(voice=>voice.id===preferredVoice)&&<option value={preferredVoice}>Saved voice unavailable (automatic fallback)</option>}
      </select>
      <button type="button" className="quiet" disabled={listening} onClick={previewVoice}>Preview</button>
     </div>
     <label><input type="checkbox" checked={diagnosticsVisible} onChange={e=>setDiagnosticsVisible(e.target.checked)}/> Show task diagnostics</label>
     <button className="secondary" type="button" disabled={pending} onClick={()=>void send('SHOW_OVERLAY')}>Show assistant on page</button>
     <button className="secondary" type="button" disabled={busy||!command.trim()} onClick={()=>void prepare()}>{preparing?'Preparing…':'Suggest a supported command'}</button>
    </div>
    <ExecutionHistory active={activeTools==='tools'} disabled={busy} conversationId={chat?.id} onContinueReadOnly={selection=>{
     setContinueReadOnly(selection);setActiveTools(null);setConfigurationOpen(false);changeCommand('');document.getElementById('command')?.focus();
    }}/>
   </section>
  </div>

  <aside className="card privacy-note" aria-label="Privacy note" hidden={noticeHidden}>
   <Icon name="shield"/>
   <p>If on-device AI is unavailable, the assistant may send your command and basic control types, not page text or form values, to its online planner. Keep commands non-confidential.</p>
   <button className="quiet" type="button" onClick={()=>setNoticeHidden(true)} aria-label="Hide privacy note">Hide</button>
  </aside>

  <form className="composer card" noValidate onSubmit={e=>{e.preventDefault();if(!siteReview&&!siteChoices)void run()}}>
   <label htmlFor="command">Command</label>
   {incomingDraft&&<div className="tool-stack">
    <p>Draft from the page character</p>
    <p>{incomingDraft}</p>
    <button type="button" className="secondary" disabled={busy} onClick={()=>{
     changeCommand(incomingDraft);setIncomingDraft(undefined);setDraftNotice('Review the draft and click Run task.');
     document.getElementById('command')?.focus();
    }}>Use draft</button>
    <button type="button" className="quiet" onClick={()=>setIncomingDraft(undefined)}>Dismiss draft</button>
   </div>}

   {continueReadOnly&&<div className="tool-stack" role="status">
    <p>Open the intended page and {continueReadOnly.requirement==='summarize_page'?'describe the summary again':'say how many current-page results to list'}. Run task confirms the active page. No previous action will be repeated.{continueReadOnly.requirement==='summarize_page'&&' For an earlier page search, repeat what to find on this page.'}</p>
    <button className="quiet" type="button" onClick={()=>setContinueReadOnly(undefined)}>Cancel continuation</button>
   </div>}
   {clarifying&&<button type="button" className="quiet" onClick={()=>{
    shortClarification.current=null;setClarifying(false);setIntentQuestion('');
   }}>Start a different command</button>}
   <textarea id="command" maxLength={MAX_DICTATION_CHARS} placeholder="Try Scroll down or Research a topic" value={command} disabled={preparing||listening||guiding||running||research.busy||application.busy} onChange={e=>changeCommand(e.target.value)}/>
   <div className="composer-actions">
    {!siteReview&&!siteChoices&&<button className="primary" type="submit" disabled={busy||!command.trim()}>{clarifying?'Send clarification':'Run task'} <Icon name="arrow"/></button>}
    <button className="secondary mic" type="button" disabled={installingSpeechPack||pending||running||guiding||preparing||research.busy||application.busy||!!application.review} onClick={()=>void dictate()} title={listening?'Stop listening':'Dictate locally (English)'} aria-label={listening?'Stop listening':'Dictate locally (English)'}><Icon name="mic"/>{listening?'Stop listening':'Dictate'}</button>
   </div>
   {dictationNotice&&<p className="muted helper" role="status" aria-label="Dictation status">{dictationNotice}</p>}
   {micSetupNeeded&&<button className="secondary" type="button" disabled={busy} onClick={()=>void openMicSetup()}>Open microphone setup</button>}
   {speechPack==='downloadable'&&<button className="secondary" type="button" disabled={installingSpeechPack||busy}
    onClick={()=>void installSpeechPack()}>{installingSpeechPack?'Downloading English speech pack…':'Download English speech pack'}</button>}
   {draftNotice&&<p className="muted helper">{draftNotice}</p>}
  </form>

  {composerReview&&<section className="card review" aria-label={composerReview.operation==='site_search'?'Website search review':composerReview.operation==='cloud_objectives'?'Cloud intent review':composerReview.operation==='cloud_summary'?'Cloud excerpt review':composerReview.operation==='expand'?'Disclosure review':composerReview.operation==='play'?'Media review':composerReview.operation==='close_tab'?'Tab closure review':composerReview.operation==='open_unread_mail'?'Unread Gmail message review':composerReview.operation==='open_mail'?'Gmail confirmation review':'Review browser draft'}>
   <h2>{composerReview.operation==='short_command'?'Proceed with this command?':composerReview.operation==='site_search'?'Send this exact query to the website?':composerReview.operation==='cloud_objectives'?'Use cloud AI to interpret this request?':composerReview.operation==='cloud_summary'?'Send this excerpt for cloud summarization?':composerReview.operation==='send'?'Send this prompt to the AI site?':composerReview.operation==='select'?'Select this option?':composerReview.operation==='expand'?'Expand this section?':composerReview.operation==='play'?'Play the selected video?':composerReview.operation==='close_tab'?'Close this tab?':composerReview.operation==='open_unread_mail'?'Open this unread message?':composerReview.operation==='open_mail'?'Open this Gmail message?':'Enter this draft without sending?'}</h2>
   <p>{composerReview.label} on {composerReview.origin}</p>
    {composerReview.operation==='cloud_objectives'&&<p className="muted">On-device AI is unavailable. Only the exact request below and a list of supported capability names will be sent to the configured cloud service and its AI provider. No page contents, history or browser controls are sent. Do not approve private or sensitive content.</p>}
    {composerReview.operation==='cloud_summary'&&<p className="muted">On-device summarization is unavailable. Only the text below will be sent to the configured cloud service and its AI provider. Do not approve private or sensitive content.</p>}
   {composerReview.operation==='draft'?<label>Draft text<textarea aria-label="Draft text" value={composerText} maxLength={800} onChange={e=>setComposerText(e.currentTarget.value)}/></label>:<p>{composerReview.text}</p>}
   <button type="button" className="primary" disabled={composerReview.operation==='draft'&&!composerText.trim()} onClick={()=>composerGate.current?.(composerReview.operation==='draft'?composerText:true)}>{composerReview.operation==='short_command'?'Yes, continue':composerReview.operation==='site_search'?'Search this website once':composerReview.operation==='cloud_objectives'?'Send request once':composerReview.operation==='cloud_summary'?'Send excerpt once':composerReview.operation==='send'?'Send prompt':composerReview.operation==='select'?'Select option':composerReview.operation==='expand'?'Expand and continue':composerReview.operation==='play'?'Play this video':composerReview.operation==='close_tab'?'Close this tab':(composerReview.operation==='open_unread_mail'||composerReview.operation==='open_mail')?'Open this message':'Enter draft'}</button>
   <button type="button" className="quiet" onClick={()=>composerGate.current?.(false)}>{composerReview.operation==='short_command'?'No, cancel':'Cancel'}</button>
  </section>}
  {siteReview&&<section className="card review" aria-label="Website access review">
   <h2>{siteReview.tab==='current'?'Open this site in the current tab?':'Open this site in a new tab?'}</h2><p className="target">{siteReview.url}</p>
   {reviewGate.current?.rememberEligible&&<p className="muted">Check this address. A suggested site is not necessarily official.</p>}
   {reviewGate.current?.rememberEligible&&<label><input type="checkbox" checked={rememberDestination} onChange={e=>setRememberDestination(e.target.checked)}/> Save this website on this device</label>}
   {siteReview.goal&&<p>After it loads: {siteReview.goal}</p>}
   {reviewGate.current?.needsPermission&&<p className="muted">{privateMailbox(siteReview.url)?'Only visible inbox previews are read. They stay on this device.':'Chrome needs access to this site for the next planned step.'}</p>}
   <button className="primary full" type="button" disabled={pending} onClick={confirmPlanSite}>Open and continue <Icon name="arrow"/></button>
   {reviewGate.current?.canDiscover&&<button className="secondary full" type="button" disabled={pending} onClick={()=>reviewGate.current?.resolve('search')}>Search for a different address</button>}
   <button className="quiet full" type="button" onClick={()=>reviewGate.current?.resolve(false)}>Cancel</button>
  </section>}
  {referenceChoices&&<section className="card review" aria-label={referenceChoices[0]?.kind==='page'?'Choose an earlier page':'Choose an earlier result list'}>
   <h2>{referenceChoices[0]?.kind==='page'?'Which earlier page do you mean?':'Which earlier result list do you mean?'}</h2>
   <p>{referenceChoices[0]?.kind==='page'?'The selected tab must still show its original page.':'The selected list must still match its original open page.'}</p>
   <ul className="choice-list">{referenceChoices.map(choice=><li key={choice.id}>
    <button type="button" className="secondary full" disabled={!choice.available} onClick={()=>{if(referenceGate.current?.token===choice.token)referenceGate.current.finish(choice.id)}}>
     {choice.label}{choice.current?' (current tab)':choice.available?' (source open)':' (source unavailable)'}
    </button></li>)}</ul>
   <input aria-label="Earlier reference by number or name" value={referenceAnswer} onChange={event=>setReferenceAnswer(event.target.value)}
    onKeyDown={event=>{
     if(event.key!=='Enter')return;
     event.preventDefault();
     const answer=referenceAnswer.trim().toLowerCase().replace(/[.!?]+$/,'');
     const ordinal=/^(?:the )?(?:option |number )?(1|2|3|4|5|first|second|third|fourth|fifth)(?: one)?$/.exec(answer)?.[1];
     const index=ordinal?(['first','second','third','fourth','fifth'].indexOf(ordinal)+1||Number(ordinal))-1:-1;
     const matching=index>=0?[referenceChoices[index]]:answer.length>=3?referenceChoices.filter(choice=>choice.label.toLowerCase().includes(answer)):[];
     const choice=matching.length===1?matching[0]:undefined;
     if(choice?.available&&referenceGate.current?.token===choice.token)referenceGate.current.finish(choice.id);
    }}/>
   <button type="button" className="quiet" onClick={()=>{if(referenceGate.current?.token===referenceChoices[0]?.token)referenceGate.current?.finish()}}>Cancel</button>
  </section>}
  {itemChoices&&<section className="card review" aria-label="Choose a visible item">
   <h2>Which title or section did you mean?</h2>
   <ul className="choice-list">{itemChoices.map(item=><li key={item.id}>
    <button type="button" className="secondary full application-destination" onClick={()=>itemGate.current?.(item.id)}>
     {item.title}<small>{item.url}</small>
    </button></li>)}</ul>
   <button type="button" className="quiet" onClick={()=>itemGate.current?.()}>Cancel</button>
  </section>}
  {siteChoices&&<section className="card review" aria-label="Website choices">
   <h2>Which website is {siteChoices.name}?</h2>
   <p>Check the address before opening it. Search results may include unofficial sites.</p>
   <ul className="choice-list">{siteChoices.options.map(({label,site})=><li key={site.origin}>
    <button className="secondary full application-destination" type="button" disabled={pending} onClick={()=>choiceGate.current?.(site)}>{label}<small>{site.url}</small></button>
   </li>)}</ul>
   <button className="quiet" type="button" onClick={()=>choiceGate.current?.(null)}>Cancel</button>
  </section>}
  <section className="card result task-result" aria-labelledby="result-title">
   <div className="result-head"><h2 id="result-title">Task result</h2>
    {(running||guiding)&&<button className="quiet stop" type="button" onClick={stop}><Icon name="stop"/>Stop task</button>}
   </div>
   <div className="result-status" role={error?undefined:'status'}><span className="phase" data-phase={error?'error':phase}>{resultState}</span><p className={error?'result-message error':'result-message'} role={error?'alert':undefined} key={phase}>{userTaskMessage(error||result)}</p></div>
   {mailAnswer?.visibleReview&&<button type="button" className="secondary full" disabled={busy}
    onClick={()=>void run(mailAnswer.visibleReview)}>{mailAnswer.visibleReview.targets?.some(target=>target.pageUrl!==mailAnswer.visibleReview!.url)?'Review ambiguous confirmations from scanned Gmail pages':'Review ambiguous confirmations on this Gmail page'}</button>}
   {taskOutcome&&<p className="muted helper">{taskOutcome.status==='completed'?'The requested steps were verified.':
    taskOutcome.verified?('Verified '+taskOutcome.verified+' of '+taskOutcome.required+' requested steps.'):
    'No requested step was verified.'}</p>}
   {taskOutcome&&<details className="task-outcome">
    <summary>Outcome: {taskOutcome.status.replaceAll('_',' ')} ({taskOutcome.verified}/{taskOutcome.required} verified)</summary>
    <ol>{taskOutcome.objectives.map(row=><li key={row.id}>
     <div>{row.label}</div><small>{row.status.replaceAll('_',' ')}{row.message&&<> · {row.message}</>}</small>
     {row.retryEligible&&objectiveCorrection.current&&<button type="button" className="quiet" disabled={guiding}
      aria-label={'Retry objective '+row.id} onClick={()=>void checkOutcome('correction',row.id)}>Retry this objective</button>}
    </li>)}</ol>
    {responseRecheck.current&&['partially_completed','uncertain'].includes(taskOutcome.status)&&
     <button type="button" className="quiet" disabled={guiding} onClick={()=>void checkOutcome('response')}>Recheck response</button>}
    {submissionRecheck.current&&<button type="button" className="quiet" disabled={guiding} onClick={()=>void checkOutcome('submission')}>Check submission</button>}
    {['partially_completed','awaiting_user_review','needs_clarification','uncertain'].includes(taskOutcome.status)&&
     <button type="button" className="quiet" disabled={guiding} onClick={()=>{clearOutcomeActions();setTaskOutcome(outcomeReport(taskOutcome.objectives,true))}}>Accept current result</button>}
   </details>}
   {!!session?.verifiedSteps&&<p className="muted helper">{session.verifiedSteps} verified browser {session.verifiedSteps===1?'step':'steps'}{phase==='error'?'. The next step did not finish.':'.'}</p>}
   {speechNotice&&<p className="muted helper" role="status">{speechNotice}</p>}
   {speakingEnabled&&answer&&<button className="quiet replay-result" type="button" disabled={listening} onClick={()=>{offlineVoice.arm();playResult(answer)}}>Play result</button>}
   {diagnosticsVisible&&!!executionLog.length&&<details className="execution-log">
    <summary>Execution log</summary>
    {(error||result!==userTaskMessage(result))&&<p>{error||result}</p>}
    <p className="muted helper">This task only. No commands, draft text, or page contents are recorded here.</p>
    <button type="button" className="quiet" onClick={()=>void navigator.clipboard.writeText(JSON.stringify(diagnosticBuildReport(browser.runtime.getManifest().version,__ASSISTANT_BUILD_COMMIT__,executionLog,runElapsedMs),null,2)).then(()=>setDiagnosticCopy('Copied.'),()=>setDiagnosticCopy('Could not copy the report.'))}>Copy diagnostic report</button>
    {diagnosticCopy&&<small aria-live="polite">{diagnosticCopy}</small>}
    <ol>{executionLog.map((row,index)=><li key={index}>
     <div>{row.provider} · {row.action} · {row.stage}{row.objective&&<> · {row.objective}</>}{row.resolutionSource&&<> · {row.resolutionSource}</>}</div>
     <small>{row.verification.replace('_',' ')} · {row.recovery} recoveries{row.code&&<> · {row.code}</>}{row.validationStage&&<> · {row.validationStage}</>}{row.validationRule&&<> · {row.validationRule}</>}{row.durationMs!==undefined&&<> · {row.durationMs} ms</>}{row.eligibleControls!==undefined&&<> · {row.eligibleControls} controls</>}{row.observedItemCount!==undefined&&<> · {row.observedItemCount} items</>}{row.requestedPosition!==undefined&&<> · requested rank {row.requestedPosition}</>}{row.providerDecisions!==undefined&&<> · {row.providerDecisions} model decision requests</>}{row.deterministicDecisions!==undefined&&<> · {row.deterministicDecisions} local decisions</>}{row.dispatchState&&<> · {row.dispatchState}</>}</small>
     {row.correlationId&&<div><small>Request ID: <code>{row.correlationId}</code></small></div>}
    </li>)}</ol>
   </details>}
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

  <footer><Icon name="shield"/><span>You review links and form changes before they happen.</span></footer>
 </main>;
}
function userTaskMessage(message:string){
 if(message.includes('The backend does not support this planner request.'))
  return 'I couldn’t work out the requested browser action. No later steps ran. Try naming the website or the action you want.';
 if(message.includes('I could not ground that public search'))
  return 'I couldn’t confirm where to search or which words to use. No search was sent. Specify the website and the exact query.';
 return message;
}
function AccountHeader({children,headerAction,signedIn=false}:{children:React.ReactNode;headerAction?:React.ReactNode;signedIn?:boolean}){
 return <header className={signedIn?'hero hero-compact':'hero'}>
  {signedIn?<div className="brand-row"><span className="mark"><Icon name="brand"/></span><h1>Browser Assistant</h1>{headerAction}</div>:<>
   <h1>Browser Assistant</h1>
   <p>Give a typed or spoken command to navigate or work on a page.</p>
  </>}
  {children}
 </header>;
}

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
 if(usage)return <Workspace usage={usage} onUsage={updateUsage}/>;
 return <main className="panel login-panel">
  <AccountHeader>
   {usage===undefined?(checkFailed?<>
    <p role="alert">Could not verify your session. Try again.</p>
    <button className="google-login" type="button" onClick={refresh}>Retry</button>
   </>:<p role="status">Checking sign-in…</p>):<CloudAccountPanel usage={null} onUsage={updateUsage}/>}
  </AccountHeader>
 </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
