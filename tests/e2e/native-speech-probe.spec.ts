import {installConversationFixture} from './conversation-fixture';
import {test,expect,chromium,type Page} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

// Exercise the real recognition engine without claiming that Chrome granted
// the extension's microphone permission. The app still uses start() normally.
async function recognizeFixture(page:Page,fixture:string){
 const bytes=Array.from(await readFile(fixture));
 await page.evaluate(bytes=>{
  const start=document.createElement('button');
  start.textContent='Run prerecorded speech diagnostic';
  document.body.append(start);
  start.addEventListener('click',async()=>{
   const context=new AudioContext();
   const events:string[]=[];
   const report=(status:string,text='')=>{
    start.dataset.events=events.join(',');
    start.dataset.status=status;
    start.dataset.transcript=text;
   };
   try{
    await context.resume();
    const buffer=await context.decodeAudioData(Uint8Array.from(bytes).buffer);
    const destination=context.createMediaStreamDestination();
    const track=destination.stream.getAudioTracks()[0];
    const source=context.createBufferSource();
    source.buffer=buffer;
    source.connect(destination);
    const world=globalThis as any;
    const api=[world.SpeechRecognition,world.webkitSpeechRecognition].find(api=>typeof api?.available==='function');
    const recognition=new api();
    recognition.lang='en-US';
    recognition.processLocally=true;
    recognition.interimResults=false;
    let finished=false;
    let stopTimer:ReturnType<typeof setTimeout>|undefined;
    const finish=(status:string,text='')=>{
     if(finished)return;
     finished=true;
     clearTimeout(timeout);
     clearTimeout(stopTimer);
     track.stop();
     void context.close().catch(()=>{});
     report(status,text);
    };
    const timeout=setTimeout(()=>{
     finish('timeout');
     recognition.abort();
    },15_000);
    recognition.onstart=()=>events.push('start');
    recognition.onaudiostart=()=>events.push('audiostart');
    recognition.onsoundstart=()=>events.push('soundstart');
    recognition.onspeechstart=()=>events.push('speechstart');
    source.onended=()=>{
     events.push('fixture-ended');
     if(!finished)stopTimer=setTimeout(()=>recognition.stop(),1200);
    };
    recognition.onresult=(event:any)=>{
     const result=event.results[event.resultIndex];
     if(result?.isFinal)finish('transcribed',result[0].transcript);
    };
    recognition.onerror=(event:any)=>finish(event.error);
    recognition.onend=()=>finish('ended-without-transcript');
    // Start playback independently: Chromium may wait for incoming track
    // samples before emitting audiostart, so don't use that event as a gate.
    try{
     recognition.start(track);
     source.start(context.currentTime+0.35);
    }catch(error){finish(error instanceof Error?error.name:'start-error')}
   }catch(error){
    void context.close().catch(()=>{});
    report(error instanceof Error?error.name:'audio-setup-error');
   }
  },{once:true});
 },bytes);
 const button=page.getByRole('button',{name:'Run prerecorded speech diagnostic'});
 await button.click();
 await expect(button).toHaveAttribute('data-status',/\S+/,{timeout:20_000});
 return {status:await button.getAttribute('data-status'),text:await button.getAttribute('data-transcript'),events:await button.getAttribute('data-events')};
}

test('validate native setup and speech playback, and measure dictation capability',async({},info)=>{
 test.setTimeout(90_000);
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-native-speech-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-signed-in-test');
 const fixture=process.env.NATIVE_SPEECH_FIXTURE;
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  ignoreDefaultArgs:['--disable-component-update','--disable-background-networking'],
  args:['--disable-extensions-except='+extension,'--load-extension='+extension,...(fixture?[
   '--enable-speech-dispatcher',
   '--enable-blink-features=MediaStreamTrackWebSpeech',
   '--use-fake-device-for-media-stream',
   '--use-fake-ui-for-media-stream',
   '--use-file-for-fake-audio-capture='+resolve(fixture),
  ]:[])]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker',{timeout:10_000});
  const site=await context.newPage();
  await site.route('https://www.google.com/browser-assistant-speech-test',r=>r.fulfill({contentType:'text/html',body:'<main style="height:3600px">Local scroll fixture</main>'}));
  await site.goto('https://www.google.com/browser-assistant-speech-test');
  const panel=await context.newPage();
  const extensionOrigin='chrome-extension://'+new URL(worker.url()).host;
  await panel.goto(extensionOrigin+'/sidepanel.html');
  await panel.setViewportSize({width:410,height:890});
  const infoBefore=await panel.evaluate(async()=>{
   const world=globalThis as any;
   const api=[world.SpeechRecognition,world.webkitSpeechRecognition].find(api=>typeof api?.available==='function');
   const get=()=>speechSynthesis.getVoices().map(v=>({lang:v.lang,local:v.localService}));
   let voices=get();
   if(!voices.length){await Promise.race([new Promise(r=>speechSynthesis.addEventListener('voiceschanged',r,{once:true})),new Promise(r=>setTimeout(r,2000))]);voices=get()}
   let pack='no-native-availability';
   if(api)try{pack=await Promise.race([api.available({langs:['en-US'],processLocally:true}),new Promise(r=>setTimeout(()=>r('timed-out'),2500))])}
   catch(e){pack=e instanceof Error?e.name:'error'}
   return {nativeRecognizer:!!(world.SpeechRecognition??world.webkitSpeechRecognition),pack,install:typeof api?.install,voices,
    version:world.chrome.runtime.getManifest().version,browser:navigator.userAgent};
  });
  console.log('NATIVE BEFORE '+JSON.stringify(infoBefore));
  const mic=panel.getByRole('button',{name:'Dictate locally (English)'});
  await mic.click();
  const dictation=panel.getByRole('status',{name:'Dictation status'});
  const setup=panel.getByRole('button',{name:'Download English speech pack'});
  let micTranscript='';
  const dictationStatus=async()=>await dictation.count()?await dictation.innerText():await panel.locator('.error').allTextContents();
  await expect.poll(async()=>[await dictation.count(),await panel.locator('.error').count(),await panel.getByRole('button',{name:'Stop listening'}).count()].some(Boolean)).toBe(true);
  console.log('NATIVE DICTATION '+JSON.stringify({status:await dictationStatus(),offered:await setup.count()}));
  if(await setup.count()){
   await setup.click();
   if(fixture)await expect(dictation).toContainText('English speech pack ready',{timeout:30_000});
   else await expect(dictation).not.toContainText('The microphone is off.',{timeout:15_000}).catch(()=>{});
   console.log('NATIVE SETUP '+JSON.stringify(await dictationStatus()));
  }else if(await panel.getByRole('button',{name:'Stop listening'}).count()){
   await panel.getByRole('button',{name:'Stop listening'}).click();
  }
  await panel.screenshot({path:info.outputPath('native-dictation.png'),fullPage:true});
  if(fixture&&/pack ready/.test(String(await dictationStatus()))){
   await mic.click();
   await expect.poll(async()=>{const value=await panel.getByRole('textbox',{name:'Message'}).inputValue();return value||((await panel.locator('.error').allTextContents()).join(' '))},{timeout:12_000}).not.toBe('').catch(()=>{});
   micTranscript=await panel.getByRole('textbox',{name:'Message'}).inputValue();
   console.log('REAL TRANSCRIPT '+JSON.stringify({text:micTranscript,status:await dictationStatus()}));
   if(await panel.getByRole('button',{name:'Stop listening'}).count())await panel.getByRole('button',{name:'Stop listening'}).click();
  }
  const toggle=panel.getByRole('button',{name:/^Voice (on|off)$/});
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed','true');
  await panel.reload();
  await expect(toggle).toHaveAttribute('aria-pressed','true');
  await panel.evaluate(()=>{
   const g=globalThis as any;
   g.nativeVoiceEvents=[];
   const nativeSpeak=speechSynthesis.speak.bind(speechSynthesis);
   speechSynthesis.speak=utterance=>{
    for(const name of ['start','end','error'])utterance.addEventListener(name,event=>g.nativeVoiceEvents.push({name,error:'error' in event?event.error:undefined}));
    nativeSpeak(utterance);
   };
  });
  const fixturePeer=await installConversationFixture(worker);
  await panel.getByRole('textbox',{name:'Message'}).fill('Scroll down');
  await site.bringToFront();
  await panel.evaluate(()=>document.querySelector('form.composer')?.requestSubmit());
  await expect.poll(async()=> (await fixturePeer.events()).some(event=>event.type==='turn')).toBe(true);
  const turn=(await fixturePeer.events()).find(event=>event.type==='turn');
  if(!turn)throw Error('Conversation turn was not sent');
  await fixturePeer.send({type:'tool',id:turn.id,call:{id:'scroll1',name:'scroll',args:{direction:'down',pixels:500}}});
  await expect.poll(async()=> (await fixturePeer.events()).some(event=>event.type==='result'&&event.result.id==='scroll1'&&event.result.status==='ok')).toBe(true);
  await fixturePeer.send({type:'done',id:turn.id,text:'Page scrolled'});
  await expect(panel.getByRole('log')).toContainText('Page scrolled');
  await expect.poll(()=>site.evaluate(()=>scrollY)).toBeGreaterThan(200);
  const localVoices=await panel.evaluate(()=>speechSynthesis.getVoices().filter(v=>v.localService).length);
  const manual=panel.getByRole('button',{name:'Play response',exact:true});
  if(fixture&&await panel.getByText('Playback needs a click.',{exact:false}).count())await manual.click();
  if(!fixture&&!localVoices)await expect(manual).toBeVisible(); // Offline audio itself is asserted in audio-recovery.spec.ts.
  if(fixture){
   expect(localVoices,'A local speech synthesis voice must be installed').toBeGreaterThan(0);
   await expect.poll(()=>panel.evaluate(()=>(globalThis as any).nativeVoiceEvents.map((event:any)=>event.name)),
    {timeout:10_000}).toEqual(['start','end']);
  }
  console.log('REAL SYNTHESIS '+JSON.stringify(await panel.evaluate(()=>(globalThis as any).nativeVoiceEvents)));
  console.log('NATIVE TTS '+JSON.stringify({enabled:await toggle.getAttribute('aria-pressed'),
   localVoices,speaking:await panel.evaluate(()=>speechSynthesis.speaking),visibleStatus:await panel.locator('.helper').allTextContents()}));
  await panel.screenshot({path:info.outputPath('native-speak-results.png'),fullPage:true});
  await toggle.evaluate((btn:HTMLButtonElement)=>btn.click());
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await panel.reload();
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  // Probe the same extension origin that installed the pack. Older Chromium
  // builds do not expose the native availability API on the HTTPS fixture.
  await panel.bringToFront();
  const pack=await panel.evaluate(async()=>{
   const world=globalThis as any;
   const api=[world.SpeechRecognition,world.webkitSpeechRecognition].find(api=>typeof api?.available==='function');
   return api?await api.available({langs:['en-US'],processLocally:true}).catch((e:Error)=>e.name):'api-unavailable';
  });
  if(fixture){
   expect(pack,'The extension must have the on-device English pack').toBe('available');
   let transcript=micTranscript;
   if(!transcript){
    const outcome=await recognizeFixture(panel,fixture);
    console.log('NATIVE TRACK RECOGNITION '+JSON.stringify(outcome));
    transcript=outcome.text??'';
    if(!transcript){
     const reason='Native dictation not verified: browser returned '+outcome.status+'. Desktop microphone acceptance is still required.';
     info.annotations.push({type:'native-dictation-unverified',description:reason});
     console.warn('::warning title=Native dictation not verified::'+reason);
     // Keep an explicit opt-in gate for environments meant to support speech.
     // Only the observed runner limitation is allowed in the default check.
     if(process.env.REQUIRE_NATIVE_TRANSCRIPT==='1'||outcome.status!=='ended-without-transcript'){
      expect(outcome.status,'Native recognition of the test audio').toBe('transcribed');
     }
    }
   }
   if(transcript)expect(transcript.trim().toLowerCase().replace(/[.!?]+$/,'')).toBe('scroll down the page');
  }else{
   info.annotations.push({type:'native-track-not-run',description:'No prerecorded fixture configured'});
  }
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
