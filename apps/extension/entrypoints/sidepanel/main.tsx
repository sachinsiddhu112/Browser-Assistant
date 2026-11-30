import {captureMailPreviews,mailPreviewCount,privateMailbox} from '../../core/private-mail';
import {chatKey,chatSources,contextAfterNavigation,modelContext,pendingQuestion,taskKey,WorkingChat,type ChatNote} from '../../core/working-chat';
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Session,terminal} from '../../core/session';
import {DictationUnavailable,installEnglishSpeechPack,startLocalDictation,suggestOnDevice,MAX_DICTATION_CHARS,type DictationControls,type DictationStatus} from '../../core/on-device';
import {parseFormIntent} from '../../core/form-intent';
import {parseNamedSite,parseSiteIntent,parseSiteSequence,siteCommand,type SiteIntent,type TabPlacement} from '../../core/site-intent';
import {commandSites,intentInstructions,resolveIntent,resumesPending} from '../../core/command-intent';
import {newTabSearchCommand,normalizePlatform,routeIntent} from '../../core/intent';
import {tabOperation} from '../../core/tab-operations';
import {itemLabels,pageCatalogKey,pageCatalogKind,visiblePageLinks,youtubeResultsQuery} from '../../core/page-links';
import {assertOriginAllowed,assertTabOriginAllowed} from '../../core/blocked-origins';
import {assertSiteAccess,pageTarget,requireWebTab} from '../../core/page-access';
import {WebsiteAccess} from './website-access';
import {GuidedSnapshot} from '../../core/guided-contract';
import {runGuided} from '../../core/guided-planner';
import {checkGuidedModel,createGuidedModel,createLocalTaskModel,GUIDE_TIMEOUT,type LocalModelAvailability} from '../../core/guided-model';
import {askCloud,askCloudIntent,cloudPayload,UnsafeCloudRoutingReply} from '../../core/cloud-client';
import {BUNDLED_VOICES,createResultSpeech,installedResultVoices,readVoicePreference} from '../../core/result-speech';
import {createBundledVoice} from '../../core/bundled-voice';
import {discoverResearchSources,parseResearch,validateResearchSources} from '../../core/research';
import {ResearchCards,useResearch} from './research-ui';
import {applicationIntent,isProfileCommand} from '../../core/application-intent';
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
 const [session,setSession]=useState<Session|null>(null),[command,setCommand]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState(false);
 const application=useApplication(setSession);
 const [preparing,setPreparing]=useState(false),[listening,setListening]=useState(false),[draftNotice,setDraftNotice]=useState('');
 const [speechPack,setSpeechPack]=useState<DictationStatus|null>(null);
 const [installingSpeechPack,setInstallingSpeechPack]=useState(false);
 const [dictationNotice,setDictationNotice]=useState('');
 const [micSetupNeeded,setMicSetupNeeded]=useState(false);
 const [siteReview,setSiteReview]=useState<ReturnType<typeof parseSiteIntent>>(null);
 const [siteChoices,setSiteChoices]=useState<{name:string;options:{label:string;site:SiteIntent}[];source:{id:number;url?:string}}|null>(null);
 async function findNamedSite(name:string,tabMode:TabPlacement,goal?:string){
  const ctl=new AbortController();
  guidedAbort.current=ctl;setGuiding(true);
  let temporary:number|undefined;
  try{
   const [source]=await browser.tabs.query({active:true,windowId:windowRef.current});
   if(source?.id===undefined)throw new Error('Select the tab you want to start from.');
   await assertTabOriginAllowed(source,tabMode==='current');
   const url='https://www.google.com/search?q='+encodeURIComponent(name+' official website');
   await assertSiteAccess(url);
   ctl.signal.throwIfAborted();
   temporary=(await browser.tabs.create({windowId:source.windowId,active:false,url})).id;
   if(temporary===undefined)throw new Error('Could not start website lookup.');
   let result:unknown;
   for(let attempt=0;attempt<60;attempt++){
    ctl.signal.throwIfAborted();
    const tab=await browser.tabs.get(temporary);
    await assertTabOriginAllowed(tab);
    if(tab.status==='complete'&&tab.url===url){
     const [capture]=await browser.scripting.executeScript({target:await pageTarget({tabId:temporary}),func:discoverResearchSources});
     result=capture?.result;break;
    }
    if(tab.status==='complete'&&tab.url&&tab.url!=='about:blank'&&tab.url!==url)
     throw new Error('Website lookup redirected. Paste the official address instead.');
    await new Promise(resolve=>setTimeout(resolve,160));
   }
   const options:{label:string;site:SiteIntent}[]=[],seen=new Set<string>();
   for(const item of validateResearchSources(result)){
    const site=parseSiteIntent('Open '+item.url+' in '+(tabMode==='current'?'the same':'a new')+' tab');
    if(!site||seen.has(site.origin))continue;
    try{await assertSiteAccess(site.url)}catch{continue}
    seen.add(site.origin);options.push({label:item.title,site:goal?{...site,goal}:site});
    if(options.length===4)break;
   }
   ctl.signal.throwIfAborted();
   if(!options.length){setIntentQuestion('I couldn’t verify an address for '+name+'. Paste the official URL to open it.');return}
   setSiteChoices({name,options,source:{id:source.id,url:source.url}});
  }catch(e){if(!ctl.signal.aborted)setError(e instanceof Error?e.message:'Could not look up the website.')}
  finally{
   if(temporary!==undefined)await browser.tabs.remove(temporary).catch(()=>{});
   if(guidedAbort.current===ctl){guidedAbort.current=null;setGuiding(false)}
  }
 }
 async function chooseNamedSite(site:SiteIntent){
  const source=siteChoices?.source;
  if(!source||pending)return;
  try{
   const [active]=await browser.tabs.query({windowId:windowRef.current,active:true});
   if(active&&active.id!==source.id)throw new Error('The active tab changed. Return to the original tab and try again.');
   await assertSiteAccess(site.url);
  }catch(e){setError(e instanceof Error?e.message:'Could not verify the selected website.');return}
  setSiteChoices(null);
  if(site.goal){setSiteReview(site);return}
  await send('START',{command:siteCommand(site),...(source.url?{expectedTab:source}:{})});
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
   text=>{setCommand(text);setDraftNotice('Dictated on this device. Review the draft before running it.')},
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
 async function run(approvedSite?:NonNullable<ReturnType<typeof parseSiteIntent>>){
  const goal=command.trim();
  if(startingChat.current||resetting||!goal||guidedAbort.current||research.busy||research.review||application.busy||application.review||pending||preparing||listening||session&&!terminal(session))return;
  if(speakingEnabled)offlineVoice.arm();
  try{
   const [tab]=await browser.tabs.query({active:true,currentWindow:true});
   if(tab)await assertTabOriginAllowed(tab);
  }catch(e){setError(e instanceof Error?e.message:'Could not verify website access.');return}
  let past:WorkingChat|null=null;
  if(!approvedSite){
   startingChat.current=true;
   try{
    const current=await browser.windows.getCurrent();
    if(!current.incognito){
     const started=await rawMessage('CHAT_BEGIN',{input:goal},false);
     chatTurn.current=started.turn?.id;
     past=WorkingChat.parse(started.past);
     workingContextRef.current=past.turns.length?modelContext(past):undefined;
     setChat(WorkingChat.parse(started.chat));
    }else{chatTurn.current=undefined;workingContextRef.current=undefined}
   }catch(e){setError(e instanceof Error?e.message:'Could not start the temporary chat.');return}
   finally{startingChat.current=false}
  }
  setIntentQuestion('');setSession(null);setMailAnswer(null);
  speaker.cancel();speechArmed.current=true;lastSpoken.current=answer?.id??'';ignoredSession.current=session?.id??'';setSpeechNotice('');
  if(isProfileCommand(goal)){research.clear();application.clear();await send('DRAFT_PROFILE');return}
  const job=applicationIntent(goal);
  if(job){research.clear();setSiteReview(null);setError('');await application.start(job);return}
  application.clear();
  try{
   const plan=parseResearch(goal);
   if(plan){setSiteReview(null);setError('');await research.start(plan,workingContextRef.current);return}
  }catch(e){setError(e instanceof Error?e.message:'Could not start research.');return}
  research.clear();
  if(!approvedSite){
   const route=routeIntent(goal);
   // On a video-results page, a play request may name or point to an item
   // already in view. Let the model resolve it rather than starting a new search.
   const isPlaySearch=route?.type==='navigate'&&!!youtubeResultsQuery(route.url)&&!/^search youtube for /i.test(goal);
   const bareSearch=/^(?:please\s+)?search\s+for\s+/i.test(goal);
   const [active]=isPlaySearch||bareSearch?await browser.tabs.query({active:true,windowId:windowRef.current}):[];
   const startFromBlank=bareSearch&&active?newTabSearchCommand(goal,active?.url):null;
   if(startFromBlank){await send('START',{command:startFromBlank});return}
   if(tabOperation(goal)||parseFormIntent(goal)||(route&&!(isPlaySearch&&active?.url&&youtubeResultsQuery(active.url)))){
    await send('START',{command:goal});return;
   }
  }
  const sequence=approvedSite?null:parseSiteSequence(goal);
  const literal=sequence?.site??parseSiteIntent(goal);
  const named=!approvedSite&&!sequence&&!literal?parseNamedSite(goal):null;
  if(named){
   if(named.known)await send('START',{command:siteCommand(named.known)});
   else await findNamedSite(named.name,named.tab);
   return;
  }
  if(sequence&&!sequence.site&&sequence.name){await findNamedSite(sequence.name.name,sequence.name.tab,sequence.goal);return}
  const site=approvedSite??literal;
  if(site&&!approvedSite){
   try{await assertSiteAccess(site.url);setSiteReview(site)}
   catch(e){setError(e instanceof Error?e.message:'Could not verify website access.')}
   return
  }
  setSiteReview(null);
  let plannerGoal=goal;
  let expectedSiteTab:{id:number;url:string}|undefined;
  let resumePage:ChatNote['page'];
  let catalogKey:string|undefined;

  const controller=new AbortController();
  guidedAbort.current=controller;setGuiding(true);setError('');setDraftNotice('');
  const timer=setTimeout(()=>controller.abort('timeout'),GUIDE_TIMEOUT);
  let model:Awaited<ReturnType<typeof createGuidedModel>>|undefined;
  const message=(type:string,extra:object={})=>rawMessage(type,extra);
  async function awaitPhase(id:string,expected:'success'|'thinking'){
   while(true){
    controller.signal.throwIfAborted();
    const r=await message('GET_STATE');
    const s=Session.parse(r.session);
    if(s.id!==id)throw new Error('The browser task changed');
    if(s.phase===expected)return s;
    if(terminal(s))throw new Error(s.message);
    await new Promise(resolve=>setTimeout(resolve,180));
   }
  }
  try{
   if(site){
    await assertSiteAccess(site.url);
    const origin=site.origin+'/*';
    if(site.goal&&!await browser.permissions.request({origins:[origin]}))throw new Error('Chrome did not grant access to '+site.origin);
    controller.signal.throwIfAborted();
    const opened=Session.parse((await message('START',{command:siteCommand(site)})).session);
    const destination=await awaitPhase(opened.id,'success');
    if(!site.goal)return;
    const tab=await browser.tabs.get(destination.tabId);
    if(!tab.active||!tab.url||tab.windowId!==windowRef.current||new URL(tab.url).origin!==site.origin)
     throw new Error('The site opened, but the requested destination was not verified. Sign in if needed, then run the follow-up there.');
    plannerGoal=site.goal;expectedSiteTab={id:destination.tabId,url:tab.url};
   }
   const [selected]=await browser.tabs.query({active:true,windowId:windowRef.current});
   controller.signal.throwIfAborted();
   const expectedTab=requireWebTab(selected,true);
   if(expectedSiteTab&&(expectedTab.id!==expectedSiteTab.id||expectedTab.url!==expectedSiteTab.url))throw new Error('The opened page changed before the follow-up.');
   const verifiedTarget=await pageTarget({tabId:expectedTab.id});
   controller.signal.throwIfAborted();
   if(privateMailbox(expectedTab.url)){
    const count=mailPreviewCount(plannerGoal);
    if(!count)throw new Error('For Gmail, ask for 1 to 10 visible email previews, for example: “Read the first five emails.”');
    const [capture]=await browser.scripting.executeScript({
     target:verifiedTarget,func:captureMailPreviews,args:[count,expectedTab.url],
    });
    controller.signal.throwIfAborted();
    const after=await browser.tabs.get(expectedTab.id);
    await assertTabOriginAllowed(after,true);
    if(!after.active||after.url!==expectedTab.url||capture?.documentId!==verifiedTarget.documentIds[0]||!Array.isArray(capture.result))
     throw new Error('The Gmail view changed. Rerun the request on the inbox.');
    if(!capture.result.length)throw new Error('No visible email rows were found. Open the inbox and try again.');
    const lines=capture.result.map((row,index)=>(index+1)+'. '+[row.sender,row.subject,row.snippet].filter(Boolean).join(' · '));
    setMailAnswer({id:crypto.randomUUID(),text:'Visible email previews ('+lines.length+' of '+count+' requested). No messages were opened.\n\n'+lines.join('\n')});
    return;
   }
   // Start the readiness probe on panel load; refresh non-ready results because
   // Chrome can finish a download while the panel is open.
   const initial=await (initialAvailability.current??checkGuidedModel());
   controller.signal.throwIfAborted();
   const state=initial==='available'?initial:await checkGuidedModel();
   controller.signal.throwIfAborted();
   if(!site){
    const candidates=commandSites(goal);
    const waiting=past?pendingQuestion(past):undefined;
    const sources=past?chatSources(past):[];
    const contextSites=sources.map(source=>parseSiteIntent('Open '+source.url));
    const visibleResults=await visiblePageLinks(verifiedTarget,expectedTab.url);
    const catalogKind=pageCatalogKind(expectedTab.url);
    const labels=itemLabels(visibleResults);
    catalogKey=await pageCatalogKey(verifiedTarget.documentIds[0],visibleResults);
    const workingChat=visibleResults.length?modelContext(past??{id:crypto.randomUUID(),turns:[]},undefined,labels,catalogKind):workingContextRef.current;
    if(visibleResults.length)workingContextRef.current=workingChat;
    const resolve=(proposal:unknown)=>{
     const resume=resumesPending(proposal);
     if(resume&&!waiting)throw new Error('There is no pending clarification to resume.');
     return {resume,intent:resolveIntent(proposal,resume?waiting!.request+' '+goal:goal,candidates,contextSites)};
    };
    const intentGoal=normalizePlatform(goal);
    let raw:unknown;
    if(state==='available'){
     let classifier:Awaited<ReturnType<typeof createLocalTaskModel>>|undefined;
     try{
      classifier=await createLocalTaskModel(intentInstructions,controller.signal);
      const answer=await classifier.prompt(JSON.stringify({goal:intentGoal,sites:candidates.map(s=>new URL(s.origin).hostname),...(workingChat?{workingChat:JSON.parse(workingChat)}:{})}),{signal:controller.signal});
      if(answer.length>1000)throw new Error('Response too long');
      raw=JSON.parse(answer);
      resolve(raw);
     }catch{raw=undefined;controller.signal.throwIfAborted()}
     finally{classifier?.destroy()}
    }
    if(raw===undefined){
     const current=await browser.tabs.get(expectedTab.id);
     if(!current.active||current.url!==expectedTab.url)throw new Error('The active page changed. Run the command again.');
     if(!current.incognito)try{await assertOriginAllowed(expectedTab.url);raw=await askCloudIntent(intentGoal,candidates,controller.signal,fetch,workingChat)}
     catch(error){
      // Give invalid classifier output one bounded fallback to the independently
      // validated page planner, not a guess, when real search targets exist.
      if(!(error instanceof UnsafeCloudRoutingReply)||!visibleResults.length)throw error;
      controller.signal.throwIfAborted();
     }
    }
    controller.signal.throwIfAborted();
    if(raw!==undefined){
     const {intent,resume}=resolve(raw);
     if(resume&&waiting){
      await noteChat({kind:'status',result:'Continuing the pending request with this answer.'},waiting.id);
      controller.signal.throwIfAborted();
     }
     const current=await browser.tabs.get(expectedTab.id);
     if(!current.active||current.url!==expectedTab.url)throw new Error('The active page changed. Run the command again.');
     if(intent.type==='skill'){await send('START',{command:intent.command,expectedTab});return}
     if(intent.type==='profile'){await send('DRAFT_PROFILE',{expectedTab});return}
     if(intent.type==='job'){await application.start(intent.job);return}
     if(intent.type==='research'){await research.start(intent.plan,workingContextRef.current);return}
     if(intent.type==='site'){await assertSiteAccess(intent.site.url);setSiteReview(intent.site);return}
     if(intent.type==='clarify'){await noteChat({kind:'question',result:intent.message},resume?waiting?.id:undefined);setIntentQuestion(intent.message);return}
     if(resume&&waiting){
      workingContextRef.current=modelContext(past!,goal,labels,catalogKind);
      resumePage=waiting.page;
      plannerGoal=waiting.request;
     }
    }
   }
   if(state==='available'){
    try{model=await createGuidedModel(controller.signal)}
    catch{controller.signal.throwIfAborted();initialAvailability.current=null}
   }
   const ready=model;
   await runGuided({
    begin:async()=>{
     const r=await (ready?message('START_GUIDED',{goal:plannerGoal,expectedTab,...(resumePage?{resumePage}:{}),...(catalogKey?{catalogKey}:{})}):message('START_CLOUD',{mode:'cloud',goal:plannerGoal,expectedTab,...(resumePage?{resumePage}:{}),...(catalogKey?{catalogKey}:{})}));
     return {sessionId:Session.parse(r.session).id,snapshot:GuidedSnapshot.parse(r.snapshot)};
    },
    step:async(sessionId,decision)=>{
     let r=await message('STEP_GUIDED',{sessionId,decision});
     if(decision.type==='follow_link'||decision.type==='expand'){
      await awaitPhase(sessionId,'thinking');
      r=await message('RESUME_GUIDED',{sessionId});
      if(decision.type==='follow_link'){
       plannerGoal=decision.after;
       const verified=Session.parse(r.session).verified;
       if(verified?.length)workingContextRef.current=contextAfterNavigation(workingContextRef.current,verified);
      }
     }
     return r.snapshot===undefined?undefined:GuidedSnapshot.parse(r.snapshot);
    },
    fail:async sessionId=>{await message('FAIL_GUIDED',{sessionId})},
   }, async input=>{
    const [tab]=await browser.tabs.query({windowId:windowRef.current,active:true});
    if(!tab)throw new Error('No active browser tab.');
    await assertTabOriginAllowed(tab,true);
    return ready?ready.propose(plannerGoal,{...input,workingChat:workingContextRef.current})
     :askCloud(cloudPayload(plannerGoal,input.snapshot,input.previous,workingContextRef.current),input.signal);
   },controller.signal);
  }catch(e){
   if(controller.signal.reason==='timeout')setError('The guided task timed out. Try a narrower request.');
   else if(!controller.signal.aborted)setError(e instanceof Error?e.message:'The guided task stopped.');
  }finally{
   clearTimeout(timer);model?.close();guidedAbort.current=null;setGuiding(false);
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
  if(siteReview||siteChoices){setSiteReview(null);setSiteChoices(null);return}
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
 const changeCommand=(value:string)=>{setMailAnswer(null);setIntentQuestion('');setCommand(value);research.clear();application.clear();setSiteReview(null);setSiteChoices(null);setDraftNotice('');setError('')};
 const savedQuestion=chat?.turns.at(-1)?.note;
 const question=intentQuestion||(!session&&savedQuestion?.kind==='question'?savedQuestion.result:'');
 const phase=guiding&&!running?'thinking':(siteReview||siteChoices)?'waiting-confirmation':question?'needs-input':mailAnswer?'answered':session?.phase??'idle';
 const result=guiding&&!running?'Preparing the task…':(siteReview||siteChoices)?'Review the destination below.':question||(mailAnswer?.text??session?.message??'Your result will appear here.');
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

  {siteReview&&<section className="card review" aria-label="Website access review">
   <h2>{siteReview.tab==='current'?'Open this site in the current tab?':'Open this site in a new tab?'}</h2><p className="target">{siteReview.url}</p>
   {siteReview.goal&&<p>After it loads: {siteReview.goal}</p>}
   {siteReview.goal&&<p className="muted">{privateMailbox(siteReview.url)?'Only visible inbox previews are read. They stay on this device.':'Chrome may ask for access to this site for the follow-up task only.'}</p>}
   <button className="primary full" type="button" disabled={busy} onClick={()=>void run(siteReview)}>Open and continue <Icon name="arrow"/></button>
   <button className="quiet full" type="button" onClick={()=>setSiteReview(null)}>Cancel</button>
  </section>}
  {siteChoices&&<section className="card review" aria-label="Website choices">
   <h2>Which website is {siteChoices.name}?</h2>
   <p>Check the address before opening it. Search results may include unofficial sites.</p>
   <ul className="choice-list">{siteChoices.options.map(({label,site})=><li key={site.origin}>
    <button className="secondary full application-destination" type="button" disabled={busy} onClick={()=>void chooseNamedSite(site)}>{label}<small>{site.url}</small></button>
   </li>)}</ul>
   <button className="quiet" type="button" onClick={()=>setSiteChoices(null)}>Cancel</button>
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
