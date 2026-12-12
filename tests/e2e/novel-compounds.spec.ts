import {approveLink,approveSearch} from './review-destination';
import {chromium,expect,test as base} from '@playwright/test';
import type {BrowserContext,Page,Route,Worker} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

const sourceUrl='https://example.com/start';
const google='https://www.google.com/search';
const headings=['Introduction','Storage limits','Failure recovery'];
const paragraphs=[
 ['Read startup configuration before initialization.'],
 ['Each namespace allows ten entries.','Old entries expire after one hour.','EXCLUDED-THIRD-PARAGRAPH.'],
 ['Retain the previous checkpoint.','Retry transient errors only.','Report an exhausted retry budget.','Keep recovery settings local.'],
];
const sections='<main>'+headings.map((title,index)=>'<h2>'+title+'</h2>'+
 paragraphs[index].map(line=>'<p>'+line+'</p>').join('')).join('')+'</main>';

type Fixture={
 context:BrowserContext;worker:Worker;page:Page;panel:Page;visits:string[];tabId:number;
 route:(url:string|RegExp,body:string)=>Promise<void>;
 run:(command:string)=>Promise<void>; verified:(count:number)=>Promise<void>;partial:(count:number,required:number)=>Promise<void>;approve:(url:string)=>Promise<void>;
};
const test=base.extend<{browserFixture:Fixture}>({
 browserFixture:async({},use,info)=>{
  const directory=await mkdtemp(resolve(tmpdir(),'assistant-novel-compounds-'));
  const extension=resolve('apps/extension/.output/chrome-mv3-test');
  let context:BrowserContext|undefined;
  try{
   const browser=context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
    args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
   const worker=browser.serviceWorkers()[0]??await browser.waitForEvent('serviceworker');
   const visits:string[]=[];
   const route=(url:string|RegExp,body:string)=>browser.route(url,(r:Route)=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<!DOCTYPE html>'+body}));
   // All normal web requests are either fixture-backed or blocked.
   await browser.route(/^https?:\/\//,r=>r.abort());
   browser.on('request',request=>{
    if(request.isNavigationRequest()&&/^https?:\/\//.test(request.url()))visits.push(request.url());
   });
   await route(sourceUrl,'<main><h1>Eviction policies</h1><p>Cache eviction starts with the oldest unused entry.</p>'+
    '<h2>Retry budget</h2><p>Retry at most three times.</p></main>');
   const page=await browser.newPage();await page.goto(sourceUrl);
   const panel=await browser.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
   const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({url}))[0].id!,sourceUrl);
   await panel.evaluate(()=>{
    const state={cloud:0,localAttempts:0,local:[] as {instruction:string;excerpts:string[];count:number}[]};
    Object.assign(globalThis,{novelFixture:state});
    globalThis.fetch=async()=>{state.cloud++;throw Error('Unexpected external planner call')};
    Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
     create:async()=>({destroy(){},prompt:async(raw:string)=>{
      state.localAttempts++;
      const input=JSON.parse(raw);
      if(input.instruction!=='Summarize the visible document')throw Error('Unexpected local planner call');
      state.local.push(input);
      return JSON.stringify({points:input.excerpts.slice(0,input.count)});
     }})}});
   });
   let started=0;
   let sample:{outcome:'completed'|'partial';verifiedObjectives:number;requiredObjectives:number;taskResultMs:number}|undefined;
   const record=(outcome:'completed'|'partial',verifiedObjectives:number,requiredObjectives:number)=>{
    if(!started||sample)throw Error('Expected exactly one instrumented compound execution');
    sample={outcome,verifiedObjectives,requiredObjectives,taskResultMs:Math.round(performance.now()-started)};
   };
   const run=async(command:string)=>{
    await panel.getByRole('textbox',{name:'Command'}).fill(command);
    await page.bringToFront();started=performance.now();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   };
   const verified=async(count:number)=>{
    await expect(panel.locator('.task-outcome summary')).toHaveText('Outcome: completed ('+count+'/'+count+' verified)',{timeout:15000});
    expect(await panel.evaluate(()=>(globalThis as any).novelFixture.cloud)).toBe(0);
    record('completed',count,count);
   };
   const partial=async(count:number,required:number)=>{
    await expect(panel.locator('.task-outcome summary')).toHaveText('Outcome: partially completed ('+count+'/'+required+' verified)');
    record('partial',count,required);
   };
   const approve=async(url:string)=>{
    const review=panel.getByRole('region',{name:'Website access review'});
    await expect(review).toContainText(url);
    await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
   };
   await use({context:browser,worker,page,panel,visits,tabId,route,run,verified,partial,approve});
   const tags=info.tags.filter(tag=>/^@NC-(?:0[1-9]|1[012])$/.test(tag));
   if(tags.length===1&&sample)
    await info.attach('verified-novel-compound-v1',{contentType:'application/json',body:JSON.stringify({id:tags[0].slice(1),...sample})});
  }finally{await context?.close();await rm(directory,{recursive:true,force:true})}
 },
});

async function tabState(worker:Worker,tabId:number){
 return worker.evaluate(async id=>{
  const tab=await chrome.tabs.get(id);
  return {muted:tab.mutedInfo?.muted??false,zoom:await chrome.tabs.getZoom(id)};
 },tabId);
}

for(const row of [
 {tag:'@NC-01',command:'Find eviction policies within this document; then zoom in on this tab', count:2, evidence:'Eviction policies', muted:false, zoom:1.1},
 {tag:'@NC-02',command:'Find retry budget on this page; then mute this tab; then zoom out on this page', count:3, evidence:'Retry budget', muted:true, zoom:0.9},
] as const)test(row.command,{tag:row.tag},async({browserFixture:f})=>{
 const tabs=f.context.pages().length;
 await f.run(row.command);
 await f.verified(row.count);
 await expect(f.panel.locator('.result-message')).toContainText(row.evidence);
 const state=await tabState(f.worker,f.tabId);
 expect(state.muted).toBe(row.muted);
 expect(state.zoom).toBeCloseTo(row.zoom);
 expect(f.visits).toEqual([sourceUrl]);
 expect(f.context.pages()).toHaveLength(tabs);
});

test('Find the Storage limits heading and show the next two paragraphs; then reset the tab zoom',{tag:'@NC-03'},async({browserFixture:f})=>{
 await f.route(sourceUrl,sections);
 await f.page.reload();
 await f.worker.evaluate(async id=>{await chrome.tabs.setZoomSettings(id,{mode:'automatic',scope:'per-tab'});await chrome.tabs.setZoom(id,1.25)},f.tabId);
 await f.run('Find the Storage limits heading and show the next two paragraphs; then reset the tab zoom');
 await f.verified(2);
 const output=f.panel.locator('.result-message');
 for(const text of paragraphs[1].slice(0,2))await expect(output).toContainText(text);
 await expect(output).not.toContainText(paragraphs[1][2]);
 await expect(output).not.toContainText(paragraphs[2][0]);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:false,zoom:1});
 expect(await f.panel.evaluate(()=>(globalThis as any).novelFixture.local)).toEqual([]);
 expect(f.visits).toEqual([sourceUrl,sourceUrl]);
});

test('Summarize the third section in four points; then unmute this tab',{tag:'@NC-04'},async({browserFixture:f})=>{
 await f.route(sourceUrl,sections);
 await f.page.reload();
 await f.worker.evaluate(id=>chrome.tabs.update(id,{muted:true}),f.tabId);
 await f.run('Summarize the third section in four points; then unmute this tab');
 await f.verified(2);
 await expect(f.panel.locator('.result-message')).toContainText('4. '+paragraphs[2][3]);
 expect(await f.panel.evaluate(()=>(globalThis as any).novelFixture.local)).toEqual([
  {instruction:'Summarize the visible document',count:4,excerpts:paragraphs[2]},
 ]);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:false,zoom:1});
 expect(f.visits).toEqual([sourceUrl,sourceUrl]);
});

test('Search Google for Rust lifetime elision; then find Handbook on this page',{tag:'@NC-05'},async({browserFixture:f})=>{
 const search=google+'?q=Rust%20lifetime%20elision';
 await f.route(search,'<main><div id="search"><a href="https://example.org/handbook"><h3>Rust Handbook</h3></a></div><p>Handbook notes on lifetime elision.</p></main>');
 const tabs=f.context.pages().length;
 await f.run('Search Google for Rust lifetime elision; then find Handbook on this page');
 await approveSearch(f.panel,search);
 await f.verified(2);
 await expect(f.panel.locator('.result-message')).toContainText('Handbook');
 await expect(f.page).toHaveURL(search);
 expect(f.visits).toEqual([sourceUrl,search]);
 expect(f.context.pages()).toHaveLength(tabs);
});

test('Search Google for CSS anchor positioning; then list the first three results; then open the second result',{tag:'@NC-06'},async({browserFixture:f})=>{
 const search=google+'?q=CSS%20anchor%20positioning';
 const chosen='https://example.org/second';
 await f.route(search,'<main><div id="search">'+['first','second','third','fourth'].map(label=>
  '<a href="https://example.org/'+label+'"><h3>'+label+' CSS guide</h3></a>').join('')+'</div></main>');
 await f.route(chosen,'<main><h1>Selected CSS guide</h1></main>');
 const tabs=f.context.pages().length;
 await f.run('Search Google for CSS anchor positioning; then list the first three results; then open the second result');
 await approveSearch(f.panel,search);
 await approveLink(f.panel,chosen);
 await f.verified(3);
 await expect(f.page.getByRole('heading')).toHaveText('Selected CSS guide');
 const output=f.panel.locator('.result-message');
 await expect(output).toContainText('2. second CSS guide');
 await expect(output).toContainText('3. third CSS guide');
 await expect(output).not.toContainText('fourth CSS guide');
 expect(f.visits).toEqual([sourceUrl,search,chosen]);
 expect(f.context.pages()).toHaveLength(tabs);
});

test('Open GitHub in this tab; then find Changelog in this document; then zoom in',{tag:'@NC-07'},async({browserFixture:f})=>{
 const destination='https://github.com/';
 await f.route(destination,'<main><h1>Release Changelog</h1><p>Versioned notes for browser users.</p></main>');
 const tabs=f.context.pages().length;
 await f.run('Open GitHub in this tab; then find Changelog in this document; then zoom in');
 await expect(f.panel.getByRole('region',{name:'Website access review'})).toContainText(destination);
 expect(f.visits).toEqual([sourceUrl]);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:false,zoom:1});
 await f.approve(destination);
 await f.verified(3);
 await expect(f.panel.locator('.result-message')).toContainText('Release Changelog');
 const state=await tabState(f.worker,f.tabId);
 expect(state.muted).toBe(false);
 expect(state.zoom).toBeCloseTo(1.1);
 expect(f.visits).toEqual([sourceUrl,destination]);
 expect(f.context.pages()).toHaveLength(tabs);
});

test('Open a blank tab; then mute this tab; then zoom out',{tag:'@NC-08'},async({browserFixture:f})=>{
 const tabs=f.context.pages().length;
 await f.panel.evaluate(()=>{
  const state={zoomWrites:0};Object.assign(globalThis,{blankFixture:state});
  const setZoom=chrome.tabs.setZoom.bind(chrome.tabs);
  chrome.tabs.setZoom=async(id,zoom)=>{state.zoomWrites++;return setZoom(id,zoom)};
 });
 const newPage=f.context.waitForEvent('page');
 await f.run('Open a blank tab; then mute this tab; then zoom out');
 const opened=await newPage;
 await f.partial(2,3);
 await expect(f.panel.locator('.result-message')).toContainText('Select a regular HTTPS page before zooming.');
 expect(await f.panel.evaluate(()=>(globalThis as any).novelFixture.cloud)).toBe(0);
 expect(f.context.pages()).toHaveLength(tabs+1);
 expect(f.visits).toEqual([sourceUrl]);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:false,zoom:1});
 const active=await f.worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].id!);
 expect(active).not.toBe(f.tabId);
 expect(opened.url()).toMatch(/^(?:about:blank|chrome:\/\/new-?tab(?:-page)?\/?)$/);
 expect(await f.worker.evaluate(async id=>(await chrome.tabs.get(id)).mutedInfo?.muted,active)).toBe(true);
 expect(await f.panel.evaluate(()=>(globalThis as any).blankFixture.zoomWrites)).toBe(0);
});

test('Search YouTube for Berlin tram sounds; then play the second video; then find Credits on this page',{tag:'@NC-09'},async({browserFixture:f})=>{
 const origin='https://www.youtube.com';
 const search=origin+'/results?search_query=Berlin%20tram%20sounds';
 const target=origin+'/watch?v=lmnopqrstuv';
 await f.route(search,'<main><ytd-video-renderer><a id="video-title" href="/watch?v=abcdefghijk">First tram</a></ytd-video-renderer>'+
  '<ytd-video-renderer><a id="video-title" href="/watch?v=lmnopqrstuv">Second tram</a></ytd-video-renderer>'+
  '<ytd-video-renderer><a id="video-title" href="/watch?v=zyxwvutsrqp">Third tram</a></ytd-video-renderer></main>');
 await f.route(target,'<main><h1>Credits</h1><p>Recorded on the tram platform.</p>'+
  '<div id="movie_player"><video autoplay muted playsinline loop src="/fixture.wav"></video></div></main>');
 // A five-second PCM fixture. Chrome's actual media clock, not a stubbed
 // playback probe, is responsible for the verified playback result.
 const audio=Buffer.alloc(44+80_000);
 audio.write('RIFF',0);audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);
 audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);
 audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);
 audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);
 await f.context.route(origin+'/fixture.wav',r=>r.fulfill({contentType:'audio/wav',body:audio}));
 const tabs=f.context.pages().length;
 await f.run('Search YouTube for Berlin tram sounds; then play the second video; then find Credits on this page');
 await approveSearch(f.panel,search);
 const review=f.panel.getByRole('region',{name:'Media review'});
 await expect(review).toContainText('Second tram');
 expect(f.visits).toEqual([sourceUrl,search]);
 await review.getByRole('button',{name:'Play this video'}).evaluate((button:HTMLButtonElement)=>button.click());
 await f.verified(3);
 await expect(f.panel.locator('.result-message')).toContainText('Credits');
 await expect(f.page).toHaveURL(target);
 await expect.poll(()=>f.page.locator('video').evaluate((video:HTMLVideoElement)=>video.currentTime)).toBeGreaterThan(0);
 expect(f.visits).toEqual([sourceUrl,search,target]);
 expect(f.context.pages()).toHaveLength(tabs);
});

test('Search Google for SQLite covering indexes; then open the third result in a new tab; then summarize the second section in three points',{tag:'@NC-10'},async({browserFixture:f})=>{
 const search=google+'?q=SQLite%20covering%20indexes';
 const selected='https://example.org/index-guide';
 await f.route(search,'<main><div id="search"><a href="https://example.org/getting-started"><h3>First SQLite guide</h3></a>'+
  '<a href="https://example.org/reference"><h3>Second SQLite guide</h3></a><a href="'+selected+'"><h3>Third SQLite guide</h3></a></div></main>');
 const lines=['The covering index contains all required columns.','SQLite can read rows directly from this index.','No table lookup is necessary for this query.'];
 await f.route(selected,'<main><h2>Overview</h2><p>PRIVATE-UNRELATED-OVERVIEW</p><h2>Covering indexes</h2>'+
  lines.map(line=>'<p>'+line+'</p>').join('')+'<h2>Appendix</h2><p>UNRELATED-APPENDIX</p></main>');
 // Allow Playwright's route interception to attach to the real new tab
 // before directing it to the exact URL that the extension authorized.
 await f.panel.evaluate(selected=>{
  const state={} as {target?:string;release?:()=>void};Object.assign(globalThis,{thirdResultFixture:state});
  const create=chrome.tabs.create.bind(chrome.tabs);
  chrome.tabs.create=async options=>{
   if(options.url!==selected)return create(options);
   const tab=await create({...options,url:'about:blank'});
   return new Promise(resolve=>{
    state.target=options.url;
    state.release=()=>resolve(tab);
   });
  };
 },selected);
 const tabs=f.context.pages().length;
 const next=f.context.waitForEvent('page');
 await f.run('Search Google for SQLite covering indexes; then open the third result in a new tab; then summarize the second section in three points');
 await approveSearch(f.panel,search);
 await approveLink(f.panel,selected);
 const result=await next;
 await expect.poll(()=>f.panel.evaluate(()=>(globalThis as any).thirdResultFixture.target)).toBe(selected);
 await result.goto(selected);
 await f.panel.evaluate(()=>(globalThis as any).thirdResultFixture.release());
 await f.verified(3);
 await expect(f.panel.locator('.result-message')).toContainText('3. '+lines[2]);
 expect(await f.panel.evaluate(()=>(globalThis as any).novelFixture.local)).toEqual([
  {instruction:'Summarize the visible document',count:3,excerpts:lines},
 ]);
 await expect(f.page).toHaveURL(search);
 await expect(result).toHaveURL(selected);
 expect(f.visits).toEqual([sourceUrl,search,selected]);
 expect(f.context.pages()).toHaveLength(tabs+1);
});

test('Run task opens one reviewed tab, verifies two zoom increments on that tab, then mutes it',{tag:'@NC-11'},async({browserFixture:f})=>{
 const target='https://example.org/counted-setting';
 await f.route(target,'<main><h1>Counted settings destination</h1></main>');
 await f.worker.evaluate(()=>{
  const zooms:{tabId:number;from:number;to:number}[]=[];
  const visits:{tabId:number;url:string}[]=[];
  Object.assign(globalThis,{countedZoomLog:zooms,countedVisitLog:visits});
  // Extension-created tabs can commit their first request before Playwright
  // attaches a page target. Count completed Chrome navigations independently.
  chrome.tabs.onUpdated.addListener((tabId,change,tab)=>{
   if(change.status==='complete'&&tab.url?.startsWith('https://'))visits.push({tabId,url:tab.url});
  });
  chrome.tabs.onZoomChange.addListener(e=>zooms.push({tabId:e.tabId,from:Number(e.oldZoomFactor.toFixed(4)),to:Number(e.newZoomFactor.toFixed(4))}));
 });
 const before=f.context.pages().length;
 await f.run('First, open '+target+' in a new tab; Next, zoom in twice; Finally, mute this tab');
 await f.approve(target);
 await f.verified(4);
 const ids=await f.worker.evaluate(async url=>(await chrome.tabs.query({url})).map(tab=>tab.id!),target);
 expect(ids).toHaveLength(1);
 const [id]=ids;
 expect(await tabState(f.worker,id)).toEqual({muted:true,zoom:1.25});
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:false,zoom:1});
 await expect.poll(()=>f.worker.evaluate(id=>(globalThis as any).countedZoomLog.filter((entry:{tabId:number;to:number})=>entry.tabId===id&&entry.to>1),id))
  .toEqual([{tabId:id,from:1,to:1.1},{tabId:id,from:1.1,to:1.25}]);
 await expect.poll(()=>f.worker.evaluate(()=>(globalThis as any).countedVisitLog)).toEqual([{tabId:id,url:target}]);
 await expect(f.page).toHaveURL(sourceUrl);
 expect(f.context.pages()).toHaveLength(before+1);
});

test('on-device source segmentation composes a public search, a dependent page read and mute',async({browserFixture:f})=>{
 const search='Search Google for compiler design';
 const read='find Handbook on this page';
 const mute='mute this tab';
 const command=search+', once you’re done with that, '+read+'; then '+mute+'.';
 const url=google+'?q=compiler%20design';
 await f.route(url,'<main><h1>Compiler Handbook</h1><p>Start with an abstract syntax tree.</p></main>');
 await f.panel.evaluate(({search,read,mute,command})=>{
  const state={calls:0,wrongPlacement:true};
  Object.assign(globalThis,{effectReflowFixture:state});
  Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
   create:async()=>({destroy(){},prompt:async(raw:string)=>{
    const input=JSON.parse(raw);
    if(input.goal!==command||input.mode!=='objectives'||input.snapshot.selectors.length)throw Error('Unexpected model input');
    state.calls++;
    return JSON.stringify({decision:{version:1,objectives:[
     {id:'o1',capability:'catalog_search',source:search,dependsOn:[],args:{query:'compiler design',placement:state.wrongPlacement?'new':'current'}},
     {id:'o2',capability:'summarize_page',source:read,dependsOn:['o1'],args:{instruction:read}},
     {id:'o3',capability:'tab',source:mute,dependsOn:['o2'],args:{operation:'mute',count:1}},
    ]}});
   }})}});
 },{search,read,mute,command});
 const tabs=f.context.pages().length;
 await f.run(command);
 await expect(f.panel.locator('.result-message')).toContainText('No step ran.');
 expect(f.visits).toEqual([sourceUrl]);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:false,zoom:1});
 expect(f.context.pages()).toHaveLength(tabs);
 await f.panel.evaluate(()=>(globalThis as any).effectReflowFixture.wrongPlacement=false);
 await f.run(command);
 await approveSearch(f.panel,url);
 await f.verified(3);
 await expect(f.panel.locator('.result-message')).toContainText('Compiler Handbook');
 await expect(f.page).toHaveURL(url);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:true,zoom:1});
 expect(f.visits).toEqual([sourceUrl,url]);
 expect(f.context.pages()).toHaveLength(tabs);
 expect(await f.panel.evaluate(()=>(globalThis as any).effectReflowFixture.calls)).toBe(2);
});

test('on-device semantic interpretation consumes every authored numbered instruction before a browser effect',async({browserFixture:f})=>{
 const first='Search Google for compiler design';
 const second='Could you open the link listed at position two from this tab';
 const third='Mute this tab';
 const command='1. '+first+'\n2. '+second+'\n3. '+third;
 const search=google+'?q=compiler%20design',target='https://example.com/second';
 await f.route(search,'<main><div id="search"><a href="https://example.com/first"><h3>First result</h3></a><a href="'+target+'"><h3>Second result</h3></a></div></main>');
 await f.route(target,'<main><h1>Verified second result</h1></main>');
 await f.panel.evaluate(({first,second,third,command})=>{
  const state={calls:0,omit:true};Object.assign(globalThis,{structuredSequenceFixture:state});
  Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
   create:async()=>({destroy(){},prompt:async(raw:string)=>{
    const input=JSON.parse(raw);
    if(input.goal!==command||input.mode!=='objectives'||input.snapshot.selectors.length)throw Error('Unexpected model input');
    state.calls++;
    const objectives=[
     {id:'o1',capability:'catalog_search',dependsOn:[],source:first,args:{query:'compiler design',placement:'current'}},
     {id:'o2',capability:'open_link',dependsOn:['o1'],source:second,args:{selector:null,reference:second,placement:'current'}},
     {id:'o3',capability:'tab',dependsOn:['o2'],source:third,args:{operation:'mute',count:1}},
    ];
    return JSON.stringify({decision:{version:1,objectives:state.omit?objectives.slice(0,2):objectives}});
   }})}});
 },{first,second,third,command});
 const tabs=f.context.pages().length;
 await f.run(command);
 await expect(f.panel.locator('.result-message')).toContainText('No step ran.');
 expect(f.visits).toEqual([sourceUrl]);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:false,zoom:1});
 await f.panel.evaluate(()=>(globalThis as any).structuredSequenceFixture.omit=false);
 await f.run(command);
 await approveSearch(f.panel,search);
 await approveLink(f.panel,target);
 await f.verified(3);
 await expect(f.page).toHaveURL(target);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:true,zoom:1});
 expect(f.visits).toEqual([sourceUrl,search,target]);
 expect(f.context.pages()).toHaveLength(tabs);
 expect(await f.panel.evaluate(()=>(globalThis as any).structuredSequenceFixture.calls)).toBe(2);
});

test('approved unavailable-device cloud intent uses the same source-complete local binder',async({browserFixture:f})=>{
 const search='Search Google for compiler design';
 const read='find Handbook on this page';
 const mute='mute this tab';
 const command=search+', once you’re done with that, '+read+'; then '+mute+'.';
 const url=google+'?q=compiler%20design';
 await f.route(url,'<main><h1>Compiler Handbook</h1><p>Start with an abstract syntax tree.</p></main>');
 await f.panel.evaluate(({search,read,mute,command})=>{
  const state={calls:0,mutate:true,payloads:[] as unknown[]};
  Object.assign(globalThis,{cloudIntentFixture:state});
  Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
  globalThis.fetch=async(_resource,init)=>{
   const input=JSON.parse(String(init?.body));
   state.calls++;state.payloads.push(input);
   if(input.goal!==command||input.mode!=='objectives'||input.snapshot.selectors.length)throw Error('Unexpected cloud input');
   return new Response(JSON.stringify({decision:{version:1,objectives:[
    {id:'o1',capability:'catalog_search',source:search,dependsOn:[],args:{query:'compiler design',placement:state.mutate?'new':'current'}},
    {id:'o2',capability:'summarize_page',source:read,dependsOn:['o1'],args:{instruction:read}},
    {id:'o3',capability:'tab',source:mute,dependsOn:['o2'],args:{operation:'mute',count:1}},
   ]}}),{status:200,headers:{'Content-Type':'application/json'}});
  };
 },{search,read,mute,command});
 const tabs=f.context.pages().length;
 const review=f.panel.getByRole('region',{name:'Cloud intent review'});
 await f.run(command);
 await expect(review).toContainText(command);
 expect(await f.panel.evaluate(()=>(globalThis as any).cloudIntentFixture.calls)).toBe(0);
 await review.getByRole('button',{name:'Cancel'}).evaluate((b:HTMLButtonElement)=>b.click());
 await expect(f.panel.locator('.result-message')).toContainText('No step ran.');
 expect(await f.panel.evaluate(()=>(globalThis as any).cloudIntentFixture.calls)).toBe(0);
 expect(f.visits).toEqual([sourceUrl]);
 await f.run(command);
 await expect(review).toBeVisible();
 await review.getByRole('button',{name:'Send request once'}).evaluate((b:HTMLButtonElement)=>b.click());
 await expect(f.panel.locator('.result-message')).toContainText('No step ran.');
 expect(await f.panel.evaluate(()=>(globalThis as any).cloudIntentFixture.calls)).toBe(1);
 expect(f.visits).toEqual([sourceUrl]);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:false,zoom:1});
 await f.panel.evaluate(()=>(globalThis as any).cloudIntentFixture.mutate=false);
 await f.run(command);
 await expect(review).toBeVisible();
 await review.getByRole('button',{name:'Send request once'}).evaluate((b:HTMLButtonElement)=>b.click());
 await approveSearch(f.panel,url);
 await f.verified(3);
 await expect(f.panel.locator('.result-message')).toContainText('Compiler Handbook');
 expect(f.visits).toEqual([sourceUrl,url]);
 expect(await tabState(f.worker,f.tabId)).toEqual({muted:true,zoom:1});
 expect(f.context.pages()).toHaveLength(tabs);
 const payloads=await f.panel.evaluate(()=>(globalThis as any).cloudIntentFixture.payloads);
 expect(payloads).toHaveLength(2);
 for(const payload of payloads){
  expect(Object.keys(payload).sort()).toEqual(['goal','mode','snapshot','version']);
  expect(Object.keys(payload.snapshot).sort()).toEqual(['capabilities','selectors','surface']);
  expect(payload.goal).toBe(command);
  expect(payload.snapshot.selectors).toEqual([]);
 }
});

test('Run task switches to the exact previously allocated blank tab and blocks ineligible zoom',async({browserFixture:f})=>{
 await f.panel.evaluate(()=>{
  const c=chrome.tabs.create.bind(chrome.tabs),z=chrome.tabs.setZoom.bind(chrome.tabs);
  const state={created:[] as number[],zoom:[] as {id:number;zoom:number}[]};
  Object.assign(globalThis,{phase3TabFixture:state});
  chrome.tabs.create=(async(options:chrome.tabs.CreateProperties)=>{
   const tab=await c(options);state.created.push(tab.id!);return tab;
  }) as typeof chrome.tabs.create;
  chrome.tabs.setZoom=(async(id:number,zoom:number)=>{
   state.zoom.push({id,zoom});return z(id,zoom);
  }) as typeof chrome.tabs.setZoom;
 });
 const before=f.context.pages().length;
 await f.run('Open two new tabs, switch to the previous tab, and zoom in once.');
 await f.partial(3,4);
 await expect(f.panel.locator('.result-message')).toContainText('Select a regular HTTPS page before zooming.');
 expect(await f.panel.evaluate(()=>(globalThis as any).novelFixture.cloud)).toBe(0);
 expect(await f.panel.evaluate(()=>(globalThis as any).novelFixture.localAttempts)).toBe(0);
 const state=await f.panel.evaluate(()=>(globalThis as any).phase3TabFixture as {created:number[];zoom:{id:number;zoom:number}[]});
 expect(state.created).toHaveLength(2);
 expect(new Set(state.created).size).toBe(2);
 expect(state.zoom).toEqual([]);
 expect(await tabState(f.worker,state.created[0])).toEqual({muted:false,zoom:1});
 expect(await tabState(f.worker,state.created[1])).toEqual({muted:false,zoom:1});
 expect(await f.worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].id)).toBe(state.created[0]);
 expect(f.context.pages()).toHaveLength(before+2);
 expect(f.visits).toEqual([sourceUrl]);
});

test('Run task consumes a GitHub landing for mute, two zoom increments, and one previous-tab switch',async({browserFixture:f})=>{
 const target='https://github.com/';
 await f.route(target,'<main><h1>Phase 3 fixture</h1></main>');
 await f.panel.evaluate(()=>{
  const update=chrome.tabs.update.bind(chrome.tabs),zoom=chrome.tabs.setZoom.bind(chrome.tabs);
  const state={activations:[] as number[],mutes:[] as number[],zooms:[] as {tabId:number;factor:number}[]};
  Object.assign(globalThis,{phase3EffectFixture:state});
  chrome.tabs.update=(async(id:number,props:chrome.tabs.UpdateProperties)=>{
   if(props.active&&!props.url)state.activations.push(id);
   if(props.muted===true)state.mutes.push(id);
   return update(id,props);
  }) as typeof chrome.tabs.update;
  chrome.tabs.setZoom=(async(tabId:number,factor:number)=>{state.zooms.push({tabId,factor});return zoom(tabId,factor)}) as typeof chrome.tabs.setZoom;
 });
 const tabs=f.context.pages().length;
 await f.run('Open GitHub in a new tab, mute it, zoom in twice, then switch to the previous tab.');
 await f.approve(target);
 await f.verified(5);
 expect(await f.panel.evaluate(()=>(globalThis as any).novelFixture.localAttempts)).toBe(0);
 const verified=await f.worker.evaluate(async url=>{
  const tabs=(await chrome.tabs.query({currentWindow:true})).sort((a,b)=>a.index-b.index);
  const index=tabs.findIndex(t=>t.url===url);
  return {id:tabs[index]?.id,previous:tabs[(index+tabs.length-1)%tabs.length]?.id,active:tabs.find(t=>t.active)?.id};
 },target);
 expect(verified.id).toBeDefined();
 expect(verified.active).toBe(verified.previous);
 expect(await tabState(f.worker,verified.id!)).toEqual({muted:true,zoom:1.25});
 expect(await f.panel.evaluate(()=>(globalThis as any).phase3EffectFixture)).toEqual({
  activations:[verified.previous],mutes:[verified.id],
  zooms:[{tabId:verified.id,factor:1.1},{tabId:verified.id,factor:1.25}],
 });
 expect(f.context.pages()).toHaveLength(tabs+1);
});


test('lists five TypeScript decorator results and opens the fourth in a separate tab',{tag:'@NC-12'},async({browserFixture:f})=>{
 const search=google+'?q=TypeScript%20decorators';
 const selected='https://example.org/guide-4';
 await f.route(search,'<main><div id="search">'+Array.from({length:6},(_,index)=>
  '<a href="https://example.org/guide-'+(index+1)+'"><h3>Decorator guide '+(index+1)+'</h3></a>').join('')+'</div></main>');
 await f.route(selected,'<main><h1>Fourth decorator guide</h1></main>');
 await f.panel.evaluate(url=>{
  const create=chrome.tabs.create.bind(chrome.tabs);
  chrome.tabs.create=async options=>{
   if(options.url!==url)return create(options);
   const tab=await create({...options,url:'about:blank'});
   return new Promise(resolve=>Object.assign(globalThis,{releaseDecoratorGuide:()=>resolve(tab)}));
  };
 },selected);
 const initialTabs=f.context.pages().length;
 const opening=f.context.waitForEvent('page',{timeout:15000});
 await f.run('Search Google for TypeScript decorators; then show the first five results; then open the fourth one in a separate tab.');
 await approveSearch(f.panel,search);
 await approveLink(f.panel,selected);
 const opened=await opening;
 await expect.poll(()=>f.panel.evaluate(()=>typeof (globalThis as any).releaseDecoratorGuide)).toBe('function');
 await opened.goto(selected);
 await f.panel.evaluate(()=>(globalThis as any).releaseDecoratorGuide());
 await f.verified(3);
 const output=f.panel.locator('.result-message');
 await expect(output).toContainText('5. Decorator guide 5');
 await expect(output).not.toContainText('Decorator guide 6');
 await expect(f.page).toHaveURL(search);
 await expect(opened.getByRole('heading')).toHaveText('Fourth decorator guide');
 expect(f.context.pages()).toHaveLength(initialTabs+1);
 expect(f.visits).toEqual([sourceUrl,search,selected]);
});

test('a source-scoped conversational selection opens the authorized separate tab',async({browserFixture:f})=>{
 const query='TypeScript decorators';
 const search=google+'?q=TypeScript%20decorators';
 const selected='https://example.org/decorator-4';
 const first='Search Google for '+query;
 const second='Could you open the link listed at position four from this tab in a separate tab';
 await f.route(search,'<main><div id="search">'+Array.from({length:5},(_,index)=>
  '<a href="https://example.org/decorator-'+(index+1)+'"><h3>Decorator '+(index+1)+'</h3></a>').join('')+'</div></main>');
 await f.route(selected,'<main><h1>Fourth decorator</h1></main>');
 await f.panel.evaluate(({first,second,query,selected})=>{
  const state={calls:0,release:undefined as undefined|(()=>void)};
  Object.assign(globalThis,{compoundOrdinalFixture:state});
  Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
   create:async()=>({destroy(){},prompt:async(raw:string)=>{
    ++state.calls;
    if(JSON.parse(raw).mode!=='objectives')throw Error('Unexpected planner mode');
    return JSON.stringify({decision:{version:1,objectives:[
     {id:'o1',capability:'catalog_search',dependsOn:[],source:first,args:{query,placement:'current'}},
     {id:'o2',capability:'open_link',dependsOn:['o1'],source:second,args:{reference:'position four',placement:'new',selector:null}},
    ]}});
   }})}});
  const create=chrome.tabs.create.bind(chrome.tabs);
  chrome.tabs.create=async options=>{
   if(options.url!==selected)return create(options);
   const tab=await create({...options,url:'about:blank'});
   return new Promise(resolve=>{state.release=()=>resolve(tab)});
  }
 },{first,second,query,selected});
 const tabs=f.context.pages().length;
 const opening=f.context.waitForEvent('page');
 await f.run(first+'; then '+second+'.');
 await approveSearch(f.panel,search);
 await approveLink(f.panel,selected);
 const opened=await opening;
 await expect.poll(()=>f.panel.evaluate(()=>typeof (globalThis as any).compoundOrdinalFixture.release)).toBe('function');
 await opened.goto(selected);
 await f.panel.evaluate(()=>(globalThis as any).compoundOrdinalFixture.release());
 await f.verified(2);
 await expect(opened.getByRole('heading')).toHaveText('Fourth decorator');
 await expect(f.page).toHaveURL(search);
 expect(f.context.pages()).toHaveLength(tabs+1);
 expect(f.visits).toEqual([sourceUrl,search,selected]);
 expect(await f.panel.evaluate(()=>(globalThis as any).compoundOrdinalFixture.calls)).toBe(1);
});
