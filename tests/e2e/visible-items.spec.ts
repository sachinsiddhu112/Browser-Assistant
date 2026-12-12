import {approveLink,approveSearch} from './review-destination';
import {measureCommand} from './command-metrics';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('BA-20/25: resolves page items, searches YouTube without autoplay and verifies a reviewed video',async({},testInfo)=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-visible-items-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/catalog',r=>r.fulfill({contentType:'text/html',body:`
   <nav><a href="/home">Home</a></nav><main>
   <a href="/alpha"><h2>Alpha guide</h2></a>
   <a href="https://example.org/beta"><h2>Beta guide</h2></a><a href="/gamma"><h2>Gamma guide</h2></a>
   <a hidden href="/private">Hidden item</a>
   <a href="https://paypal.com/checkout">Pay now</a></main>`}));
  await context.route('https://example.com/ambiguous',r=>r.fulfill({contentType:'text/html',body:`<main>
   <section aria-label="Topic one"><a href="/alpha">Guide</a></section>
   <section aria-label="Topic two"><a href="/beta">Other guide</a></section></main>`}));
  const loads:string[]=[];
  // An audible, non-autoplay fixture for the browser-rejection path.
  const wav=Buffer.alloc(44+40_000*2);
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  for(let n=0;n<40_000;n++)wav.writeInt16LE(Math.round(80*Math.sin(n*.3456)),44+n*2);
  await context.route('https://example.org/beta',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Beta destination</h1></main>'}));
  await context.route('https://www.youtube.com/**',r=>{
   const url=new URL(r.request().url()),path=url.pathname;
   if(path==='/watch')loads.push(url.searchParams.get('v')??'');
   if(path==='/audible-fixture.wav')return r.fulfill({contentType:'audio/wav',body:wav});
   if(path==='/fixture.webm')return r.fulfill({contentType:'video/webm',body:Buffer.from(TEST_VIDEO,'base64')});
   if(path==='/watch'&&url.searchParams.get('v')==='lmnopqrstuv')return r.fulfill({
    contentType:'text/html',headers:{'Permissions-Policy':'autoplay=()'},
    body:'<main><div id="movie_player"><video preload="auto" src="/audible-fixture.wav"></video></div></main>',
   });
   const late=url.searchParams.get('search_query')==='late clips',gap=url.searchParams.get('search_query')==='unsafe gap';
   const fourth='<ytd-video-renderer style="display:block"><a id="video-title" href="/watch?v=44444444444">Fourth song</a></ytd-video-renderer>';
   const extra=late?'<div style="height:3200px"></div><div id="lazy"></div><script>addEventListener("scroll",function load(){if(!scrollY)return;document.querySelector("#lazy").innerHTML='+JSON.stringify(fourth)+';removeEventListener("scroll",load)})</script>':gap?fourth:'';
   const body=path==='/results'?`<!doctype html><main>
    <ytd-video-renderer><a id="video-title" href="/watch?v=abcdefghijk">First song</a></ytd-video-renderer>
    <ytd-video-renderer><a id="video-title" href="${gap?'https://example.org/not-a-video':'/watch?v=lmnopqrstuv'}">Second song</a></ytd-video-renderer>
    <ytd-video-renderer><a id="video-title" href="/watch?v=zyxwvutsrqp">Third song</a></ytd-video-renderer>
    <ytd-video-renderer hidden><a id="video-title" href="/watch?v=abcdefghij0">Invisible song</a></ytd-video-renderer>${extra}</main>`:
     '<main><h1>Playback details</h1><p>Playback details for this fixture.</p><div id="movie_player"><video autoplay muted playsinline src="/fixture.webm"></video></div></main>';
   return r.fulfill({contentType:'text/html',body});
  });
  const site=await context.newPage();
  await site.goto('https://example.com/catalog');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   chrome.permissions.request=async scope=>scope.origins?.join()==='https://example.org/*';
   const g=globalThis as any;g.itemRequests=[];g.autoplayDenials=0;
   const execute=chrome.scripting.executeScript.bind(chrome.scripting);
   chrome.scripting.executeScript=(async (injection:chrome.scripting.ScriptInjection)=>{
    if(injection.args?.[0]==='lmnopqrstuv'&&injection.args[1]===true){
     // Exercise the actual probe in Chrome's extension-isolated world, not
     // the page world. Native autoplay eligibility varies with user activation.
     const [stub]=await execute({target:injection.target,func:()=>{
      const video=document.querySelector<HTMLVideoElement>('#movie_player video');
      if(!video||video.readyState<2||!video.paused)return false;
      video.play=()=>Promise.reject(new DOMException('Fixture denied playback','NotAllowedError'));
      return true;
     }});
     if(stub?.result)g.autoplayDenials++;
    }
    return execute(injection);
   }) as typeof chrome.scripting.executeScript;
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url==='https://www.youtube.com/'){
     const tab=await create({...options,url:'about:blank'});
     return new Promise(resolve=>{g.releaseYouTube=()=>resolve(tab)});
    }
    if(options.url!=='https://example.com/gamma')return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{g.releaseGamma=()=>resolve(tab)});
   };
   globalThis.fetch=async(_input,init)=>{
    const body=JSON.parse(String(init?.body));g.itemRequests.push(body);
    if(body.mode!=='agent'||body.observation.text||body.observation.items?.some((item:Record<string,unknown>)=>item.title||item.url))
     throw Error('Page content reached the cloud');
    const {id,resolvedItem,items=[]}=body.observation;
    const goal=body.goal;
    if(goal.startsWith('Open YouTube')){
     return Response.json({decision:{kind:'youtube_search',text:'JavaScript event loop',placement:'new'}});
    }
    if(goal.startsWith('Search YouTube')){
     return Response.json({decision:body.history.length?{kind:'finish',status:'done',message:'YouTube search results opened'}:
      {kind:'youtube_search',text:'JavaScript closures',placement:'current'}});
    }
    const play=goal.startsWith('Play');
    if(play&&items.filter((i:{kind:string})=>i.kind==='video').length!==3)throw Error('Unexpected video catalog');
    if(play&&g.badPick==='skip')return Response.json({decision:{kind:'play_media',observation:id,element:items[1].id}});
    if(play&&g.badPick==='resolved'&&resolvedItem)return Response.json({decision:{kind:'play_media',observation:id,element:items[1].id}});
    if(resolvedItem)return Response.json({decision:play?{kind:'play_media',observation:id,element:resolvedItem}:
     {kind:'open_link',observation:id,element:resolvedItem,placement:'current'}});
    const position=['first','second','third'].find(value=>goal.includes(value));
    return Response.json({decision:{kind:'resolve_item',observation:id,referenceType:position?'position':'title',
     value:position??(goal.includes('hidden')?'hidden item':'Beta guide'),group:''}});
   };

  });
  const command=panel.getByRole('textbox',{name:'Command'});
  const run=async(value:string)=>{
   await command.fill(value);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const review=panel.getByRole('region',{name:'Media review'});
  const approve=()=>review.getByRole('button',{name:'Play this video'}).evaluate((button:HTMLButtonElement)=>button.click());
  for(const phrase of ['Open Beta guide','Open the second item in this tab']){
   await run(phrase);
   await approveLink(panel,'https://example.org/beta');
   await expect(site).toHaveURL('https://example.org/beta');
   await expect(panel.getByRole('status')).toContainText('Opened Beta guide');
   await expect(panel.getByRole('region',{name:'Website access review'})).toHaveCount(0);
   await site.goto('https://example.com/catalog');
  }
  const newTab=context.waitForEvent('page');
  await run('Open the third item in a new tab');
  await approveLink(panel,'https://example.com/gamma');
  const gamma=await newTab;
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).releaseGamma)).toBe('function');
  await gamma.route('https://example.com/gamma',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Gamma destination</h1></main>'}));
  await gamma.goto('https://example.com/gamma');
  await panel.evaluate(()=>(globalThis as any).releaseGamma());
  await expect(panel.getByRole('status')).toContainText('Opened Gamma guide in a new tab');
  await expect(site).toHaveURL('https://example.com/catalog');
  await gamma.close();
  await site.route('https://example.com/gamma',r=>r.fulfill({contentType:'text/html',body:'<main>Gamma verified</main>'}));
  await site.goto('https://example.com/ambiguous');
  const beforeNamed=await panel.evaluate(()=>(globalThis as any).itemRequests.length);
  await run('Could you open https://example.com/catalog in this tab; then would you open the link titled Gamma guide on this page please');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await approveLink(panel,'https://example.com/gamma');
  await expect(site).toHaveURL('https://example.com/gamma');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  expect(await panel.evaluate(()=>(globalThis as any).itemRequests.length)).toBe(beforeNamed);
  await site.goto('https://example.com/catalog');
  await run('Open the hidden item');
  await expect(panel.getByRole('status')).toContainText('Which visible item should I use? Give its title or position.');
  await expect(panel.getByRole('region',{name:'Website access review'})).toHaveCount(0);
  await panel.getByLabel('Planner clarification').getByRole('button',{name:'Cancel task'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(command).toBeEnabled();
  await expect(site).toHaveURL('https://example.com/catalog');
  await site.goto('https://example.com/ambiguous');
  await run('Open the first item');
  const choices=panel.getByRole('region',{name:'Choose a visible item'});
  await expect(choices).toContainText('Which title or section');
  await expect(site).toHaveURL('https://example.com/ambiguous');
  await site.route('https://example.com/alpha',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Alpha opened</h1></main>'}));
  await choices.getByRole('button',{name:/^Guide/}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://example.com/alpha');
  await expect(panel.getByRole('status')).toContainText('Opened Guide');
  await run('Search YouTube for JavaScript closures.');
  await approveSearch(panel,'https://www.youtube.com/results?search_query=JavaScript%20closures');
  await expect(panel.getByRole('status')).toContainText('YouTube search results opened');
  await expect(site).toHaveURL('https://www.youtube.com/results?search_query=JavaScript%20closures');
  expect(loads).toEqual([]);
  await expect(review).toHaveCount(0);
  for(const badPick of ['skip','resolved']){
   await panel.evaluate(value=>{(globalThis as any).badPick=value},badPick);
   await run('Play the third one');
   await expect(panel.getByRole('status')).toContainText('Nothing played');
   await expect(review).toHaveCount(0);
   expect(loads).toEqual([]);
  }
  await panel.evaluate(()=>{(globalThis as any).badPick=undefined});
  await run('Play the third one');
  await expect(review).toContainText('Third song');
  await expect(site).toHaveURL('https://www.youtube.com/results?search_query=JavaScript%20closures');
  await site.getByText('Third song',{exact:true}).evaluate(el=>el.setAttribute('href','/watch?v=hhhhhhhhhhh'));
  await approve();
  await expect(panel.getByRole('status')).toContainText('approved video changed');
  expect(loads).toEqual([]);
  await site.reload();
  await run('Play the third one');
  await expect(review).toContainText('Third song');
  await approve();
  await expect(site).toHaveURL('https://www.youtube.com/watch?v=zyxwvutsrqp');
  await expect(panel.getByRole('status')).toContainText('The video is playing muted',{timeout:12000});
  expect(loads).toEqual(['zyxwvutsrqp']);
  await site.goto('https://www.youtube.com/results?search_query=JavaScript%20closures');
  await run('Play the second one');
  await expect(review).toContainText('Second song');
  await approve();
  await expect(panel.getByRole('status')).toContainText('Chrome blocked autoplay',{timeout:12000});
  expect(loads).toEqual(['zyxwvutsrqp','lmnopqrstuv']);
  expect(await panel.evaluate(()=>(globalThis as any).autoplayDenials)).toBe(1);
  expect(await site.locator('video').evaluate(el=>({paused:(el as HTMLVideoElement).paused,muted:(el as HTMLVideoElement).muted}))).toEqual({paused:true,muted:false});
  const before=context.pages().length;
  const pendingTab=context.waitForEvent('page');
  const playbackMetrics=measureCommand(),beforeWatch=loads.length;
  await run('Open YouTube in a new tab, search for JavaScript event loop, and play the first video.');
  await panel.getByRole('region',{name:'Website access review'}).getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  const compound=await pendingTab;
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).releaseYouTube)).toBe('function');
  await compound.goto('https://www.youtube.com/');
  await panel.evaluate(()=>(globalThis as any).releaseYouTube());
  await approveSearch(panel,'https://www.youtube.com/results?search_query=JavaScript%20event%20loop');
  await expect(review).toContainText('First song');
  await expect(compound).toHaveURL('https://www.youtube.com/results?search_query=JavaScript%20event%20loop');
  expect(context.pages()).toHaveLength(before+1);
  await approve();
  await expect(compound).toHaveURL('https://www.youtube.com/watch?v=abcdefghijk');
  await expect(panel.getByRole('status')).toContainText('The video is playing muted',{timeout:12000});
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (3/3 verified)');
  expect(loads).toEqual(['zyxwvutsrqp','lmnopqrstuv','abcdefghijk']);
  await playbackMetrics(testInfo,'BA-05','completed',{verifiedObjectives:3,tabsCreated:context.pages().length-before,
   playbacksVerified:loads.length-beforeWatch});
  await site.goto('https://www.youtube.com/results?search_query=JavaScript%20closures');
  await run('Play the first video.');
  await expect(review).toContainText('First song');
  await approve();
  await expect(site).toHaveURL('https://www.youtube.com/watch?v=abcdefghijk');
  await expect(panel.getByRole('status')).toContainText('The video is playing muted',{timeout:12000});
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(loads).toEqual(['zyxwvutsrqp','lmnopqrstuv','abcdefghijk','abcdefghijk']);
  const plannerBefore=await panel.evaluate(()=>(globalThis as any).itemRequests.length);
  await run('Search YouTube for JavaScript closures; then play the first video; then find Playback details on this page; then zoom in on this tab');
  await approveSearch(panel,'https://www.youtube.com/results?search_query=JavaScript%20closures');
  await expect(review).toContainText('First song');
  expect(loads).toHaveLength(4);
  await approve();
  await expect(site).toHaveURL('https://www.youtube.com/watch?v=abcdefghijk');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (4/4 verified)');
  await expect.poll(()=>panel.evaluate(async()=>{
   const tab=(await chrome.tabs.query({url:'https://www.youtube.com/watch?v=abcdefghijk'})).find(t=>t.active);
   return tab?.id===undefined?0:chrome.tabs.getZoom(tab.id);
  })).toBeGreaterThan(1);
  await expect(panel.locator('.result-message')).toContainText('Matching rendered content on the current page');
  await expect(panel.locator('.result-message')).toContainText('Playback details');
  expect(loads).toEqual(['zyxwvutsrqp','lmnopqrstuv','abcdefghijk','abcdefghijk','abcdefghijk']);
  expect(await panel.evaluate(()=>(globalThis as any).itemRequests.length)).toBe(plannerBefore);
  const conversational=['Can you put on the fourth one from these video results?','Start playing the video in position four.','Play video number four.'];
  for(const goal of ['Play the fourth video','Cjheck current thab and play 4 vidoe',...conversational]){
   if(goal===conversational[0])await panel.evaluate(()=>{
    (globalThis as any).rankModelCreates=0;
    Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',create:async()=>{
     (globalThis as any).rankModelCreates++;throw Error('Explicit current rank should not use a model');
    }}});
   });
   await site.goto('https://www.youtube.com/results?search_query=late%20clips');
   await expect(site.getByText('Fourth song',{exact:true})).toHaveCount(0);
   expect(await site.evaluate(()=>(document.scrollingElement?.scrollHeight??0)-innerHeight-scrollY)).toBeGreaterThan(1000);
   const beforeWatch=loads.length;
   await run(goal);
   await expect(review).toContainText('Fourth song');
   expect(loads).toHaveLength(beforeWatch);
   await approve();
   await expect(site).toHaveURL('https://www.youtube.com/watch?v=44444444444');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
   expect(loads.slice(beforeWatch)).toEqual(['44444444444']);
   const attempts=await panel.evaluate(async()=>{
    const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
    return (await chrome.storage.session.get(key))[key].attempts;
   });
   const phases=attempts.filter((row:{operation:string})=>['media_navigation','play_media'].includes(row.operation));
   expect(phases).toMatchObject([
    {operation:'media_navigation',phase:'verified'},
    {operation:'play_media',phase:'verified',objectiveVerified:true},
   ]);
   expect(phases[0].objectiveVerified).toBeUndefined();
   expect(phases[0].actionId).toBeLessThan(phases[1].actionId);
  }
  expect(await panel.evaluate(()=>(globalThis as any).rankModelCreates)).toBe(0);
  await panel.evaluate(()=>Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}}));
  await site.goto('https://www.youtube.com/results?search_query=unsafe%20gap');
  const beforeGap=loads.length;
  await run('Play the second video');
  await expect(panel.getByRole('status')).toContainText('requested result could not be verified');
  await expect(review).toHaveCount(0);
  expect(loads).toHaveLength(beforeGap);
  await expect(site).toHaveURL('https://www.youtube.com/results?search_query=unsafe%20gap');
  expect(await panel.evaluate(()=>(globalThis as any).itemRequests.length)).toBe(plannerBefore);
  const sent=JSON.stringify(await panel.evaluate(()=>(globalThis as any).itemRequests));
  expect(sent).not.toContain('https://example.org/beta');
  expect(sent).not.toContain('Third song');
  expect(sent).not.toContain('Pay now');

 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

// A five-second 32×32 VP8 test clip generated from a solid color.
const TEST_VIDEO='GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAWCEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggVs7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAs4gAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIhZtkF/OMOEicgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QHc1lA4JCwgSC6gSCagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WIhZtkF/OMOEhnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjA1LjAwMDAwMDAwMAAfQ7Z1Q8PngQCjvYEAAIDQAgCdASogACAAAEcIhYWIhYSIAgICdaoD+AIIIQg9AP7/TRL//FhX8WFfxYV/8WFf/PzO7cX85gCjlYEAfQCxAQAFEKwAGAAYWC/0AAhwAKOVgQD6ALEBAAUQrAAYABhYL/QACHAAo5WBAXcAsQEABRCsABgAGFgv9AAIcACjlYEB9ACxAQAFEKwAGAAYWC/0AAhwAKOVgQJxALEBAAUQrAAYABhYL/QACHAAo5WBAu4AsQEABRCsABgAGFgv9AAIcACjlYEDawCxAQAFEBAUYABhYL/QACHAAKOVgQPoALEBAAUQrAAYABhYL/QACHAAo5WBBGUAsQEABRCsABgAGFgv9AAIcACjlYEE4gCxAQAFEKwAGAAYWC/0AAhwAKOVgQVfALEBAAUQrAAYABhYL/QACHAAo5WBBdwAsQEABRCsABgAGFgv9AAIcACjlYEGWQCxAQAFEKwAGAAYWC/0AAhwAKOVgQbWALEBAAUQrAAYABhYL/QACHAAo5WBB1MAsQEABRCsABgAGFgv9AAIcACjlYEH0ACxAQAFEKwAGAAYWC/0AAhwAKOVgQhNALEBAAUQrAAYABhYL/QACHAAo5WBCMoAsQEABRAQFGAAYWC/0AAhwACjlYEJRwCxAQAFEKwAGAAYWC/0AAhwAKOVgQnEALEBAAUQrAAYABhYL/QACHAAo5WBCkEAsQEABRCsABgAGFgv9AAIcACjlYEKvgCxAQAFEKwAGAAYWC/0AAhwAKOVgQs7ALEBAAUQrAAYABhYL/QACHAAo5WBC7gAsQEABRCsABgAGFgv9AAIcACjlYEMNQCxAQAFEKwAGAAYWC/0AAhwAKOVgQyyALEBAAUQrAAYABhYL/QACHAAo5WBDS8AsQEABRCsABgAGFgv9AAIcACjlYENrACxAQAFEKwAGAAYWC/0AAhwAKOVgQ4pALEBAAUQEBRgAGFgv9AAIcAAo5WBDqYAsQEABRCsABgAGFgv9AAIcACjlYEPIwCxAQAFEKwAGAAYWC/0AAhwAKOVgQ+gALEBAAUQrAAYABhYL/QACHAAo5WBEB0AsQEABRCsABgAGFgv9AAIcACjlYEQmgCxAQAFEKwAGAAYWC/0AAhwAKOVgREXALEBAAUQrAAYABhYL/QACHAAo5WBEZQAsQEABRCsABgAGFgv9AAIcACjlYESEQCxAQAFEKwAGAAYWC/0AAhwAKOVgRKOALEBAAUQrAAYABhYL/QACHAAo5WBEwsAsQEABRCsABgAGFgv9AAIcAAcU7trkbuPs4EAt4r3gQHxggGj8IED';

test('BA-38: identical visible titles require a choice without opening either guide',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-duplicate-title-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://example.com/catalog';
  await context.route(url,r=>r.fulfill({contentType:'text/html',body:'<main><article>'+
   '<a href="/alpha-one"><h3>Alpha Guide</h3></a><a href="/alpha-two"><h3>Alpha Guide</h3></a></article></main>'}));
  const page=await context.newPage();await page.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Duplicate titles require local choice, not inference')}});
  const count=context.pages().length;
  await panel.getByRole('textbox',{name:'Command'}).fill('Open the Alpha guide.');
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const choices=panel.getByRole('region',{name:'Choose a visible item'});
  await expect(choices.getByRole('button',{name:/Alpha Guide/i})).toHaveCount(2);
  await expect(choices).toContainText('/alpha-one');
  await expect(choices).toContainText('/alpha-two');
  await expect(page).toHaveURL(url);
  expect(context.pages()).toHaveLength(count);
  await choices.getByRole('button',{name:'Cancel'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page).toHaveURL(url);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('exact-title discovery reveals a rendered offscreen link and refuses offscreen duplicates',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-named-offscreen-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const navigations:string[]=[];
  await context.route('https://example.com/**',r=>{
   const path=new URL(r.request().url()).pathname;
   if(path==='/target'||path==='/other'){navigations.push(path);return r.fulfill({contentType:'text/html',body:'<main>Reached item</main>'})}
   return r.fulfill({contentType:'text/html',body:'<!doctype html><main><h1>Catalog</h1><a href="/ordinary">Ordinary item</a>'+
    (path==='/duplicate'?'<a href="/other">Advanced installation</a>':'')+
    '<div style="height:1600px"></div><a href="/target">Advanced installation</a><div style="height:1000px"></div></main>'});
  });
  const site=await context.newPage();await site.goto('https://example.com/catalog');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Exact title discovery must stay local')}});
  const run=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Open the link titled Advanced installation on this page');
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  expect(await site.getByText('Advanced installation').evaluate(el=>el.getBoundingClientRect().top>innerHeight)).toBe(true);
  await run();
  await approveLink(panel,'https://example.com/target');
  await expect(site).toHaveURL('https://example.com/target');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  const events=await panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key]?.attempts?.map((row:{operation:string;phase:string})=>[row.operation,row.phase]);
  });
  expect(events).toEqual(expect.arrayContaining([['scroll','verified'],['open_link','verified']]));
  await site.goto('https://example.com/duplicate');
  await run();
  await expect(panel.locator('.result-message')).toContainText('More than one item has that exact title');
  await panel.getByLabel('Planner clarification').getByRole('button',{name:'Cancel task'}).evaluate((button:HTMLButtonElement)=>button.click(),undefined,{timeout:5000});
  await expect(panel.getByRole('textbox',{name:'Command'})).toBeEnabled();
  await expect(site).toHaveURL('https://example.com/duplicate');
  expect(navigations).toEqual(['/target']);
  await site.goto('https://example.com/catalog');
  await panel.getByRole('textbox',{name:'Command'}).fill('Open the link about Advanced on this page');
  await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const approval=panel.getByRole('region',{name:'Website access review'});
  await expect(approval).toContainText('https://example.com/target');
  await expect(site).toHaveURL('https://example.com/catalog');
  await approval.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://example.com/target');
  expect(navigations).toEqual(['/target','/target']);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('the last video shown is selected from the verified four-item output, not the full catalog',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-last-video-shown-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const visits:string[]=[];
  await context.route('https://www.youtube.com/**',r=>{
   const url=new URL(r.request().url());
   if(url.pathname==='/fixture.webm')return r.fulfill({contentType:'video/webm',body:Buffer.from(TEST_VIDEO,'base64')});
   if(url.pathname==='/watch'){
    visits.push(url.searchParams.get('v')??'');
    return r.fulfill({contentType:'text/html',body:'<main><div id="movie_player"><video autoplay muted playsinline src="/fixture.webm"></video></div></main>'});
   }
   return r.fulfill({contentType:'text/html',body:'<main>'+[1,2,3,4,5].map(n=>
    '<ytd-video-renderer style="display:block"><a id="video-title" href="/watch?v='+String(n).repeat(11)+'">Demo video '+n+'</a></ytd-video-renderer>').join('')+'</main>'});
  });
  const site=await context.newPage();await site.goto('https://www.youtube.com/results?search_query=fixture');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('This verified local composition needs no planner')};
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Show the first four videos and play the last one shown');
  await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const review=panel.getByRole('region',{name:'Media review'});
  await expect(review).toContainText('Demo video 4');
  expect(visits).toEqual([]);
  await review.getByRole('button',{name:'Play this video'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://www.youtube.com/watch?v=44444444444');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)',{timeout:12000});
  expect(visits).toEqual(['44444444444']);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('Run task reviews one Load more click, preserves catalog ordering, and stops on drift',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-reviewed-load-more-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const navigations:string[]=[];
  await context.route('https://example.com/**',route=>{
   const path=new URL(route.request().url()).pathname;
   navigations.push(path);
   if(path==='/load-target')return route.fulfill({contentType:'text/html',body:'<main><h1>Target</h1></main>'});
   return route.fulfill({contentType:'text/html',body:
    '<!doctype html><main><h1>Catalog</h1><ul id="catalog"><li><a href="/original">Original route</a></li></ul>'+
    '<button type="button" aria-controls="catalog">Load more</button></main>'+
    '<script>window.clicks=0;const catalog=document.getElementById("catalog");document.querySelector("button").addEventListener("click",()=>{'+
    'window.clicks++;sessionStorage.setItem("load-clicks",String(window.clicks));'+
    (path==='/load-drift'?'catalog.firstElementChild.remove();':'')+
    'setTimeout(()=>{catalog.insertAdjacentHTML("beforeend",\'<li><a href="/load-target">Advanced installation</a></li>\')},120)})</script>'});
  });
  const site=await context.newPage();
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Unexpected provider')}});
  const review=panel.getByRole('region',{name:'Disclosure review'});
  async function run(path:string){
   await site.goto('https://example.com'+path);
   await panel.getByRole('textbox',{name:'Command'}).fill('Open the link titled Advanced installation on this page');
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(review).toContainText('Load more items');
   expect(await site.evaluate(()=>(window as any).clicks)).toBe(0);
   await expect(site).toHaveURL('https://example.com'+path);
  }
  await run('/load-catalog');
  await review.getByRole('button',{name:'Expand and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await approveLink(panel,'https://example.com/load-target');
  await expect(site).toHaveURL('https://example.com/load-target');
  expect(await site.evaluate(()=>sessionStorage.getItem('load-clicks'))).toBe('1');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  const ledger=()=>panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key]?.attempts;
  });
  const first=await ledger();
  expect(first.filter((row:{operation:string})=>row.operation==='expand')).toMatchObject([{phase:'verified'}]);
  expect(first.find((row:{operation:string})=>row.operation==='expand').objectiveVerified).toBeUndefined();
  expect(first.find((row:{operation:string})=>row.operation==='open_link').objectiveVerified).toBe(true);
  await run('/load-drift');
  await review.getByRole('button',{name:'Expand and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('was not repeated and nothing was opened');
  expect(await site.evaluate(()=>(window as any).clicks)).toBe(1);
  await expect(site).toHaveURL('https://example.com/load-drift');
  expect((await ledger()).find((row:{operation:string})=>row.operation==='expand').phase).toBe('uncertain');
  expect(navigations.filter(path=>path==='/load-target')).toHaveLength(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
