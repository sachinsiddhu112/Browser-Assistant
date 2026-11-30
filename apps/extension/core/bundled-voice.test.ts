import {readFile} from 'node:fs/promises';
import {describe,expect,it,vi} from 'vitest';
import {loadOfflineVoice} from './bundled-voice';
import {createResultSpeech} from './result-speech';

describe('bundled English voice',()=>{
 it('produces real PCM from the packaged WebAssembly without an operating-system voice',async()=>{
  const bytes=await readFile(new URL('../public/voice/assistant-voice.wasm',import.meta.url));
  const synth=await loadOfflineVoice(Uint8Array.from(bytes).buffer);
  for(const text of ['Browser Assistant can read this.', 'Playback stays offline.']){
   const {rate,samples}=synth(text);
   expect(rate).toBe(16000);
   expect(samples.length).toBeGreaterThan(rate);
   expect(samples.some(sample=>Math.abs(sample)>.01)).toBe(true);
  }
 });
 it('generates a distinct offline waveform for each available voice',async()=>{
  const speak=async(name:string)=>{
   const file=await readFile(new URL('../public/voice/'+name,import.meta.url));
   return (await loadOfflineVoice(Uint8Array.from(file).buffer))('Preview this voice.').samples;
  };
  const [slt,rms]=await Promise.all([speak('assistant-voice.wasm'),speak('assistant-voice-rms.wasm')]);
  expect(rms.some(sample=>Math.abs(sample)>.01)).toBe(true);
  expect(rms.slice(0,8000)).not.toEqual(slt.slice(0,8000));
 });
 it('uses the offline fallback without selecting a remote browser voice',()=>{
  const onError=vi.fn(), fallback={play:vi.fn(),cancel:vi.fn()};
  const remote=vi.fn();
  vi.stubGlobal('speechSynthesis',{getVoices:()=>[{lang:'en-US',localService:false}],speak:remote});
  vi.stubGlobal('SpeechSynthesisUtterance',class{});
  try{
   const voice=createResultSpeech(fallback);
   expect(voice.speak('No upload.',{onError})).toBe('queued');
   expect(remote).not.toHaveBeenCalled();
   expect(fallback.play).toHaveBeenCalledWith('No upload.',expect.any(Function));
   voice.cancel();
   expect(fallback.cancel).toHaveBeenCalledTimes(2);
  }finally{vi.unstubAllGlobals()}
 });
});
