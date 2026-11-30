import {describe,it,expect,vi,afterEach} from 'vitest';
import {validateSuggestion, checkLocalDictation, installEnglishSpeechPack, startLocalDictation, MAX_DICTATION_MS} from './on-device';
describe('untrusted on-device proposals',()=>{
 it('accepts a single supported local command for user review',()=>expect(validateSuggestion(' Open YouTube ')).toBe('Open YouTube'));
 it('denies unsupported, batched, scripted and generic data-entry commands',()=>{
  for(const text of ['UNSUPPORTED','Scroll down\nOpen YouTube','fetch("https://example.com")','Type foo into search','Click submit','Go to https://example.com']){
   expect(validateSuggestion(text)).toBeNull();
  }
 });
});

describe('local microphone setup',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 it('distinguishes downloadable, downloading, unavailable and blocked support',async()=>{
  const available=vi.fn();
  class Speech{processLocally=false;static available=available; static install=vi.fn()}
  vi.stubGlobal('SpeechRecognition',Speech);
  available.mockResolvedValue('downloadable');
  expect(await checkLocalDictation()).toBe('downloadable');
  expect(available).toHaveBeenCalledWith({langs:['en-US'],processLocally:true});
  await expect(startLocalDictation(vi.fn(),vi.fn())).rejects.toMatchObject({status:'downloadable'});
  available.mockResolvedValue('downloading');
  expect(await checkLocalDictation()).toBe('downloading');
  available.mockResolvedValue('unavailable');
  expect(await checkLocalDictation()).toBe('unsupported');
  available.mockRejectedValue(new DOMException('Disallowed','NotAllowedError'));
  expect(await checkLocalDictation()).toBe('blocked');
 });
 it('requires a separate install click and sets processLocally before activating the mic',async()=>{
  const available=vi.fn().mockResolvedValue('downloadable'),install=vi.fn().mockResolvedValue(true), onEnd=vi.fn();
  const started=vi.fn();
  class Speech{
   static available=available;static install=install;
   processLocally=false;
   onerror:(value:{error:string})=>void=()=>{};
   start(){started(this.processLocally);this.onerror({error:'not-allowed'})}
   abort(){}
  }
  vi.stubGlobal('SpeechRecognition',Speech);
  expect(await installEnglishSpeechPack()).toBe(true);
  expect(install).toHaveBeenCalledWith({langs:['en-US'],processLocally:true});
  expect(started).not.toHaveBeenCalled();
  available.mockResolvedValue('available');
  await startLocalDictation(vi.fn(),onEnd);
  expect(started).toHaveBeenCalledExactlyOnceWith(true);
  expect(onEnd).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Microphone access wasn’t allowed'),'not-allowed');
 });
 it('streams the cumulative draft, stops at three minutes, and flushes final words',async()=>{
  vi.useFakeTimers();
  type Results=Array<Array<{transcript:string}>>;
  let selected:Speech|undefined;
  class Speech{
   static available(){return Promise.resolve('available')}
   processLocally=false;continuous=false;interimResults=false;
   onaudiostart:(()=>void)|null=null;
   onresult:((e:{results:Results})=>void)|null=null;
   onend:(()=>void)|null=null;
   stop=vi.fn(()=>{
    this.onresult?.({results:[[{transcript:'Scroll down'}],[{transcript:'then go back'}]]});
    this.onend?.();
   });
   start(){selected=this;this.onaudiostart?.()}
   abort=vi.fn();
  }
  vi.stubGlobal('SpeechRecognition',Speech);
  try{
   const onText=vi.fn(),onEnd=vi.fn(),onAudioStart=vi.fn();
   await startLocalDictation(onText,onEnd,{onAudioStart});
   expect(selected).toMatchObject({processLocally:true,continuous:true,interimResults:true});
   expect(onAudioStart).toHaveBeenCalledOnce();
   selected!.onresult?.({results:[[{transcript:'Scroll down'}],[{transcript:'then'}]]});
   expect(onText).toHaveBeenLastCalledWith('Scroll down then');
   await vi.advanceTimersByTimeAsync(MAX_DICTATION_MS-1);
   expect(selected!.stop).not.toHaveBeenCalled();
   await vi.advanceTimersByTimeAsync(1);
   expect(selected!.stop).toHaveBeenCalledOnce();
   expect(selected!.abort).not.toHaveBeenCalled();
   expect(onText).toHaveBeenLastCalledWith('Scroll down then go back');
   expect(onEnd).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Three-minute'),undefined);
  }finally{vi.useRealTimers()}
 });

});
