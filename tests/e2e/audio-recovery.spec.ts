import {stubAgentPlan} from './agent-fixtures';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

const extension=resolve('apps/extension/.output/chrome-mv3-test');
const args=['--disable-extensions-except='+extension,'--load-extension='+extension];

test('mic denial opens a permission tab and stops the test stream',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-microphone-'));
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:[...args,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='chrome-extension://'+new URL(worker.url()).host;
  const panel=await context.newPage();
  await panel.goto(origin+'/sidepanel.html');
  await panel.evaluate(()=>{
   class DeniedSpeech {
    static available(){return Promise.resolve('available')}
    processLocally=false;
    onerror?:(e:{error:string})=>void;
    onend?:()=>void;
    start(){
     if(!this.processLocally)throw Error('Dictation must be local');
     setTimeout(()=>{this.onerror?.({error:'not-allowed'});this.onend?.()},20);
    }
    abort(){this.onend?.()}
   }
   Object.defineProperty(globalThis,'SpeechRecognition',{configurable:true,value:DeniedSpeech});
  });
  await context.addInitScript(()=>{
   if(location.pathname!=='/microphone.html')return;
   const media=navigator.mediaDevices;
   const original=media.getUserMedia.bind(media);
   media.getUserMedia=async constraints=>{
    const stream=await original(constraints);
    (window as any).micTracks=stream.getAudioTracks();
    return stream;
   };
  });
  const tabPromise=context.waitForEvent('page');
  await panel.getByRole('button',{name:'Dictate locally (English)'}).click();
  await panel.getByRole('button',{name:'Open microphone setup'}).click();
  const setup=await tabPromise;
  await expect(setup).toHaveURL(origin+'/microphone.html');
  await expect(setup.getByRole('status')).toContainText('Microphone access is ready');
  expect(await setup.evaluate(()=>(window as any).micTracks.map((track:MediaStreamTrack)=>track.readyState))).toEqual(['ended']);
  const closed=setup.waitForEvent('close');
  await setup.getByRole('button',{name:'Return to Browser Assistant'}).click();
  await closed;
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('Speak results produces real offline audio without any Chrome voices',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-bundled-voice-'));
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<title>Local audio test</title><main><p>Offline result playback.</p></main>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'speechSynthesis',{configurable:true,value:{getVoices:()=>[],speak:()=>{throw Error('Native voices are unavailable')}}});
   const g=globalThis as any;
   g.voiceStarts=[];g.voiceStops=0;g.voiceFetches=[];
   const request=globalThis.fetch.bind(globalThis);
   globalThis.fetch=(input,init)=>{
    g.voiceFetches.push(String(input));
    if(!String(input).startsWith(location.origin+'/voice/'))throw Error('Speech must never send text over the network');
    return request(input,init);
   };
   const factory=AudioContext.prototype.createBufferSource;
   AudioContext.prototype.createBufferSource=function(){
    const source=factory.call(this);
    const start=source.start.bind(source),stop=source.stop.bind(source);
    source.start=()=>{
     g.voiceStarts.push({duration:source.buffer?.duration,nonSilent:source.buffer?.getChannelData(0).some(n=>Math.abs(n)>.01)});
     start();
    };
    source.stop=()=>{g.voiceStops++;stop()};
    return source;
   };
  });
  await stubAgentPlan(panel,{'Inspect page':[{kind:'finish',status:'done',message:'Observed offline result playback.'}]});
  await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'More tools'}).click();
  const toggler=panel.getByRole('button',{name:'Speak results'});
  await toggler.click();
  await panel.getByRole('textbox',{name:'Command'}).fill('Inspect page');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('Observed');
  await expect.poll(()=>panel.evaluate(()=>(window as any).voiceStarts)).toEqual([{duration:expect.any(Number),nonSilent:true}]);
  await panel.getByRole('button',{name:'Play result'}).click();
  await expect.poll(()=>panel.evaluate(()=>(window as any).voiceStarts.length)).toBe(2);
  expect(await panel.evaluate(()=>(window as any).voiceFetches)).toEqual([expect.stringMatching(/^chrome-extension:\/\/[^/]+\/voice\/assistant-voice\.wasm$/)]);
  const before=await panel.evaluate(()=>(window as any).voiceStops);
  await toggler.click();
  await expect(toggler).toHaveAttribute('aria-pressed','false');
  expect(await panel.evaluate(()=>(window as any).voiceStops)).toBeGreaterThan(before);
  const choice=panel.getByLabel('Voice',{exact:true});
  await choice.selectOption('bundled:rms');
  await panel.getByRole('button',{name:'Preview',exact:true}).click();
  await expect.poll(()=>panel.evaluate(()=>(window as any).voiceStarts.length)).toBe(3);
  expect(await panel.evaluate(()=>(window as any).voiceFetches.at(-1))).toMatch(/assistant-voice-rms\.wasm$/);
  await panel.reload();
  await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'More tools'}).click();
  await expect(choice).toHaveValue('bundled:rms');

 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
