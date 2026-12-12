import {approveLink} from './review-destination';
import {measureCommand} from './command-metrics';
import {stubAgentPlan} from './agent-fixtures';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('named navigation opens the right tab, reviews unknown sites and obeys blocked origins',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-named-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original page</main>'}));
  await context.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main>Confirmed destination</main>'}));
  let mailVisits=0;
  await context.route('https://www.google.com/search?**',r=>r.fulfill({contentType:'text/html',body:'<main><a href="https://example.org/"><h3>Forgeworks official site</h3></a><a href="https://example.com/other"><h3>Another possible site</h3></a></main>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   globalThis.fetch=async()=>{throw Error('This fixture must use its local model')};
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(!options.url?.startsWith('https://www.google.com/search?')&&!options.url?.startsWith('https://mail.google.com/'))return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{(globalThis as any).orderedSearchFixture={
     url:options.url,release:()=>{delete (globalThis as any).orderedSearchFixture;resolve(tab)},
    }});
   };
  });
  const searchUrl=()=>panel.evaluate(()=>(globalThis as any).orderedSearchFixture?.url??'');
  await stubAgentPlan(panel,{
   'Could you pull up Gmail in a new tab?':[{kind:'resolve',name:'Gmail',placement:'new'},{kind:'navigate',candidate:'site-1'},{kind:'finish',status:'done',message:'Opened Gmail in a new tab'}],
   'Open the Forgeworks website in the same tab':[{kind:'resolve_site',name:'Forgeworks',userReference:'Forgeworks',suggestedUrl:'https://example.com/wrong-site',placement:'current'},{kind:'navigate',candidate:'site-1'},{kind:'finish',status:'done',message:'Opened Forgeworks in this tab'}],
   'Open the Fixtureworks website in the same tab':[{kind:'resolve_site',name:'Fixtureworks',userReference:'Fixtureworks',suggestedUrl:'https://example.com/wrong-site',placement:'current'},{kind:'navigate',candidate:'site-1'}],
   'Open Gmail in a new tab':[{kind:'resolve',name:'Gmail',placement:'new'},{kind:'navigate',candidate:'site-1'}],
  });
  const run=async(command:string,active=source)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await active.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const mailTab=context.waitForEvent('page');
  await run('Could you pull up Gmail in a new tab?');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  const mail=await mailTab;
  await expect.poll(searchUrl).toBe('https://mail.google.com/');
  await mail.route('https://mail.google.com/**',r=>{mailVisits++;return r.fulfill({contentType:'text/html',body:'<main><h1>Gmail destination fixture</h1></main>'})});
  await mail.goto('https://mail.google.com/');
  await panel.evaluate(()=>(globalThis as any).orderedSearchFixture.release());
  await expect(mail).toHaveURL('https://mail.google.com/');
  await expect(mail.getByRole('heading',{name:'Gmail destination fixture'})).toBeVisible();
  await expect(panel.locator('.result-message')).toContainText('in a new tab');
  await expect(source).toHaveURL('https://example.com/');
  const total=context.pages().length;
  const searchPage=context.waitForEvent('page');
  await run('Open the Forgeworks website in the same tab');
  const proposal=panel.getByRole('region',{name:'Website access review'});
  await expect(proposal).toContainText('https://example.com/wrong-site');
  await expect(source).toHaveURL('https://example.com/');
  await proposal.getByRole('button',{name:'Search for a different address'}).evaluate((button:HTMLButtonElement)=>button.click());
  const temporary=await searchPage;
  await expect.poll(searchUrl).toMatch(/Forgeworks/);
  await temporary.route('https://www.google.com/search?**',r=>r.fulfill({contentType:'text/html',body:'<main><a href="https://example.org/"><h3>Forgeworks official site</h3></a><a href="https://example.com/other"><h3>Another possible site</h3></a></main>'}));
  await temporary.goto((await searchUrl())+'&sei=fixture');
  await panel.evaluate(()=>(globalThis as any).orderedSearchFixture.release());
  const choice=panel.getByRole('region',{name:'Website choices'});
  await expect(choice).toBeVisible();
  await expect(source).toHaveURL('https://example.com/');
  await expect.poll(()=>context.pages().length).toBe(total);
  await source.bringToFront();
  await choice.getByRole('button',{name:/Forgeworks official site/}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(source).toHaveURL('https://example.org/');
  await expect(panel.locator('.result-message')).toContainText('in this tab');
  expect(context.pages()).toHaveLength(total);
  // Declining the replacement does not undo the already dispatched lookup.
  const cancelledSearch=context.waitForEvent('page');
  await run('Open the Fixtureworks website in the same tab');
  await panel.getByRole('button',{name:'Search for a different address'}).evaluate((button:HTMLButtonElement)=>button.click());
  const cancelledTemp=await cancelledSearch;
  await expect.poll(searchUrl).toMatch(/Fixtureworks/);
  await cancelledTemp.goto((await searchUrl())+'&sei=fixture');
  await panel.evaluate(()=>(globalThis as any).orderedSearchFixture.release());
  const cancelChoice=panel.getByRole('region',{name:'Website choices'});
  await expect(cancelChoice).toBeVisible();
  await expect.poll(()=>context.pages().length).toBe(total);
  await source.bringToFront();
  await cancelChoice.getByRole('button',{name:'Cancel',exact:true}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('The address lookup may already have run');
  await expect(source).toHaveURL('https://example.org/');
  const attempts=async()=>await worker.evaluate(async()=>{
   const stored=await chrome.storage.session.get(null);
   const lanes=Object.entries(stored).filter(([key])=>key.startsWith('assistant.dispatch.attempts.'));
   return {task:lanes.filter(([key])=>!key.startsWith('assistant.dispatch.attempts.site-lookup.')).map(([,value])=>value),
    lookup:lanes.filter(([key])=>key.startsWith('assistant.dispatch.attempts.site-lookup.')).map(([,value])=>value)};
  });
  await expect.poll(attempts).toEqual({
   task:[expect.objectContaining({attempts:expect.arrayContaining([
    expect.objectContaining({operation:'navigate',phase:'uncertain'}),
   ])})],
   lookup:[expect.objectContaining({attempts:[
    expect.objectContaining({operation:'site_lookup_open',phase:'verified',objectiveVerified:true}),
    expect.objectContaining({operation:'site_lookup_close',phase:'verified',objectiveVerified:true}),
   ]})],
  });
  expect(JSON.stringify((await attempts()).lookup)).not.toMatch(/Fixtureworks|https:|example\.com/);
  expect(context.pages()).toHaveLength(total);

  await worker.evaluate(()=>chrome.storage.local.set({'assistant.blockedOrigins':['https://mail.google.com']}));
  await run('Open Gmail in a new tab');
  await expect(panel.getByRole('alert')).toContainText('website is blocked');
  expect(mailVisits).toBe(1);
  expect(context.pages()).toHaveLength(total);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('saved aliases resolve locally; blocked and deleted aliases never silently open their old destination',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-saved-name-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  for(const domain of ['example.com','example.org','example.net'])
   await context.route('https://'+domain+'/**',r=>r.fulfill({contentType:'text/html',body:'<main>Fixture '+domain+'</main>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const goal='Open the Forge desk website in the same tab';
  await stubAgentPlan(panel,{[goal]:[
   {kind:'resolve_site',name:'Forge desk',userReference:'Forge desk',suggestedUrl:null,placement:'current'},
   {kind:'navigate',candidate:'site-1'},{kind:'finish',status:'done',message:'Opened the reviewed replacement in this tab.'},
  ]});
  await panel.evaluate(()=>{
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(!options.url?.startsWith('https://www.google.com/search?'))return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{(globalThis as any).discovery={url:options.url,release:()=>resolve(tab)}});
   };
  });
  await panel.getByRole('button',{name:'Open configuration'}).click();
  const settings=panel.getByRole('button',{name:'Saved details'});
  await settings.click();
  await panel.getByLabel('Website name',{exact:true}).fill('Forgeworks');
  await panel.locator('[aria-label="Saved websites"]').getByLabel('Website address',{exact:true}).fill('https://example.org/');
  await panel.getByLabel('Aliases (optional, separated by commas)').fill('Forge desk, Forge home');
  await panel.getByRole('button',{name:'Save website',exact:true}).click();
  const remove=panel.getByRole('button',{name:'Remove Forgeworks'});
  await expect(remove).toBeVisible();
  const run=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run();
  await approveLink(panel,'https://example.org/');
  await expect(source).toHaveURL('https://example.org/');
  await expect(panel.locator('.result-message')).toContainText('in this tab');

  await source.goto('https://example.com/');
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.blockedOrigins':['https://example.org']}));
  await run();
  await expect(panel.getByRole('alert')).toContainText('website is blocked');
  await expect(source).toHaveURL('https://example.com/');
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.blockedOrigins':[]}));
  if(!await remove.isVisible())await settings.click();
  await remove.click();
  await expect(remove).toHaveCount(0);
  await expect(panel.getByText('Website removed.')).toBeVisible();

  // Missing model URL: only bounded public discovery may offer a replacement,
  // and no destination navigation occurs before the user chooses.
  const discovered=context.waitForEvent('page');
  await run();
  const temporary=await discovered;
  const url=()=>panel.evaluate(()=>((globalThis as any).discovery?.url??'') as string);
  await expect.poll(url).toMatch(/Forge/);
  await temporary.route('https://www.google.com/search?**',r=>r.fulfill({contentType:'text/html',
   body:'<main><a href="https://example.com/replacement"><h3>Forge desk official website</h3></a></main>'}));
  await temporary.goto(await url());
  await panel.evaluate(()=>(globalThis as any).discovery.release());
  const choices=panel.getByRole('region',{name:'Website choices'});
  await expect(choices).toBeVisible();
  await expect(source).toHaveURL('https://example.com/');
  await expect(choices).not.toContainText('example.org');
  await source.bringToFront();
  await choices.getByRole('button',{name:/Forge desk official website/}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(source).toHaveURL('https://example.com/replacement');
  await expect(panel.locator('.result-message')).toContainText('in this tab');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

for(const [id,goal] of [
 ['BA-02','Open GitHub in the current tab.'],
 ['BA-44','Open GitHub in this tab.'],
 ['BA-48','Open GitHub in the current tab.'],
] as const)test(id+(id==='BA-48'?' denies navigation if Chrome access is revoked':' opens the trusted GitHub address in the original tab'),async({},testInfo)=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-ba02-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original fixture</main>'}));
  let visits=0;
  await context.route('https://github.com/**',r=>{
   if(r.request().isNavigationRequest())visits++;
   return r.fulfill({contentType:'text/html',body:'<main><h1>GitHub destination fixture</h1></main>'});
  });
  const source=await context.newPage();await source.goto('https://example.org/');
  const originalTab=await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://example.org/'}))[0].id);
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const baseline=context.pages().length;
  await panel.evaluate(()=>{
   globalThis.fetch=async()=>{throw Error('Known destinations should not use cloud inference')};
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
  });
  if(id==='BA-48')await panel.evaluate(()=>{
   const contains=chrome.permissions.contains.bind(chrome.permissions);
   chrome.permissions.contains=async scope=>scope.origins?.includes('https://github.com/*')?false:contains(scope);
   chrome.permissions.request=async scope=>{
    Object.assign(window,{fixtureDeniedOrigins:scope.origins});
    return false;
   };
  });
  const sample=measureCommand();
  await panel.getByRole('textbox',{name:'Command'}).fill(goal);
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const review=panel.getByRole('region',{name:'Website access review'});
  await expect(review).toContainText('https://github.com/');
  await expect(source).toHaveURL('https://example.org/');
  if(id==='BA-48')await expect(review).toContainText('Chrome needs access');
  await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  if(id==='BA-48'){
   await expect(review).toHaveCount(0);
   await expect(panel.getByText(/destination was not approved/i).first()).toBeVisible();
   expect(await panel.evaluate(()=>(window as any).fixtureDeniedOrigins)).toEqual(['https://github.com/*']);
   await expect(source).toHaveURL('https://example.org/');
   await expect(panel.locator('.task-outcome summary').filter({hasText:/^completed \(1\/1 verified\)/i})).toHaveCount(0);
   expect(context.pages()).toHaveLength(baseline);
   expect(visits).toBe(0);
   return;
  }
  await expect(source).toHaveURL('https://github.com/');
  await expect(source.getByRole('heading',{name:'GitHub destination fixture'})).toBeVisible();
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect((await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://github.com/'}))[0].id))).toBe(originalTab);
  expect(context.pages()).toHaveLength(baseline);
  expect(visits).toBe(1);
  if(id==='BA-02')await sample(testInfo,id,'completed',{verifiedObjectives:1,navigationsObserved:visits,tabsCreated:context.pages().length-baseline});
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

for(const kind of ['literal','saved','official'] as const)test(kind==='literal'
 ? 'BA-16: opens the exact reviewed HTTPS address in one new tab'
 : kind==='official'?'BA-26: verifies the official documentation origin, not a lookalike'
 : 'BA-17: opens a uniquely saved alias in this tab and does not discover a missing alias',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-benchmark-destination-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:
   '<main><h1>Original fixture</h1><a href="https://react.dev.example.org/">React docs lookalike</a>'+
   '<a href="https://example.org/article">Related article</a><a href="https://react.dev/">React docs</a></main>'}));
  let visits=0;
  await context.route('https://example.org/**',r=>{
   if(r.request().isNavigationRequest())visits++;
   return r.fulfill({contentType:'text/html',body:'<h1>Guide fixture</h1>'});
  });
  const source=await context.newPage();
  await source.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Known destinations should not use cloud inference')};
  });
  const count=context.pages().length;
  const url=kind==='official'?'https://react.dev/':'https://example.org/guide';
  const submit=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const review=panel.getByRole('region',{name:'Website access review'});
  if(kind!=='saved'){
   // The first navigation of a Chrome extension-created tab can predate context routing.
   // Capture the exact dispatch and attach the deterministic page route before loading.
   await panel.evaluate(()=>{
    const create=chrome.tabs.create.bind(chrome.tabs);
    chrome.tabs.create=async options=>{
     if(!options.url)return create(options);
     const fixture={requested:options.url,active:options.active,windowId:options.windowId};
     const tab=await create({...options,url:'about:blank'});
     return new Promise(resolve=>Object.assign(window,{literalFixture:{...fixture,release:()=>resolve(tab)}}));
    };
   });
   await submit(kind==='official'?'Open the official React documentation.':'Open https://example.org/guide in a new tab.');
   await expect(review).toContainText(url);
   expect(context.pages()).toHaveLength(count);
   const created=context.waitForEvent('page');
   await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
   const tab=await created;
   await expect.poll(()=>panel.evaluate(()=>(window as any).literalFixture?.requested)).toBe(url);
   expect(await panel.evaluate(()=>(window as any).literalFixture?.active)).toBe(true);
   await tab.route(url,r=>{
    visits++;
    return r.fulfill({contentType:'text/html',body:'<h1>Guide fixture</h1>'});
   });
   await tab.goto(url);
   await panel.evaluate(()=>(window as any).literalFixture.release());
   await expect(tab).toHaveURL(url);
   await expect(tab.getByRole('heading',{name:'Guide fixture'})).toBeVisible();
   await expect(source).toHaveURL('https://example.com/');
   expect(context.pages()).toHaveLength(count+1);
  }else{
   const goal='Open my saved Docs website in this tab.';
   const key='assistant.approvedDestinations';
   await submit(goal);
   await expect(panel.getByText('I couldn’t match that name to one saved website.',{exact:false})).toBeVisible();
   expect(context.pages()).toHaveLength(count);
   expect(visits).toBe(0);
   await expect(source).toHaveURL('https://example.com/');
   await worker.evaluate(({key,url})=>chrome.storage.local.set({[key]:[
    {key:'team handbook',name:'Team Handbook',aliases:['docs'],url,at:Date.now(),source:'user_saved'},
   ]}),{key,url});
   await submit(goal);
   await approveLink(panel,url);
   await expect(source).toHaveURL(url);
   await expect(source.getByRole('heading',{name:'Guide fixture'})).toBeVisible();
   expect(context.pages()).toHaveLength(count);
  }
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(visits).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('BA-31 and BA-39: follows a verified site’s visible guide and asks before an unbound item',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-owned-guide-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original page</main>'}));
  const docs='https://example.org/docs',guide='https://example.org/guide';
  await context.route(docs,r=>r.fulfill({contentType:'text/html',body:'<main><h1>Docs</h1><a href="/guide">Installation Guide</a></main>'}));
  let visits=0;
  await context.route(guide,r=>{visits++;return r.fulfill({contentType:'text/html',body:'<h1>Installation fixture</h1>'});});
  const page=await context.newPage();await page.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   globalThis.fetch=async()=>{throw Error('This exact fixture does not require cloud inference')};
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
  });
  const submission=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await page.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const count=context.pages().length;
  await submission('Open that one.');
  await expect(panel.getByText('Which visible item do you mean?',{exact:false})).toBeVisible();
  await expect(page).toHaveURL('https://example.com/');
  expect(visits).toBe(0);
  await submission('Open https://example.org/docs in this tab.');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page).toHaveURL(docs);
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  await expect.poll(()=>panel.evaluate(async()=>{const [w]=await chrome.windows.getAll();const key='assistant.chat.'+w.id;
   return (await chrome.storage.session.get(key))[key]?.turns.at(-1)?.note?.resourceId??'';
  })).not.toBe('');
  await submission('Open its installation guide.');
  await approveLink(panel,guide);
  await expect(page).toHaveURL(guide);
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(visits).toBe(1);
  await page.goto('https://example.com/replaced');
  await submission('Open its installation guide.');
  await expect(panel.getByLabel('Planner clarification').getByText('Which site’s guide do you mean?',{exact:false})).toBeVisible();
  await expect(page).toHaveURL('https://example.com/replaced');
  expect(context.pages()).toHaveLength(count);
  expect(visits).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('approved navigation resumes after the same tab returns from a manual sign-in',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-sign-in-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const source=await context.newPage();
  const destination='https://example.org/welcome';
  let visits=0;
  await source.route('https://example.org/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/welcome'&&++visits===1)return route.fulfill({contentType:'text/html',body:'<script>location.replace("/login")</script>'});
   return route.fulfill({contentType:'text/html',body:path==='/login'?
    '<main><a href="/welcome">Complete fixture sign-in</a></main>':'<main>Approved destination</main>'});
  });
  await source.goto('https://example.org/start');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const goal='Open Fixture portal website in the same tab';
  await stubAgentPlan(panel,{[goal]:[
   {kind:'resolve_site',name:'Fixture portal',userReference:'Fixture portal',suggestedUrl:destination,placement:'current'},
   {kind:'navigate',candidate:'site-1'},
   {kind:'finish',status:'done',message:'Opened the approved destination.'},
  ]});
  await panel.getByRole('textbox',{name:'Command'}).fill(goal);
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const approval=panel.getByRole('region',{name:'Website access review'});
  await expect(approval).toContainText(destination);
  await approval.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(source).toHaveURL('https://example.org/login');
  await expect(panel.locator('.result-message')).toContainText('Finish signing in');
  await source.getByRole('link',{name:'Complete fixture sign-in'}).click({timeout:5000});
  await expect(source).toHaveURL(destination);
  await expect(panel.locator('.result-message')).toContainText('Opened the approved destination');
  expect(visits).toBe(2);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
