import type {BundledVoiceId,LocalSpeechFallback} from './result-speech';

type Exports={
 memory:WebAssembly.Memory;
 _initialize():void;
 voice_text():number;
 voice_synthesize():number;
 voice_samples():number;
 voice_rate():number;
 voice_release():void;
};

// Flite is compiled as a WASI reactor. It has no file, device, or network access.
const unavailable=()=>8; // WASI EBADF
export async function loadOfflineVoice(bytes:ArrayBuffer){
 const {instance}=await WebAssembly.instantiate(bytes,{wasi_snapshot_preview1:{
  fd_close:unavailable,fd_fdstat_get:unavailable,fd_prestat_get:unavailable,
  fd_prestat_dir_name:unavailable,fd_read:unavailable,fd_seek:unavailable,fd_write:unavailable,
  proc_exit:()=>{throw new Error('Offline synthesizer stopped')},
 }});
 const voice=instance.exports as unknown as Exports;
 voice._initialize();
 return (text:string)=>{
  const utf8=new TextEncoder().encode(text.replace(/\0/g,' '));
  if(!utf8.length||utf8.length>=8192)throw new Error('Invalid speech length');
  const input=new Uint8Array(voice.memory.buffer,voice.voice_text(),utf8.length+1);
  input.set(utf8);
  input[utf8.length]=0;
  try{
   const count=voice.voice_synthesize(),rate=voice.voice_rate();
   if(!Number.isInteger(rate)||rate<8000||rate>48000||count<=0||count>300*rate)throw new Error('Invalid synthesized audio');
   const pcm=new Int16Array(voice.memory.buffer,voice.voice_samples(),count);
   return {rate,samples:Float32Array.from(pcm, sample=>sample/32768)};
  }finally{voice.voice_release()}
 };
}

export function createBundledVoice():LocalSpeechFallback & {arm():void;dispose():void}{
 let context:AudioContext|undefined;
 let source:AudioBufferSourceNode|undefined;
 const engines=new Map<BundledVoiceId,ReturnType<typeof loadOfflineVoice>>();
 let ready:Promise<void>|undefined;
 let generation=0;
 function arm(){
  try{
   context??=new AudioContext();
   const audio=context;
   ready=audio.state==='running'?Promise.resolve():audio.resume().catch(()=>{});
  }catch{/* Report unsupported audio only if a result needs the fallback. */}
 }
 function cancel(){
  generation++;
  const old=source;
  source=undefined;
  if(old){old.onended=null;try{old.stop()}catch{}old.disconnect()}
 }
 function dispose(){
  cancel();
  if(context)void context.close().catch(()=>{});
  context=undefined;
  ready=undefined;
 }
 async function play(text:string,onError:(code:SpeechSynthesisErrorCode)=>void,voice:BundledVoiceId,onEnd?:()=>void){
  cancel();
  const turn=generation,audio=context;
  if(!audio){onError('not-allowed');return}
  try{
   // Don't wait forever on an autoplay-blocked resume().
   let timer:ReturnType<typeof setTimeout>|undefined;
   if(audio.state!=='running')try{
    await Promise.race([ready,new Promise<void>(resolve=>{timer=setTimeout(resolve,550)})]);
   }finally{clearTimeout(timer)}
   if(turn!==generation)return;
   if(audio.state!=='running'){onError('not-allowed');return}
   let engine=engines.get(voice);
   if(!engine){
    const asset=voice==='bundled:rms'?'assistant-voice-rms.wasm':'assistant-voice.wasm';
    engine=fetch(new URL('voice/'+asset,browser.runtime.getURL('/sidepanel.html')).href)
     .then(response=>{if(!response.ok)throw new Error('Offline voice asset missing');return response.arrayBuffer()})
     .then(loadOfflineVoice).catch(error=>{engines.delete(voice);throw error});
    engines.set(voice,engine);
   }
   const synth=await engine;
   if(turn!==generation)return;
   const {rate,samples}=synth(text);
   const buffer=audio.createBuffer(1,samples.length,rate);
   buffer.copyToChannel(samples,0);
   const next=audio.createBufferSource();
   next.buffer=buffer;
   source=next;
   next.connect(audio.destination);
   next.onended=()=>{if(source===next){source=undefined;next.disconnect();onEnd?.()}else next.disconnect()};
   next.start();
  }catch{
   if(turn===generation){cancel();onError('synthesis-failed')}
  }
 }
 return {arm,play:(text,onError,voice='bundled:slt',onEnd)=>void play(text,onError,voice,onEnd),cancel,dispose};
}
