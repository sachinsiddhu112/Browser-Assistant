/** Only local device voices or our bundled offline renderer are eligible. */
export const MAX_SPOKEN_RESULT_LENGTH = 1600;

export const BUNDLED_VOICES=[
 {id:'bundled:slt', label:'English · SLT (offline)'},
 {id:'bundled:rms', label:'English · RMS (offline)'},
] as const;
export type BundledVoiceId=(typeof BUNDLED_VOICES)[number]['id'];
export function bundledVoiceId(value:string):BundledVoiceId|undefined{
 return BUNDLED_VOICES.find(voice=>voice.id===value)?.id;
}
function voiceId(voice:SpeechSynthesisVoice){return 'local:'+voice.voiceURI}
export function installedResultVoices(){
 try{
  const voices=globalThis.speechSynthesis?.getVoices()??[];
  return [...new Map(voices.filter(v=>v.localService===true&&v.voiceURI)
   .map(v=>[voiceId(v),{id:voiceId(v),label:v.name+' ('+v.lang+')'}])).values()];
 }catch{return []}
}
export function readVoicePreference(value:unknown){
 return typeof value==='string'&&(value==='auto'||bundledVoiceId(value)||value.startsWith('local:')&&value.length<=512)?value:'auto';
}

type SpeechOptions = {
 voicePreference?: string;
 language?: string;
 onEnd?: ()=>void;
 onError?: (error: SpeechSynthesisErrorCode | 'unavailable') => void;
};
type QueueStatus = 'queued' | 'unavailable' | 'empty';

function selectLocalVoice(engine: SpeechSynthesis, language: string, preference = 'auto') {
 const local = engine.getVoices().filter(voice => voice.localService === true);
 const requested = language.toLowerCase();
 const base = requested.split('-')[0];
 return local.find(voice=>voiceId(voice)===preference)
  ?? local.find(voice => voice.lang.toLowerCase() === requested)
  ?? local.find(voice => voice.lang.toLowerCase().split('-')[0] === base)
  ?? local.find(voice => voice.default === true)
  ?? local[0];
}

function boundedResult(text: string) {
 const normalized = text.slice(0, MAX_SPOKEN_RESULT_LENGTH).replace(/\s+/g, ' ').trim();
 // A truncated UTF-16 string can end in half of a supplementary character.
 return normalized.replace(/[\uD800-\uDBFF]$/u, '');
}

export type LocalSpeechFallback = {
 play(text:string,onError:(code:SpeechSynthesisErrorCode)=>void,voice?:BundledVoiceId,onEnd?:()=>void):void;
 cancel():void;
};

export function createResultSpeech(fallback?:LocalSpeechFallback) {
 let active: { engine: SpeechSynthesis; utterance: SpeechSynthesisUtterance } | undefined;

 function cancel() {
  fallback?.cancel();
  const previous = active;
  if (!previous) return;
  active = undefined;
  previous.utterance.onend = null;
  previous.utterance.onerror = null;
  try { previous.engine.cancel(); } catch { /* Device speech is optional. */ }
 }

 function languagePreference() {
  return globalThis.navigator?.language || 'en';
 }

 function hasLocalVoice(language = languagePreference()) {
  try {
   return typeof globalThis.SpeechSynthesisUtterance === 'function'
    && !!globalThis.speechSynthesis
    && !!selectLocalVoice(globalThis.speechSynthesis, language);
  } catch { return false; }
 }

 function speak(text: string, { language = languagePreference(), voicePreference = 'auto', onError,onEnd }: SpeechOptions = {}): QueueStatus {
  cancel();
  const content = boundedResult(text);
  if (!content) return 'empty';
  const useFallback = () => {
   if (!fallback) return 'unavailable' as const;
   const bundled=bundledVoiceId(voicePreference);
   if(onEnd)fallback.play(content,code=>onError?.(code),bundled,onEnd);
   else if(bundled)fallback.play(content,code=>onError?.(code),bundled);
   else fallback.play(content,code=>onError?.(code));
   return 'queued' as const;
  };
  if(bundledVoiceId(voicePreference))return useFallback();
  try {
   const engine = globalThis.speechSynthesis;
   if (!engine || typeof globalThis.SpeechSynthesisUtterance !== 'function') return useFallback();
   const voice = selectLocalVoice(engine, language, voicePreference);
   if (!voice) return useFallback();
   const utterance = new SpeechSynthesisUtterance(content);
   utterance.voice = voice;
   utterance.lang = voice.lang;
   utterance.onend = () => {
    if (active?.utterance === utterance){active = undefined;onEnd?.()}
   };
   utterance.onerror = event => {
    if (active?.utterance !== utterance) return;
    active = undefined;
    if (event.error !== 'canceled' && event.error !== 'interrupted' && useFallback()==='unavailable') onError?.(event.error);
   };
   active = { engine, utterance };
   engine.speak(utterance);
   return 'queued';
  } catch {
   cancel();
   return useFallback();
  }
 }

 return { hasLocalVoice, speak, cancel };
}
