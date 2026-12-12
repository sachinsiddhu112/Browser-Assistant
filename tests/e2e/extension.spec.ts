import {approveSearch} from './review-destination';
import {stubAgentPlan} from './agent-fixtures';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
test('extension local navigation and scrolling',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const id=new URL(worker.url()).host;
  const site=await context.newPage();
  await site.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',body:'<html><body style="height:5000px"><h1>Fixture</h1><input type="search" aria-label="Search"><input type="password" aria-label="Secret"></body></html>'}));
  await site.goto('https://example.com/');
  // Grant fixture-only host access via test manifest; no production permission changes.
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+id+'/sidepanel.html');
  await expect(panel.getByRole('heading',{name:'Browser Assistant'})).toBeVisible();
  // A standalone side panel tab is not the real Chrome side panel. Drive trusted
  // extension messages from it while keeping the fixture tab active.
  await site.bringToFront();
  const send=(type:string,extra:object={})=>panel.evaluate(async({type,extra})=>(globalThis as any).chrome.runtime.sendMessage({type,...extra}),{type,extra});
  expect((await send('SHOW_OVERLAY')).ok).toBe(true);
  await expect(site.locator('#browser-assistant-overlay')).toBeVisible();
  const readScrollSamples=()=>site.evaluate(()=>(globalThis as typeof globalThis & {fixtureScroll:number[]}).fixtureScroll);
  await site.emulateMedia({reducedMotion:'no-preference'});
  await site.evaluate(()=>{
   const state=globalThis as typeof globalThis & {fixtureScroll:number[]};
   state.fixtureScroll=[];
   document.addEventListener('scroll',()=>state.fixtureScroll.push(scrollY));
  });
  expect((await send('START',{command:'Scroll down'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.message).toBe('Page scrolled');
  const scrolled=await site.evaluate(()=>scrollY);
  expect(scrolled).toBeGreaterThan(0);
  expect((await readScrollSamples()).some(y=>y>0&&y<scrolled)).toBe(true);

  await site.emulateMedia({reducedMotion:'reduce'});
  await site.evaluate(()=>{(globalThis as typeof globalThis & {fixtureScroll:number[]}).fixtureScroll=[]});
  expect((await send('START',{command:'Page up'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.message).toBe('Page scrolled');
  await expect.poll(readScrollSamples).toEqual([0]);
  expect((await send('START',{command:'Page up'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.message).toBe('Already at the edge of the page');
  await panel.emulateMedia({reducedMotion:'reduce'});
  await expect(panel.locator('.result-message')).toHaveCSS('animation-name','none');
  await panel.emulateMedia({reducedMotion:'no-preference'});
  await expect(panel.locator('.result-message')).toHaveCSS('animation-name','assistant-appear');
  expect((await send('START',{command:'Inspect page'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.message).toContain('Observed 1 interactive elements');
  expect((await send('START',{command:'Type NestJS into search'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.phase).toBe('success');
  await expect(site.getByRole('searchbox')).toHaveValue('NestJS');
  await expect(site.locator('input[type=password]')).toHaveValue('');
  await context.route(/^https:\/\/www\.youtube\.com\//,route=>{
   const {pathname}=new URL(route.request().url());
   const body=pathname==='/results'?`<html><body>
   <ytd-video-renderer><a id="video-title" href="/watch?v=abcdefghijk">First song</a></ytd-video-renderer>
   <ytd-video-renderer><a id="video-title" href="/watch?v=lmnopqrstuv">Second song</a></ytd-video-renderer>
   <ytd-video-renderer hidden><a id="video-title" href="/watch?v=zyxwvutsrqp">Hidden song</a></ytd-video-renderer>
   <ytd-video-renderer><a id="video-title" href="https://attacker.invalid/watch?v=zyxwvutsrqp">Off-site song</a></ytd-video-renderer>
  </body></html>`:pathname==='/watch'?'<h1>Video fixture</h1>':'<h1>YouTube fixture</h1>';
   return route.fulfill({contentType:'text/html',body});
  });
  expect((await send('START',{command:'Open YouTube'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.phase).toBe('success');
  await expect(site).toHaveURL('https://www.youtube.com/');
  await worker.evaluate(()=>{
   (globalThis as any).blindHistoryCalls=0;
   chrome.tabs.goBack=async()=>{(globalThis as any).blindHistoryCalls++;throw Error('Unknown history must not be traversed')};
  });
  expect((await send('START',{command:'Go back'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.phase).toBe('success');
  await expect(site).toHaveURL('https://example.com/');
  expect((await send('START',{command:'Open YouTube'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.phase).toBe('success');
  await site.reload();
  expect((await send('START',{command:'Go back'})).ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.message).toContain('Use Chrome’s Back button instead');
  await expect(site).toHaveURL('https://www.youtube.com/');
  expect(await worker.evaluate(()=>(globalThis as any).blindHistoryCalls)).toBe(0);
  const started=await send('START',{command:'Play Example on YouTube'});
  expect(started.ok).toBe(true);
  await expect.poll(async()=> (await send('GET_STATE')).session?.phase).toBe('waiting-confirmation');
  await expect(site).toHaveURL('https://www.youtube.com/results?search_query=Example');
  await expect(panel.getByRole('button',{name:'First song'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Second song'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Hidden song'})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Off-site song'})).toHaveCount(0);
  expect((await send('PLAY_VIDEO',{sessionId:started.session.id,videoId:'zyxwvutsrqp'})).ok).toBe(false);
  await site.bringToFront();
  expect((await send('PLAY_VIDEO',{sessionId:started.session.id,videoId:'lmnopqrstuv'})).ok).toBe(true);
  await expect(site).toHaveURL('https://www.youtube.com/watch?v=lmnopqrstuv');
  await expect.poll(async()=> (await send('GET_STATE')).session?.message,{timeout:15000}).toContain('playback was not verified');

  const stopped=await send('START',{command:'Play Example on YouTube'});
  await expect.poll(async()=> (await send('GET_STATE')).session?.phase).toBe('waiting-confirmation');
  expect((await send('STOP')).session.phase).toBe('cancelled');
  expect((await send('PLAY_VIDEO',{sessionId:stopped.session.id,videoId:'abcdefghijk'})).ok).toBe(false);
  await expect(site).toHaveURL('https://www.youtube.com/results?search_query=Example');
  await panel.reload();
  await expect(panel.getByRole('status')).toContainText('Stopped');
  // The trusted background START entrypoint must not replay a tab creation
  // when Chrome creates the tab and then loses the result message.
  await worker.evaluate(()=>{
   const create=chrome.tabs.create.bind(chrome.tabs);
   (globalThis as any).lostCreateCalls=0;
   chrome.tabs.create=(async (options:any)=>{
    (globalThis as any).lostCreateCalls++;
    await create(options);
    throw new Error('fixture dropped Chrome tab creation response');
   }) as typeof chrome.tabs.create;
  });
  const count=context.pages().length;
  await site.bringToFront();
  const lost=await send('START',{command:'Open a new tab'});
  expect(lost.ok).toBe(true);
  await expect.poll(async()=>(await send('GET_STATE')).session?.message).toContain('Nothing was replayed');
  // Chrome can report the dispatch outcome before Playwright attaches the
  // just-created tab target. Wait for the very same exact effect count.
  await expect.poll(()=>context.pages().length).toBe(count+1);
  const evidence=await worker.evaluate(async()=>{
   const all=await chrome.storage.session.get(null);
   return {calls:(globalThis as any).lostCreateCalls,
    receipts:Object.entries(all).filter(([key])=>key.startsWith('assistant.dispatch.attempts.router.')).map(([,value])=>value)};
  });
  expect(evidence.calls).toBe(1);
  expect(evidence.receipts).toContainEqual(expect.objectContaining({taskId:lost.session.id,attempts:[
   expect.objectContaining({operation:'router_tab_new',phase:'uncertain'}),
  ]}));

  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw new Error('The local command must not call a planner')}});
  await panel.evaluate(()=>{
   const g=globalThis as any, create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(!options.url||!/^https:\/\/(?:www\.)?youtube\.com\/$/.test(options.url))return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{g.pendingVideo={url:options.url,release:()=>resolve(tab)}});
   };
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const {goal,history,candidates}=JSON.parse(raw);
     const finish=(message:string)=>({kind:'finish',status:'done',message});
     const decision=goal.startsWith('Move me farther down')?(history.length?finish('Page scrolled'):{kind:'scroll',direction:'down'}):
      goal.startsWith('Does this page')?{kind:'ask',message:'Which YouTube link should I look for?'}:
      history.some((h:{kind:string})=>h.kind==='navigate')?finish('Opened YouTube in a new tab.'):
      candidates.length?{kind:'navigate',candidate:candidates[0].id}:{kind:'resolve',name:'YouTube',placement:'new'};
     return JSON.stringify({decision});
    }}),
   }});
  });
  const run=async(command:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const openVideoPage=async(command:string)=>{
   await run(command);
   const review=panel.getByRole('region',{name:'Website access review'});
   await expect(review).toContainText(/youtube.com/);
   const opening=context.waitForEvent('page');
   await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
   const opened=await opening;
   const url=()=>panel.evaluate(()=>(globalThis as any).pendingVideo?.url);
   await expect.poll(url).toMatch(/youtube.com/);
   await opened.route(/^https:\/\/(?:www\.)?youtube\.com\//,route=>route.fulfill({contentType:'text/html',body:'<main><h1>YouTube fixture</h1></main>'}));
   await opened.goto(await url());
   await panel.evaluate(()=>(globalThis as any).pendingVideo.release());
   await expect(panel.getByRole('status')).toContainText('in a new tab');
   return opened;
  };
  const opened=await openVideoPage('open youtub in new tab using youtube.com');
  await expect(site).toHaveURL('https://www.youtube.com/results?search_query=Example');
  await opened.close();
  await site.goto('https://example.com/');
  await run('Move me farther down this page');
  await expect(panel.getByRole('status')).toContainText('Page scrolled');
  expect(await site.evaluate(()=>scrollY)).toBeGreaterThan(0);
  const originalTabCount=context.pages().length;
  await run('Does this page contain a link to YouTube?');
  await expect(panel.getByRole('status')).toContainText('Waiting for your reply');
  expect(context.pages()).toHaveLength(originalTabCount);
  await panel.getByRole('button',{name:'Cancel task'}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(panel.getByRole('button',{name:'Run task'})).toBeEnabled();
  const semantic=await openVideoPage('Could you pop YouTube into its own tab?');
  await expect(semantic).toHaveURL('https://www.youtube.com/');
  await expect(site).toHaveURL('https://example.com/');

 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('free-form goal chooses next steps from the real browser, and drafts without typing',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-guided-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const id=new URL(worker.url()).host;
  const site=await context.newPage();
  await site.route('https://example.com/**',route=>route.request().url().endsWith('/details')?route.fulfill({contentType:'text/html',body:'<main><h1>Role details page</h1><details><summary>Benefits</summary><p>Training budget is available.</p></details></main>'}):route.fulfill({contentType:'text/html',body:`<!doctype html><main>
   <h1>Apply to the workspace</h1>
   <p>Scroll down for the application deadline.</p>
   <div style="height:720px"></div>
   <p>Applications close on Friday.</p>
   <label>Full name <input type="text"></label><a href="/details">Role details</a><a href="https://external.invalid/details">Off-site details</a>
   <label hidden>Password <input type="password" value="fixture-only-never-read"></label>
   <div style="height:600px"></div>
  </main>`}));
  await site.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+id+'/sidepanel.html');
  await panel.evaluate(()=>{
   globalThis.fetch=async()=>{throw new Error('A ready local model must not call online fallback')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async()=>({
     prompt:async (input:string)=>{
      const {goal,observation,history}=JSON.parse(input);
      const element=(kind:string,label?:string)=>observation.elements.find((e:{label:string;kind:string})=>e.kind===kind&&(!label||e.label===label));
      const finish=(message:string)=>({kind:'finish',status:'done',message});
      if(input.includes('fixture-only-never-read')||observation.elements.some((e:{label:string})=>e.label==='Password'))throw Error('Sensitive field leaked');
      let decision;
      if(goal.includes('details')){
       if(element('link','Off-site details'))throw Error('Unexpected off-site link');
       if(observation.text.includes('Training budget is available.'))decision=finish('Verified: training budget is available.');
       else if(observation.text.includes('Role details page'))decision={kind:'expand',element:element('disclosure').id,observation:observation.id};
       else decision=observation.resolvedItem?{kind:'open_link',element:observation.resolvedItem,observation:observation.id,placement:'current'}:
        {kind:'resolve_item',observation:observation.id,referenceType:'title',value:'role details',group:''};
      }else if(/name/i.test(goal)){
       decision=history.length?finish('Draft entered.'): {kind:'draft',element:element('editable','Full name').id,observation:observation.id,text:'Sachin'};
      }else if(observation.text.includes('Applications close on Friday.')){
       if(history.length!==1||history[0].kind!=='scroll')throw Error('Expected one prior scroll');
       decision=finish('Applications close on Friday.');
      }else decision={kind:'scroll',direction:'down'};
      return JSON.stringify({decision});
     },
     destroy:()=>{},
    }),
   }});
  });
  const run=async(text:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(text);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('Could you find the deadline further down this page?');
  await expect(panel.getByRole('status')).toContainText('Applications close on Friday.');
  expect(await site.evaluate(()=>scrollY)).toBeGreaterThan(0);
  const draft=panel.getByRole('region',{name:'Review browser draft'});
  const decide=async(label:string)=>{
   await site.bringToFront();
   await panel.getByRole('button',{name:label,exact:true}).evaluate((button:HTMLButtonElement)=>button.click());
  };
  await run('Could you draft my name as Sachin?');
  await expect(draft.getByRole('textbox',{name:'Draft text'})).toHaveValue('Sachin');
  await expect(site.getByRole('textbox',{name:'Full name'})).toHaveValue('');
  await expect(site.locator('input[type=password]')).toHaveValue('fixture-only-never-read');
  await draft.getByRole('textbox',{name:'Draft text'}).fill('Sachin Siddhu');
  await expect(site.getByRole('textbox',{name:'Full name'})).toHaveValue('');
  await decide('Enter draft');
  await expect(site.getByRole('textbox',{name:'Full name'})).toHaveValue('Sachin Siddhu');
  await expect(panel.getByRole('status')).toContainText('Draft verified, not sent');
  await site.getByRole('textbox',{name:'Full name'}).fill('');

  await run('Could you draft my name as Sachin?');
  await expect(draft.getByRole('textbox',{name:'Draft text'})).toHaveValue('Sachin');
  await site.getByRole('textbox',{name:'Full name'}).evaluate(e=>e.replaceWith(e.cloneNode()));
  await decide('Enter draft');
  await expect(panel.getByRole('status')).toContainText('The editable field changed');
  await expect(site.getByRole('textbox',{name:'Full name'})).toHaveValue('');

  await run('Fill "Full name" with "Sachin"');
  await expect(draft.getByRole('textbox',{name:'Draft text'})).toHaveValue('Sachin');
  await expect(site.getByRole('textbox',{name:'Full name'})).toHaveValue('');
  await decide('Enter draft');
  await expect(site.getByRole('textbox',{name:'Full name'})).toHaveValue('Sachin');
  await expect(panel.getByRole('status')).toContainText('Draft verified, not sent');
  await expect(site.locator('input[type=password]')).toHaveValue('fixture-only-never-read');

  await run('Could you open the role details and check the role details for the training budget?');
  await expect(panel.getByRole('region',{name:'Website access review'})).toContainText('https://example.com/details');
  await expect(site).toHaveURL('https://example.com/');
  await decide('Open and continue');
  await expect(site).toHaveURL('https://example.com/details');
  await expect(panel.getByRole('region',{name:'Disclosure review'})).toContainText('Benefits');
  await expect(site.locator('details')).not.toHaveAttribute('open','');
  await decide('Expand and continue');
  await expect(site.locator('details')).toHaveAttribute('open','');
  await expect(panel.getByRole('status')).toContainText('Verified: training budget is available.');

 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('one Run task click uses automatic fallback and retains link review',async({},testInfo)=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-fallback-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const site=await context.newPage();
  await site.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',body:route.request().url().endsWith('/guide')
   ?'<main><h1>Public guide fixture</h1></main>'
   :'<!doctype html><main style="height:4500px"><h1>Public fixture</h1><a href="/guide">Guide</a><label>Private fixture label <input value="test-only-private-value"></label></main>'}));
  await site.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const globals=globalThis as any;
   globals.fixtureCalls=[];
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'downloadable',
    create:async()=>{throw new Error('A downloadable model must not be started automatically')},
   }});
   // The cloud endpoint uses only the declared backend host; no runtime prompt is needed.
   globals.chrome.permissions.request=async()=>{throw new Error('Run must not request an online host permission')};
   globalThis.fetch=async (input,init)=>{
    const body=JSON.parse(String(init?.body));
    globals.fixtureCalls.push({url:String(input),body,authorization:new Headers(init?.headers).get('Authorization')});
    if(body.mode!=='agent'||body.observation.text||body.previous)throw Error('Expected minimized unified agent context');
    const history=body.history;
    let decision;
    if(body.goal==='Scroll down')decision=history.length?{kind:'finish',status:'done',message:'Page scrolled'}:{kind:'scroll',direction:'down'};
    else if(body.goal.includes('guide'))decision=history.some((h:any)=>h.kind==='open_link')?
     {kind:'finish',status:'partial',message:'Opened the guide; page text stays local.'}:
     body.observation.resolvedItem?{kind:'open_link',observation:body.observation.id,element:body.observation.resolvedItem,placement:'current'}:
     {kind:'resolve_item',observation:body.observation.id,referenceType:'title',value:'guide',group:''};
    else decision={kind:'finish',status:'partial',message:'Page text stays local.'};
    return Response.json({decision});
   };
  });
  await panel.setViewportSize({width:340,height:900});
  await expect(panel.getByRole('heading',{name:'Task result'})).toBeVisible();
  await expect(panel.getByLabel('Planner origin')).toBeHidden();
  await panel.screenshot({path:testInfo.outputPath('side-panel.png'),fullPage:true});
  await expect(panel.getByLabel('Private planner access token')).toHaveCount(0);
  const command=panel.getByRole('textbox',{name:'Command'});
  await site.bringToFront();
  const submit=()=>panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const calls=()=>panel.evaluate(()=>(globalThis as any).fixtureCalls);
  await expect(panel.getByRole('complementary',{name:'Privacy note'})).toContainText('not page text or form values');
  await panel.getByRole('button',{name:'Hide privacy note'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.getByRole('complementary',{name:'Privacy note'})).toBeHidden();
  expect(await calls()).toEqual([]);
  await command.fill('Scroll down');
  await expect(command).toHaveValue('Scroll down');
  await submit();
  await expect(panel.getByRole('status')).toContainText('Page scrolled');
  expect(await site.evaluate(()=>scrollY)).toBeGreaterThan(0);
  expect(await calls()).toHaveLength(2);
  await site.evaluate(()=>window.scrollTo(0,0));
  await command.fill('Tell me about the visible fixture.');
  await submit();
  await expect(panel.getByRole('status')).toContainText('Page text stays local.');
  const requests=await calls();
  expect(requests).toHaveLength(3);
  expect(requests[2].body).toMatchObject({mode:'agent',goal:'Tell me about the visible fixture.'});
  expect(requests[2].url).toBe('https://browser-assistant-api-production.up.railway.app/planner/next');
  expect(requests[2].authorization).toBe('Bearer '+'a'.repeat(43));
  expect(JSON.stringify(requests)).not.toContain('test-only-private-value');
  expect(JSON.stringify(requests)).not.toContain('Private fixture label');
  expect(JSON.stringify(requests)).not.toContain('Public fixture');

  await command.fill('Find the guide and read the guide.');
  await submit();
  await expect(panel.getByRole('region',{name:'Website access review'})).toContainText('https://example.com/guide');
  await expect(site).toHaveURL('https://example.com/');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://example.com/guide');
  await expect(panel.getByRole('status')).toContainText('Opened the guide; page text stays local.');
  expect(await calls()).toHaveLength(6);
  await panel.reload();
  await expect(panel.getByRole('status')).toContainText('Opened the guide; page text stays local.');
  await expect(panel.getByRole('complementary',{name:'Privacy note'})).toBeVisible();
  await context.route('https://www.youtube.com/**',route=>route.fulfill({contentType:'text/html',body:'<h1>YouTube fixture</h1>'}));
  await panel.evaluate(()=>{
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://www.youtube.com/')return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{(globalThis as any).releaseCloudVideo=()=>resolve(tab)});
   };
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async(_input,init)=>{
    const body=JSON.parse(String(init?.body));
    if(body.mode!=='agent'||body.goal!=='Please pop YouTube into its own tab')throw Error('Expected minimized unified request');
    return Response.json({decision:body.history.some((h:any)=>h.kind==='navigate')?{kind:'finish',status:'done',message:'Opened YouTube in a new tab'}:
     body.candidates.length?{kind:'navigate',candidate:body.candidates[0].id}:{kind:'resolve',name:'YouTube',placement:'new'}});
   };
  });
  await command.fill('Please pop YouTube into its own tab');
  await site.bringToFront();
  const newTab=context.waitForEvent('page');
  await submit();
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  const video=await newTab;
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).releaseCloudVideo)).toBe('function');
  await video.route('https://www.youtube.com/**',route=>route.fulfill({contentType:'text/html',body:'<main><h1>YouTube fixture</h1></main>'}));
  await video.goto('https://www.youtube.com/');
  await panel.evaluate(()=>(globalThis as any).releaseCloudVideo());
  await expect(video).toHaveURL('https://www.youtube.com/');
  await expect(site).toHaveURL('https://example.com/guide');
  await expect(panel.getByRole('status')).toContainText('in a new tab');

 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('compound site command opens a separate tab, then reads the verified destination',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-site-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Starting fixture</h1></main>'}));
  await context.route('https://example.org/independent',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Unrelated starting fixture</h1></main>'}));
  await context.route('https://example.com/redirect',r=>r.fulfill({status:302,headers:{location:'https://example.com/login'}}));
  const source=await context.newPage();await source.goto('https://example.com/source');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const globals=globalThis as any;
   globals.verifiedSummaries=[];
   globalThis.fetch=async()=>{throw Error('The deterministic source and its summary must stay local')};
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://example.com/docs')return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{globals.releaseFixture=()=>resolve(tab)});
   };
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const payload=JSON.parse(raw);
     if(payload.instruction!=='Summarize the visible document'||JSON.stringify(payload.excerpts)!==JSON.stringify(['Documentation fixture']))
      throw Error('Summary evidence did not come exclusively from the verified destination');
     globals.verifiedSummaries.push(payload.excerpts);
     return 'Verified the opened documentation page.';
    }}),
   }});
  });
  for(const startingUrl of ['https://example.com/source','https://example.org/independent']){
   await source.goto(startingUrl);
   await panel.evaluate(()=>{delete (globalThis as any).releaseFixture});
   await panel.getByRole('textbox',{name:'Command'}).fill('Open example.com/docs in a new tab, then describe the page');
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(panel.getByRole('region',{name:'Website access review'})).toContainText('https://example.com/docs');
   const opened=context.waitForEvent('page');
   await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
   const destination=await opened;
   await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).releaseFixture)).toBe('function');
   await destination.route('https://example.com/docs',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Documentation fixture</h1></main>'}));
   await destination.goto('https://example.com/docs');
   await expect(destination.getByRole('heading',{name:'Documentation fixture'})).toBeVisible();
   await panel.evaluate(()=>(globalThis as any).releaseFixture());
   await expect(source).toHaveURL(startingUrl);
   await expect(panel.getByRole('status')).toContainText('Summary of the visible page excerpt:');
   await expect(panel.locator('.result-message')).toContainText('Verified the opened documentation page.');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
   await destination.close();
  }
  expect(await panel.evaluate(()=>(globalThis as any).verifiedSummaries)).toEqual([['Documentation fixture'],['Documentation fixture']]);
  await source.goto('https://example.com/source');
  await panel.getByRole('textbox',{name:'Command'}).fill('Open https://example.com/redirect in this tab');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.getByRole('region',{name:'Website access review'})).toContainText('https://example.com/redirect');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(source).toHaveURL('https://example.com/login');
  await expect(panel.getByRole('status')).toContainText('Finish signing in');
  await panel.getByRole('button',{name:'Stop task'}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(source).toHaveURL('https://example.com/login');

 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('research selects two sites, compares verified evidence and speaks the result on demand',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-research-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://www.google.com/search?*',r=>r.fulfill({contentType:'text/html',body:
   '<main><a href="https://example.com/framework"><h3>Framework one</h3></a><a href="https://example.org/framework"><h3>Framework two</h3></a><a href="https://example.net/private"><h3>Unselected result</h3></a></main>'}));
  await context.route(/https:\/\/example\.(com|org)\/.*/,r=>{
   const first=new URL(r.request().url()).hostname==='example.com';
   const heading=first?'Framework one validation':'Framework two validation';
   return r.fulfill({contentType:'text/html',body:'<title>'+heading+'</title><main><h1>'+heading+'</h1><table><tr><th>Defaults</th><td>'+(first?'Schema A':'Schema B')+'</td></tr></table><form><label>Private field<input value="secret-fixture-only"></label></form></main>'});
  });
  // Allow deterministic fixture interception for tabs created by the Chrome API.
  context.on('page',p=>void p.waitForLoadState('domcontentloaded').catch(()=>{}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const globals=globalThis as any;
   globals.fixture={spoken:[],requests:[],grants:[],cancelled:0};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globals.chrome.permissions.request=async({origins}:{origins:string[]})=>{globals.fixture.grants.push(origins);return true};
   Object.defineProperty(globalThis,'SpeechSynthesisUtterance',{configurable:true,value:class{
    voice:unknown;lang='';constructor(public text:string){}
   }});
   Object.defineProperty(globalThis,'speechSynthesis',{configurable:true,value:{
    addEventListener:()=>{},removeEventListener:()=>{},
    getVoices:()=>[{localService:true,lang:'en-US',name:'Local test voice'}],
    speak:(u:{text:string})=>globals.fixture.spoken.push(u.text),
    cancel:()=>globals.fixture.cancelled++,
   }});
   globalThis.fetch=async (_input,init)=>{
    const body=JSON.parse(String(init?.body));globals.fixture.requests.push(body);
    if(body.mode==='agent'){
     if(body.goal!=='Could you look up the differences in request validation in two frameworks?'||body.observation.text)throw new Error('Expected command-only intent');
     return Response.json({decision:{kind:'research',text:'request validation in two frameworks'}});
    }
    if(!body.text.includes('Source 1: Defaults | Schema A')||!body.text.includes('Source 2: Defaults | Schema B'))throw new Error('Missing evidence from both sites');
    return new Response(JSON.stringify({decision:{type:'finish',answer:'Source 1 uses Schema A. Source 2 uses Schema B.'}}));
   };
  });
  const get=()=>panel.evaluate(()=>(globalThis as any).fixture);
  await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'More tools'}).click();
  await expect(panel.getByRole('button',{name:'Speak results'})).toHaveAttribute('aria-pressed','false');
  await panel.getByRole('button',{name:'Speak results'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.getByRole('button',{name:'Speak results'})).toHaveAttribute('aria-pressed','true');
  await panel.getByRole('textbox',{name:'Command'}).fill('Could you look up the differences in request validation in two frameworks?');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,'https://www.google.com/search?q=request%20validation%20in%20two%20frameworks');
  const review=panel.getByRole('region',{name:'Research sources'});
  await expect(review).toContainText('Framework one');
  expect((await get()).requests).toHaveLength(1);
  await review.getByRole('checkbox').nth(0).check();
  await review.getByRole('checkbox').nth(1).check();
  await review.getByRole('button',{name:'Open and read selected sources'}).click();
  const result=panel.getByRole('region',{name:'Research result'});
  await expect(result).toContainText('Source 1 uses Schema A.');
  await expect(result.getByRole('link')).toHaveCount(2);
  await expect(result.getByRole('link').first()).toHaveAttribute('href','https://example.com/framework');
  await expect(result.getByRole('link').last()).toHaveAttribute('href','https://example.org/framework');
  expect(context.pages().map(page=>page.url())).toEqual(expect.arrayContaining(['https://example.com/framework','https://example.org/framework']));
  expect(context.pages().map(page=>page.url())).not.toContain('https://example.net/private');
  await expect.poll(async()=>(await get()).spoken).toEqual(['Source 1 uses Schema A. Source 2 uses Schema B.']);
  const recorded=await get();
  expect(recorded.grants).toEqual([['https://example.com/*','https://example.org/*']]);
  expect(JSON.stringify(recorded.requests)).not.toContain('secret-fixture-only');
  await panel.getByRole('button',{name:'Speak results'}).click();
  await expect(panel.getByRole('button',{name:'Speak results'})).toHaveAttribute('aria-pressed','false');
  expect((await get()).cancelled).toBe(1);
  const beforeFollowup=(await get()).requests.length;
  const command=panel.getByRole('textbox',{name:'Command'});
  await panel.evaluate(()=>{
   const globals=globalThis as any, create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://example.org/framework')return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{globals.releaseFollowupFixture=()=>resolve(tab)});
   };
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const {goal,observation,candidates,history}=JSON.parse(raw);
     if(!goal.includes('find its accessibility guide'))throw Error('Wrong follow-up');
     if(!history.length){
      if(candidates.length!==1||!candidates[0].label.includes('Framework two'))throw Error('Wrong saved source');
      return JSON.stringify({decision:{kind:'navigate',candidate:candidates[0].id}});
     }
     if(!observation.text.includes('Framework two validation'))throw Error('Wrong page evidence');
     return JSON.stringify({decision:{kind:'finish',status:'done',message:'The second source was verified.'}});
    }}),
   }});
  });
  await command.fill('Open the second source, then find its accessibility guide.');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const continuation=panel.getByRole('region',{name:'Website access review'});
  await expect(continuation).toContainText('https://example.org/framework');
  await expect(continuation).toContainText('After it loads: find its accessibility guide');
  const newSource=context.waitForEvent('page');
  await continuation.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  const reopened=await newSource;
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).releaseFollowupFixture)).toBe('function');
  await reopened.route('https://example.org/framework',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Framework two validation</h1></main>'}));
  await reopened.goto('https://example.org/framework');
  await panel.evaluate(()=>(globalThis as any).releaseFollowupFixture());
  await expect(panel.locator('.result-message')).toHaveText('The second source was verified.');
  expect((await get()).requests).toHaveLength(beforeFollowup);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('application finder follows a reviewed link and only fills approved saved details',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-application-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://www.google.com/search?*',r=>r.fulfill({contentType:'text/html',body:'<main><a href="https://example.com/careers/backend"><h3>Acme Backend Engineer posting</h3></a></main>'}));
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:r.request().url().endsWith('/careers/backend')
   ?'<main><h1>Backend Engineer</h1><p>Acme · Noida</p><a href="https://example.org/forms/backend">Apply now</a></main>'
   :'<main><h1>Start page</h1></main>'}));
  await context.route('https://example.org/forms/backend',r=>r.fulfill({contentType:'text/html',body:
   '<main><h1>Apply for Backend Engineer</h1><form action="/submit" method="post" onsubmit="document.body.dataset.submitted=1; return false"><label>Full name <input autocomplete="name"></label><label>Email address <input type="email" autocomplete="email"></label><label>Phone number <input type="tel" autocomplete="tel"></label><label>Current salary <input></label><button type="submit">Submit application</button></form></main>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   (globalThis as any).fixtureAccess=[];
   (globalThis as any).chrome.permissions.request=async({origins}:{origins:string[]})=>{(globalThis as any).fixtureAccess.push(origins);return true};
   globalThis.fetch=async()=>{throw new Error('Job preparation must not call the planner or send profile values.')};
  });
  const settings=panel.getByRole('region',{name:'Saved details'});
  await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
  if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'Saved details',exact:true}).click();
  await settings.getByRole('textbox',{name:'First name'}).fill('Casey');
  await settings.getByRole('textbox',{name:'Last name'}).fill('Applicant');
  await settings.getByRole('textbox',{name:'Email address'}).fill('casey@example.org');
  await settings.getByRole('textbox',{name:'Phone number'}).fill('+1 555 010 1234');
  await settings.getByRole('button',{name:'Save details'}).click();
  await expect(settings).toContainText('Saved on this device.');
  await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
  if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'Saved details',exact:true}).click();
  const jobPrompt='Apply for the Backend Engineer role at Acme in Noida using my saved profile';
  await stubAgentPlan(panel,{[jobPrompt]:[{kind:'application_lookup'}]});
  await panel.getByRole('textbox',{name:'Command'}).fill(jobPrompt);
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const job=panel.getByRole('region',{name:'Job application'});
  await job.getByRole('button',{name:/Acme Backend Engineer posting/}).click();
  await job.getByRole('button',{name:/Apply now/}).click();
  const draft=panel.getByRole('region',{name:'Form draft'});
  await expect(draft.getByRole('textbox',{name:'Full name'})).toHaveValue('Casey Applicant');
  await expect(draft.getByRole('textbox',{name:'Email address'})).toHaveValue('casey@example.org');
  await expect(draft.getByRole('textbox',{name:'Current salary'})).toHaveCount(0);
  const form=context.pages().find(p=>p.url()==='https://example.org/forms/backend')!;
  await expect(form.getByLabel('Full name')).toHaveValue('');
  await draft.getByRole('checkbox',{name:'Skip Phone number'}).check();
  await draft.getByRole('textbox',{name:'Full name'}).fill('Casey A.');
  await form.bringToFront();
  await draft.getByRole('button',{name:'Fill these fields'}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(panel.getByRole('status')).toContainText('Filled 2 reviewed fields.');
  await expect(form.getByLabel('Full name')).toHaveValue('Casey A.');
  await expect(form.getByLabel('Email address')).toHaveValue('casey@example.org');
  await expect(form.getByLabel('Phone number')).toHaveValue('');
  await expect(form.getByLabel('Current salary')).toHaveValue('');
  expect(await form.locator('body').getAttribute('data-submitted')).toBeNull();
  expect(await panel.evaluate(()=>(globalThis as any).fixtureAccess)).toEqual([['https://example.com/*'],['https://example.org/*']]);
  await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
  if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'Saved details',exact:true}).click();
  await expect(settings.getByRole('textbox',{name:'Email address'})).toHaveValue('casey@example.org');

  // A script may fill real fields and then lose its reply. Treat that as a
  // possible effect, consume the review, and don't send a second fill.
  await form.reload();
  await form.bringToFront();
  await expect(settings.getByRole('button',{name:'Fill from my profile'})).toBeEnabled();
  await settings.getByRole('button',{name:'Fill from my profile'}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(draft.getByRole('textbox',{name:'Full name'})).toHaveValue('Casey Applicant');
  await worker.evaluate(()=>{
   const execute=chrome.scripting.executeScript.bind(chrome.scripting);
   (globalThis as any).fixtureDroppedFills=0;
   chrome.scripting.executeScript=(async (request:any)=>{
    const rows=await execute(request) as {result?:{kind?:string}}[];
    if(rows.some(row=>row.result?.kind==='profile-filled')){
     (globalThis as any).fixtureDroppedFills++;
     return [];
    }
    return rows;
   }) as typeof chrome.scripting.executeScript;
  });
  await draft.getByRole('button',{name:'Fill these fields'}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(form.getByLabel('Full name')).toHaveValue('Casey Applicant');
  await expect(panel.getByRole('status')).toContainText('Nothing was replayed');
  await expect(draft).toHaveCount(0);
  expect(await worker.evaluate(()=>(globalThis as any).fixtureDroppedFills)).toBe(1);
  const accounting=await worker.evaluate(async()=>{
   const all=await chrome.storage.session.get(null);
   return Object.entries(all).filter(([key])=>key.startsWith('assistant.dispatch.attempts.guided.')).map(([,value])=>value);
  });
  expect(accounting).toContainEqual(expect.objectContaining({attempts:[
   expect.objectContaining({operation:'guided_profile_fill',phase:'uncertain'}),
  ]}));
  expect(JSON.stringify(accounting)).not.toContain('casey@example.org');
  expect(await form.locator('body').getAttribute('data-submitted')).toBeNull();
  await settings.getByRole('button',{name:'Delete saved details'}).click();
  await expect(settings).toContainText('Saved details deleted.');
  await expect(settings.getByRole('textbox',{name:'Email address'})).toHaveValue('');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('YouTube uses verified results after a URL rewrite and attempts only selected playback', async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-media-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--autoplay-policy=no-user-gesture-required']});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const song='some Casa Tupka song by honey singh';
  const video='abcdefghijk';
  const target='https://www.youtube.com/results?'+new URLSearchParams({search_query:song,sp:'fixture'});
  let watchLoads=0;
  // A real 3-second WAV in the Chromium fixture (never fetch real media).
  const wav=Buffer.alloc(44+24_000*2);
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  for(let n=0;n<24_000;n++)wav.writeInt16LE(Math.round(80*Math.sin(n*0.3456)),44+n*2);
  await context.route('https://www.youtube.com/**',route=>{
   const u=new URL(route.request().url());
   if(u.pathname==='/results'&&u.searchParams.get('search_query')===song){
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<script>history.replaceState(null,'',${JSON.stringify(target)});</script><main>
      <ytd-ad-slot-renderer><a href="/watch?v=zzzzzzzzzzz">Promoted video</a></ytd-ad-slot-renderer>
      <yt-lockup-view-model><a href="/watch?v=${video}&pp=fixture" title="Casa Tupka | Honey Singh">Casa Tupka | Honey Singh</a></yt-lockup-view-model>
      <yt-lockup-view-model><a href="https://example.org/watch?v=lmnopqrstuv">External video</a></yt-lockup-view-model>
      <yt-lockup-view-model hidden><a href="/watch?v=zyxwvutsrqp">Hidden video</a></yt-lockup-view-model>
    </main>`});
   }
   if(u.pathname==='/watch'){
    watchLoads++;
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><main id="movie_player"><video controls class="html5-main-video" src="/fixture.wav"></video></main>
     <script>document.querySelector('video').addEventListener('play',()=>{document.body.dataset.plays=1+(+document.body.dataset.plays||0)});</script>`});
   }
   if(u.pathname==='/fixture.wav')return route.fulfill({contentType:'audio/wav',body:wav});
   return route.fulfill({contentType:'text/html; charset=utf-8',body:'<h1>Start fixture</h1>'});
  });
  const site=await context.newPage();await site.goto('https://www.youtube.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  // Chrome can run the instruction yet return no result to the caller.
  // Simulate that lost reply while keeping the real fixture playback.
  await worker.evaluate(()=>{
   const execute=chrome.scripting.executeScript.bind(chrome.scripting);
   (globalThis as any).fixturePlayDispatches=0;
   chrome.scripting.executeScript=(async (request:any)=>{
    if(request.args?.length===2&&request.args[0]==='abcdefghijk'&&request.args[1]===true){
     (globalThis as any).fixturePlayDispatches++;
     await execute(request);
     return [];
    }
    return await execute(request);
   }) as typeof chrome.scripting.executeScript;
  });
  const input=panel.getByRole('textbox',{name:'Command'});
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw new Error('Explicit play command should not need a planner')}});
  await stubAgentPlan(panel,{['play '+song+' on youtbue,']:[{kind:'youtube_play',text:song}],'Play No fixture match on YouTube':[{kind:'youtube_play',text:'No fixture match'}]});
  await input.fill('play '+song+' on youtbue,');
  await site.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,'https://www.youtube.com/results?search_query='+encodeURIComponent(song));
  const choices=panel.getByRole('region',{name:'YouTube choices'});
  await expect(choices.getByRole('button')).toHaveCount(1);
  await expect(site).toHaveURL(target);
  expect(watchLoads).toBe(0);
  await expect(choices.getByRole('button').first()).toHaveText('Casa Tupka | Honey Singh');
  await choices.getByRole('button').first().evaluate((el:HTMLButtonElement)=>el.click(),undefined,{timeout:5000});
  await expect(panel.getByRole('status')).toContainText('Selected YouTube video is playing');
  await expect(site).toHaveURL('https://www.youtube.com/watch?v='+video);
  await expect(site.locator('body')).toHaveAttribute('data-plays','1');
  expect(watchLoads).toBe(1);
  expect(await worker.evaluate(()=>(globalThis as any).fixturePlayDispatches)).toBe(1);
  await expect.poll(async()=>await worker.evaluate(async()=>{
   const all=await chrome.storage.session.get(null);
   return Object.entries(all).filter(([key])=>key.startsWith('assistant.session.'))
    .map(([,session])=>session.playbackEffects).filter(Boolean);
  })).toEqual([{navigate:'verified',play:'verified'}]);
  const dispatchRows=()=>worker.evaluate(async()=>{
   const all=await chrome.storage.session.get(null);
   return Object.entries(all).find(([key])=>key.startsWith('assistant.dispatch.attempts.playback.'))?.[1]?.attempts;
  });
  const played=await dispatchRows();
  expect(played).toEqual([
   expect.objectContaining({objectiveId:'o1',operation:'reviewed_video_navigate',phase:'verified',objectiveVerified:true}),
   expect.objectContaining({objectiveId:'o2',operation:'reviewed_media_play',phase:'verified',objectiveVerified:true}),
  ]);
  expect(JSON.stringify(played)).not.toMatch(/youtube\.com|Casa Tupka|abcdefghijk/);

  // The reviewed result can also change within the same document after the
  // initial choice handler checked it. Dispatch must recheck the live choice.
  await input.fill('play '+song+' on youtbue,');
  await site.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,'https://www.youtube.com/results?search_query='+encodeURIComponent(song));
  await expect(choices.getByRole('button')).toHaveCount(1);
  await worker.evaluate(query=>{
   const execute=chrome.scripting.executeScript.bind(chrome.scripting);
   let observations=0;
   chrome.scripting.executeScript=(async (request:any)=>{
    if(request.args?.length===1&&request.args[0]===query&&++observations===2)
     await execute({target:request.target,func:()=>document.querySelector('a[title="Casa Tupka | Honey Singh"]')?.remove()});
    return await execute(request);
   }) as typeof chrome.scripting.executeScript;
  },song);
  await choices.getByRole('button').first().evaluate((el:HTMLButtonElement)=>el.click());
  await expect(panel.getByRole('status')).toContainText('The reviewed video choice changed. No video was opened.');
  expect(await dispatchRows()).toEqual([
   expect.objectContaining({objectiveId:'o1',operation:'reviewed_video_navigate',phase:'not_dispatched'}),
  ]);
  expect(watchLoads).toBe(1);

  // A new document at the same result URL cannot inherit the old approval.
  await input.fill('play '+song+' on youtbue,');
  await site.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,'https://www.youtube.com/results?search_query='+encodeURIComponent(song));
  await expect(choices.getByRole('button')).toHaveCount(1);
  await site.reload();
  await expect(site).toHaveURL(target);
  await choices.getByRole('button').first().evaluate((el:HTMLButtonElement)=>el.click(),undefined,{timeout:5000});
  await expect(panel.getByRole('status')).toContainText('The reviewed video choice changed. No video was opened.');
  expect(watchLoads).toBe(1);

  await input.fill('Play No fixture match on YouTube');
  await site.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,'https://www.youtube.com/results?search_query=No%20fixture%20match');
  await expect(panel.getByRole('status')).toContainText('could not find a playable result',{timeout:22_000});
  await expect(panel.getByRole('status')).toContainText('Waiting for your reply');
  expect(watchLoads).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('temporary chat restores follow-up context, permits a different task and resets',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-chat-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const source=await context.newPage();
  await source.route('https://example.com/chat',r=>r.fulfill({contentType:'text/html',body:'<main style="height:3500px"><h1>Event details</h1><p>Registration closes Friday.</p><p>The event is on Monday.</p></main>'}));
  await source.goto('https://example.com/chat');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const mock=()=>panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy:()=>{},prompt:async(raw:string)=>{
     const {goal,observation,previous,history}=JSON.parse(raw);
     if(goal==='The registration deadline'){
      const working=JSON.parse(previous);
      if(working.pending.request!=='Find the date shown here'||working.recent.some((t:any)=>t.request==='Scroll down'))
       throw Error('Missing working chat');
      if(!observation.text.includes('Registration closes Friday.'))throw Error('Expected grounded evidence');
      return JSON.stringify({decision:{kind:'finish',status:'done',message:'Registration closes Friday.'}});
     }
     if(goal==='What heading is visible here?'){
      if(previous||!observation.text.includes('Event details'))throw Error('New chat leaked context or page evidence was missing');
      return JSON.stringify({decision:{kind:'finish',status:'done',message:'Event details.'}});
     }
     if(goal==='Scroll down')return JSON.stringify({decision:history.length?
      {kind:'finish',status:'done',message:'Page scrolled'}:{kind:'scroll',direction:'down'}});
     return JSON.stringify({decision:{kind:'ask',message:'Which date should I find?'}});
    }}),
   }});
   globalThis.fetch=async()=>{throw new Error('The local fixture must not call the cloud')};
  });
  const run=async (command:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const status=panel.getByRole('status').first();
  await mock();
  await run('Find the date shown here');
  await expect(status).toContainText('Which date should I find?');
  await panel.reload();await mock();
  await expect(status).toContainText('Which date should I find?');
  await run('Scroll down');
  await expect(status).toContainText('Page scrolled');
  expect(await source.evaluate(()=>scrollY)).toBeGreaterThan(0);
  await source.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  const before=await source.evaluate(()=>scrollY);
  await run('The registration deadline');
  await expect(status).toContainText('Registration closes Friday.');
  expect(await source.evaluate(()=>scrollY)).toBe(before);
  await panel.getByRole('button',{name:'New chat'}).click();
  await expect(status).toContainText('Your result will appear here.');
  await run('What heading is visible here?');
  await expect(status).toContainText('Event details.');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('dictation offers a local language pack without starting the microphone during setup',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-dictation-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-signed-in-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const state={pack:'downloadable',installs:0,starts:0};
   (window as any).speechFixture=state;
   class LocalSpeech{
    static available({processLocally,langs}:{processLocally:boolean;langs:string[]}){
     if(processLocally!==true||langs[0]!=='en-US')throw Error('Unexpected speech configuration');
     return Promise.resolve(state.pack);
    }
    static install(){state.installs++;state.pack='available';return Promise.resolve(true)}
    processLocally=false;
    onresult?: (e:any)=>void;
    onend?: ()=>void;
    start(){
     if(!this.processLocally)throw new Error('No cloud dictation');
     state.starts++;
     setTimeout(()=>{this.onresult?.({results:[[{transcript:'Scroll down'}]]});this.onend?.()},25);
    }
    abort(){this.onend?.()}
   }
   Object.defineProperty(globalThis,'SpeechRecognition',{configurable:true,value:LocalSpeech});
   globalThis.fetch=async()=>{throw Error('Dictation must not contact the cloud')};
  });
  const state=()=>panel.evaluate(()=>(window as any).speechFixture);
  const status=panel.getByRole('status',{name:'Dictation status'});
  const mic=panel.getByRole('button',{name:'Dictate locally (English)'});
  await mic.click();
  await expect(status).toContainText('Download the English speech pack');
  expect(await state()).toEqual({pack:'downloadable',installs:0,starts:0});
  await panel.getByRole('button',{name:'Download English speech pack'}).click();
  await expect(status).toContainText('English speech pack ready');
  expect(await state()).toEqual({pack:'available',installs:1,starts:0});
  await mic.click();
  await expect(panel.getByRole('textbox',{name:'Command'})).toHaveValue('Scroll down');
  expect((await state()).starts).toBe(1);
  await panel.evaluate(()=>{(window as any).speechFixture.pack='unavailable'});
  await mic.click();
  await expect(status).toContainText('isn’t supported');
  await expect(panel.getByRole('button',{name:'Download English speech pack'})).toHaveCount(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('spoken drafts run verified local tab audio, zoom and new-tab operations',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-tab-tools-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<h1>Tab controls fixture</h1>'}));
  const site=await context.newPage();await site.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const g=globalThis as any;
   class Recognizer{
    static available(){return Promise.resolve('available')}
    processLocally=false;
    onresult?: (event:any)=>void;
    onend?:()=>void;
    start(){
     if(!this.processLocally)throw Error('Expected offline dictation');
     setTimeout(()=>{this.onresult?.({results:[[{transcript:g.spokenCommand}]]});this.onend?.()},15);
    }
    abort(){this.onend?.()}
   }
   Object.defineProperty(globalThis,'SpeechRecognition',{configurable:true,value:Recognizer});
   globalThis.fetch=async()=>{throw new Error('These commands must not need the cloud')};
  });
  const tab=(operation:'mute'|'unmute'|'zoom_in'|'zoom_reset'|'new',message:string)=>[
   {kind:'tab' as const,operation},{kind:'finish' as const,status:'done' as const,message},
  ];
  await stubAgentPlan(panel,{
   'Could you mute this tab?':tab('mute','Tab muted'),'Unmute the current tab.':tab('unmute','Tab unmuted'),
   'Zoom in on this page.':tab('zoom_in','Page zoom is 110%'),'Zoom back to 100 percent.':tab('zoom_reset','Page zoom is 100%'),
   'Open a blank tab.':tab('new','Opened a blank new tab'),
  });
  const run=async(command:string,expected:string)=>{
   await panel.evaluate(command=>{(globalThis as any).spokenCommand=command},command);
   await panel.getByRole('button',{name:'Dictate locally (English)'}).click();
   await expect(panel.getByRole('textbox',{name:'Command'})).toHaveValue(command);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(panel.locator('.result-message')).toHaveText(expected);
  };
  await run('Could you mute this tab?','Tab muted');
  const sourceTab=await worker.evaluate(async()=>{const [tab]=await chrome.tabs.query({url:'https://example.com/*'});return tab?.id});
  expect(sourceTab).toBeDefined();
  await expect.poll(()=>worker.evaluate(async id=>(await chrome.tabs.get(id!)).mutedInfo?.muted,sourceTab)).toBe(true);
  await run('Unmute the current tab.','Tab unmuted');
  await expect.poll(()=>worker.evaluate(async id=>(await chrome.tabs.get(id!)).mutedInfo?.muted,sourceTab)).toBe(false);
  await run('Zoom in on this page.','Page zoom is 110%');
  await expect.poll(()=>worker.evaluate(id=>chrome.tabs.getZoom(id!),sourceTab)).toBeCloseTo(1.1);
  await run('Zoom back to 100 percent.','Page zoom is 100%');
  await expect.poll(()=>worker.evaluate(id=>chrome.tabs.getZoom(id!),sourceTab)).toBeCloseTo(1);
  const existing=await worker.evaluate(async()=>(await chrome.tabs.query({currentWindow:true})).map(tab=>tab.id));
  await run('Open a blank tab.','Opened a blank new tab');
  const active=await worker.evaluate(async()=>{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});return tab?.id});
  expect(active).toBeDefined();
  expect(existing).not.toContain(active);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
