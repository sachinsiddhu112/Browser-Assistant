import {routeIntent} from './intent';

type ModelSession={prompt(text:string,options:{signal:AbortSignal}):Promise<string>;destroy():void};
type ModelAPI={
 availability():Promise<string>;
 create(options:{initialPrompts:{role:'system';content:string}[]}):Promise<ModelSession>;
};
type Recognition={
 processLocally:boolean;lang:string;continuous:boolean;interimResults:boolean;
 onresult:((event:{results:ArrayLike<ArrayLike<{transcript:string}>&{isFinal?:boolean}>})=>void)|null;
 onerror:((event:{error:string})=>void)|null;
 onaudiostart:(()=>void)|null;
 onend:(()=>void)|null;
 start():void;stop?():void;abort():void;
};
type SpeechOptions={langs:string[];processLocally:true};
type SpeechAPI={new():Recognition;available?(options:SpeechOptions):Promise<string>;install?(options:SpeechOptions):Promise<boolean>};
export type DictationStatus='available'|'downloadable'|'downloading'|'unsupported'|'blocked';
const speechOptions:SpeechOptions={langs:['en-US'],processLocally:true};
type Platform=typeof globalThis & {LanguageModel?:ModelAPI;SpeechRecognition?:SpeechAPI;webkitSpeechRecognition?:SpeechAPI};
const platform=globalThis as Platform;

export function validateSuggestion(output:string){
 const command=output.trim();
 if(command.length>300||/[\r\n\x00-\x1f]/.test(command))return null;
 const intent=routeIntent(command);
 return intent&&intent.type!=='type'?command:null;
}

export async function suggestOnDevice(command:string,signal:AbortSignal){
 const model=platform.LanguageModel;
 if(!model||await model.availability()!=='available')throw new Error('Chrome’s on-device model is not installed or available. Use one of the listed commands.');
 signal.throwIfAborted();
 const instance=await model.create({initialPrompts:[{role:'system',content:'Translate the request to exactly one supported command or return UNSUPPORTED. Supported commands: Open YouTube; Open YouTube in a new tab; Play SONG on YouTube; Search Google for QUERY; Inspect page; Scroll up; Scroll down; Page up; Page down; Go back; Next tab; Previous tab. Do not expand the scope or add actions. Output just the command, no prose.'}]});
 try{
  const result=validateSuggestion(await instance.prompt(command,{signal}));
  if(!result)throw new Error('No supported command was suggested.');
  return result;
 }finally{instance.destroy()}
}

function speechApi(){
 return [platform.SpeechRecognition,platform.webkitSpeechRecognition].find(api=>typeof api?.available==='function');
}

export async function checkLocalDictation():Promise<DictationStatus>{
 const Speech=speechApi();
 if(!Speech?.available)return 'unsupported';
 try{
  if(!('processLocally' in new Speech()))return 'unsupported';
  const status=await Speech.available(speechOptions);
  if(status==='available'||status==='downloading')return status;
  return status==='downloadable'&&typeof Speech.install==='function'?'downloadable':'unsupported';
 }catch{return 'blocked'}
}

export class DictationUnavailable extends Error{
 constructor(readonly status:Exclude<DictationStatus,'available'>){
  super({
   downloadable:'Download the English speech pack to use on-device dictation.',
   downloading:'Chrome is downloading the English speech pack. Check again when it finishes.',
   unsupported:'On-device English dictation isn’t supported in this Chrome. You can still type.',
   blocked:'Chrome didn’t let the extension check local speech support. You can still type.',
  }[status]);
 }
}

// Call directly from the download button's click; Chrome may require user activation.
export function installEnglishSpeechPack(){
 const Speech=speechApi();
 if(!Speech?.install)throw new DictationUnavailable('unsupported');
 return Speech.install(speechOptions);
}

export const MAX_DICTATION_MS=180_000;
export const MAX_DICTATION_CHARS=1000;
export type DictationControls={stop():void;abort():void};

export async function startLocalDictation(
 onText:(text:string)=>void,onEnd:(error?:string,code?:string)=>void,
 {signal,onAudioStart}:{signal?:AbortSignal;onAudioStart?:()=>void}={},
):Promise<DictationControls>{
 const state=await checkLocalDictation();
 signal?.throwIfAborted();
 if(state!=='available')throw new DictationUnavailable(state);
 const Speech=speechApi();
 if(!Speech)throw new DictationUnavailable('unsupported');
 const recognizer=new Speech();
 recognizer.lang='en-US';recognizer.processLocally=true;recognizer.continuous=true;recognizer.interimResults=true;
 let ended=false,stopping=false,transcript='';
 let limit:ReturnType<typeof setTimeout>|undefined,flush:ReturnType<typeof setTimeout>|undefined;
 let status:string|undefined;
 function finish(error?:string,code?:string){
  if(ended)return;
  ended=true;clearTimeout(limit);clearTimeout(flush);
  signal?.removeEventListener('abort',abort);
  recognizer.onaudiostart=null;recognizer.onresult=null;recognizer.onerror=null;recognizer.onend=null;
  onEnd(error??status??(!transcript&&code!=='aborted'?'No speech was detected. Try again.':undefined),code);
 }
 function stop(message?:string){
  if(ended||stopping)return;
  stopping=true;status=message;clearTimeout(limit);
  // stop (not abort) asks Chrome to finalize any speech already captured.
  try{if(recognizer.stop)recognizer.stop();else recognizer.abort()}
  catch{try{recognizer.abort()}catch{}finish()}
  if(!ended)flush=setTimeout(()=>{try{recognizer.abort()}finally{finish()}},2500);
 }
 function abort(){
  if(ended)return;
  finish(undefined,'aborted');
  try{recognizer.abort()}catch{}
 }
 recognizer.onaudiostart=()=>{if(!stopping)onAudioStart?.()};
 recognizer.onresult=e=>{
  if(ended)return;
  const combined=Array.from(e.results,result=>result[0]?.transcript?.trim()??'').filter(Boolean).join(' ');
  if(!combined)return;
  transcript=combined.slice(0,MAX_DICTATION_CHARS).replace(/[\uD800-\uDBFF]$/u,'');
  onText(transcript);
  if(combined.length>=MAX_DICTATION_CHARS)stop('Command reached 1,000 characters. Review the draft before running it.');
 };
 recognizer.onerror=e=>{
  if(stopping&&e.error==='aborted'){finish();return}
  finish(
   e.error==='not-allowed'?'Microphone access wasn’t allowed. Check Chrome’s microphone permission.':
   e.error==='audio-capture'?'Chrome couldn’t find a working microphone.':
   e.error==='no-speech'?(transcript?'Dictation ended after a pause. Your draft is ready to review.':'No speech was detected. Try again.'):
   e.error==='aborted'?undefined:'On-device dictation stopped: '+e.error,e.error);
 };
 recognizer.onend=()=>finish();
 signal?.addEventListener('abort',abort,{once:true});
 limit=setTimeout(()=>stop('Three-minute dictation limit reached. Review your draft before running it.'),MAX_DICTATION_MS);
 try{recognizer.start()}catch(error){abort();throw error}
 return {stop:()=>stop(),abort};
}
