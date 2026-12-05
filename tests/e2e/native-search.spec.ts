import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {scriptedSiteSearch} from '../../apps/extension/core/agent/scripted-site-search';
import {captureNativeSearchResult} from '../../apps/extension/core/agent/native-search';

test('live search cannot dispatch on a swapped control and verifies one exact fresh echo',async({page})=>{
 const url='https://example.org/live';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><search><label>Search <input id="term" type="search" name="q" aria-controls="results"></label></search>'+
  '<div id="results" role="status"><h2>Ready</h2><ul><li>Old result</li></ul></div></main>'+
  '<script>window.sent=0;document.addEventListener("input",e=>{window.sent++;'+
  'document.querySelector("h2").textContent="Search results for "+e.target.value;document.querySelector("li").textContent="Verified result";});</script>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.fixtureSearch=('+scriptedSiteSearch.toString()+')'});
 const run=(stage:string)=>page.evaluate(({url,stage})=>(globalThis as any).fixtureSearch(
  url,'RAG & React','c03517ca-7bb8-4943-96d3-2e50558703c0',stage),{url,stage});
 expect(await run('capture')).toBe('ready');
 await page.locator('#term').evaluate(el=>el.replaceWith(el.cloneNode(true)));
 expect(await run('dispatch')).toBe('unavailable');
 expect(await run('capture')).toBe('ready');
 expect(await run('dispatch')).toBe('dispatched');
 expect(await run('dispatch')).toBe('unavailable');
 expect(await run('verify')).toBe('pending');
 expect(await run('verify')).toBe('verified');
 expect(await page.evaluate(()=>(globalThis as any).sent)).toBe(1);
});

test('a native GET needs a rendered exact-query result or an explicit empty state',async({page})=>{
 const url='https://example.org/search?q=React';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><section id="results"><h1>Search results for React</h1><ul hidden><li><a href="/old">Old result</a></li></ul></section>'+
  '<nav><a href="/menu">Unrelated navigation</a></nav></main>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.getResult=('+captureNativeSearchResult.toString()+')'});
 const read=()=>page.evaluate(url=>(globalThis as any).getResult(url),url);
 expect(await read()).toBe(false);
 await page.locator('#results ul').evaluate(node=>node.hidden=false);
 expect(await read()).toBe(true);
 await page.locator('#results h1').evaluate(node=>node.textContent='No results for React');
 expect(await read()).toBe(false);
 await page.locator('#results ul').evaluate(node=>node.hidden=true);
 expect(await read()).toBe(true);
});

test('a dynamically rendered site search uses one exact same-site GET, no form events and no planner',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-native-search-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const attempts:string[]=[];
  await context.route('https://www.google.com/search?**',r=>{attempts.push('public');return r.abort()});
  await context.route('https://example.org/docs/start',r=>r.fulfill({contentType:'text/html',body:
   '<main><h1>Public documentation</h1><section id="mount"></section></main>'+
   '<script>window.revealSearch=()=>setTimeout(()=>{document.querySelector("#mount").innerHTML='+
   JSON.stringify('<search><form method="GET" action="/docs/search"><label>Search docs <input type="text" name="q"></label><button>Search</button></form></search>')+
   '},350); document.addEventListener("submit",event=>{event.preventDefault(); location.href="/unexpected-form-submit"})</script>'}));
  await context.route('https://example.org/unexpected-form-submit',r=>{attempts.push('unexpected form submit');return r.abort()});
  await context.route('https://example.org/docs/search?**',r=>{
   attempts.push(r.request().method()+':'+new URL(r.request().url()).searchParams.get('q'));
   return r.fulfill({contentType:'text/html',body:'<main id="results"><h1>Loading</h1></main>'+
    '<script>setTimeout(()=>{document.querySelector("#results").innerHTML='+
    JSON.stringify('<h1>Search results for C++ &amp; React</h1><a href="/docs/result">Documentation</a>')+'},350)</script>'});
  });
  const page=await context.newPage();await page.goto('https://example.org/docs/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   Object.assign(globalThis,{nativePlannerCalls:0});
   globalThis.fetch=async()=>{(globalThis as any).nativePlannerCalls++;throw Error('Unexpected cloud inference')};
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Search this site for C++ & React');
  await page.bringToFront();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await page.evaluate(()=>(window as any).revealSearch());
  await expect(panel.locator('.result-message')).toContainText('Verified the search results page on this website.');
  expect(attempts).toEqual(['GET:C++ & React']);
  expect(await panel.evaluate(()=>(globalThis as any).nativePlannerCalls)).toBe(0);
  const ledger=await panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key];
  });
  expect(ledger.attempts).toMatchObject([{operation:'search',phase:'verified',objectiveVerified:true}]);
  expect(JSON.stringify(ledger)).not.toContain('C++');
  await context.route('https://example.com/source',r=>r.fulfill({contentType:'text/html',body:'<main>Unrelated source</main>'}));
  await page.goto('https://example.com/source');
  await panel.getByRole('textbox',{name:'Command'}).fill('Open https://example.org/docs/start in this tab, then search this site for C++ & React');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const approval=panel.getByRole('button',{name:'Open and continue'});
  await expect(approval).toBeVisible();
  await expect(page).toHaveURL('https://example.com/source');
  expect(attempts).toEqual(['GET:C++ & React']);
  await approval.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page).toHaveURL('https://example.org/docs/start');
  await page.evaluate(()=>(window as any).revealSearch());
  await expect(page).toHaveURL(/example\.org\/docs\/search\?q=/);
  await expect(panel.locator('.result-message')).toContainText('Verified the search results page on this website.');
  expect(attempts).toEqual(['GET:C++ & React','GET:C++ & React']);
  const chain=await panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key];
  });
  expect(chain.attempts).toMatchObject([
   {objectiveId:'o1',operation:'navigate',phase:'verified',objectiveVerified:true},
   {objectiveId:'o2',operation:'search',phase:'verified',objectiveVerified:true},
  ]);
  expect(JSON.stringify(chain)).not.toContain('C++');
  expect(await panel.evaluate(()=>(globalThis as any).nativePlannerCalls)).toBe(0);
  // The exact URL and reflected heading without a rendered result are not proof.
  await context.route('https://example.org/docs/search?**',r=>{
   attempts.push(r.request().method()+':'+new URL(r.request().url()).searchParams.get('q'));
   return r.fulfill({contentType:'text/html',body:'<main id="results"><h1>Search results for TypeScript</h1></main>'});
  });
  await page.goto('https://example.org/docs/start');
  await panel.getByRole('textbox',{name:'Command'}).fill('Search this site for TypeScript');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await page.evaluate(()=>(window as any).revealSearch());
  await expect(page).toHaveURL('https://example.org/docs/search?q=TypeScript');
  await expect(panel.locator('.result-message')).toContainText('couldn’t verify its results. It was not repeated.');
  expect(attempts).toEqual(['GET:C++ & React','GET:C++ & React','GET:TypeScript']);
  const stale=await panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key];
  });
  expect(stale.attempts).toMatchObject([{operation:'search',phase:'uncertain'}]);
  expect(await panel.evaluate(()=>(globalThis as any).nativePlannerCalls)).toBe(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('current-page useEffect search does not issue a public or native search',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-current-page-search-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const pages=['https://example.com/react-guide','https://example.org/hooks-reference'];
  const requests:string[]=[];
  await context.route(/^https:\/\//,r=>{
   if(r.request().isNavigationRequest())requests.push(r.request().url());
   if(!pages.includes(r.request().url()))return r.abort();
   const heading=r.request().url()===pages[0]?'useEffect lifecycle':'useEffect cleanup';
   return r.fulfill({contentType:'text/html',body:'<main><h1>'+heading+'</h1><p>Useful rendered evidence.</p>'+
    '<form method="get" action="/search"><label>Site search <input name="q" type="search"></label></form></main>'});
  });
  const source=await context.newPage();
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   Object.assign(globalThis,{currentPageSearchCalls:0});
   globalThis.fetch=async()=>{(globalThis as any).currentPageSearchCalls++;throw Error('Unexpected provider call')};
  });
  for(const [index,url] of pages.entries()){
   await source.goto(url);
   const tabCount=context.pages().length;
   await panel.getByRole('textbox',{name:'Command'}).fill(index?'On current page search for useEffect react hook.':'Search for useEffect on the current page');
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(panel.locator('.result-message')).toContainText(index?'useEffect cleanup':'useEffect lifecycle');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
   await expect(source).toHaveURL(url);
   expect(context.pages()).toHaveLength(tabCount);
  }
  expect(requests).toEqual(pages);
  expect(await panel.evaluate(()=>(globalThis as any).currentPageSearchCalls)).toBe(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('a separately requested same-document read can finish after an independent miss',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-independent-read-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const visits:string[]=[];
  await context.route(/^https:\/\//,r=>{
   if(r.request().isNavigationRequest())visits.push(r.request().url());
   if(!r.request().url().startsWith('https://example.com/'))return r.abort();
   return r.fulfill({contentType:'text/html',body:'<main><h1>Cache rules</h1><p>Use the documented cache policy.</p></main>'});
  });
  const site=await context.newPage();await site.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Independent local reads must not use a planner')}});
  const command=panel.getByRole('textbox',{name:'Command'});
  await command.fill('Open https://example.com/notes in this tab; then find missing section on this page; separately find Cache rules on this page');
  await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('couldn’t verify matching content');
  await expect(panel.locator('.result-message')).toContainText('Cache rules');
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (2/3 verified)');
  expect(visits).toEqual(['https://example.com/start','https://example.com/notes']);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('Run task dispatches one eligible live site search and verifies only a fresh exact echo',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-live-site-search-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://example.org/live-search',visits:string[]=[];
  await context.route(/^https:/,route=>{
   visits.push(route.request().url());
   if(route.request().url()!==url)return route.abort();
   return route.fulfill({contentType:'text/html',body:
    '<main><search><label>Search docs <input id="query" type="search" name="q" aria-controls="results"></label></search>'+
    '<section id="results" role="status"><h2>Search documentation</h2><ul><li>Old result</li></ul></section></main>'+
    '<script>window.effects=[];const box=document.getElementById("query");'+
    'for(const kind of ["input","submit","keydown","click"]) document.addEventListener(kind,event=>{'+
    'window.effects.push(kind);if(kind==="input"){const query=box.value;setTimeout(()=>{'+
    'document.querySelector("#results h2").textContent="Search results for "+query;'+
    'if(query!=="TypeScript")document.querySelector("#results li").textContent="Fresh documentation";},250)}})</script>'});
  });
  const site=await context.newPage();await site.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   (globalThis as any).livePlannerCalls=0;
   globalThis.fetch=async()=>{(globalThis as any).livePlannerCalls++;throw Error('Unexpected provider call')};
  });
  const run=async(query:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Search this site for '+query);
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const ledger=()=>panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key];
  });
  await run('C++ & React');
  await expect(panel.locator('.result-message')).toContainText('Verified the live search results on this website.');
  await expect(site).toHaveURL(url);
  expect(await site.evaluate(()=>(window as any).effects)).toEqual(['input']);
  expect((await ledger()).attempts).toMatchObject([{operation:'search',phase:'verified',objectiveVerified:true}]);
  expect(JSON.stringify(await ledger())).not.toContain('C++');
  await site.reload();
  await run('TypeScript');
  await expect(panel.locator('.result-message')).toContainText('couldn’t verify its results. It was not repeated.');
  expect(await site.evaluate(()=>(window as any).effects)).toEqual(['input']);
  expect((await ledger()).attempts).toMatchObject([{operation:'search',phase:'uncertain'}]);
  expect(visits.filter(visit=>!visit.endsWith('/favicon.ico'))).toEqual([url,url]);
  expect(await panel.evaluate(()=>(globalThis as any).livePlannerCalls)).toBe(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('Run task displays explicit site suggestions without selecting, submitting or falling back',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-site-suggestions-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://example.org/site-suggestions',visits:string[]=[],destination='https://example.org/guide';
  await context.route(/^https:/,route=>{
   if(route.request().isNavigationRequest())visits.push(route.request().url());
   if(route.request().url()===destination)return route.fulfill({contentType:'text/html',body:'<main><h1>Guide</h1></main>'});
   if(route.request().url()!==url)return route.abort();
   return route.fulfill({contentType:'text/html',body:
    '<main><search><label>Search docs <input id="query" type="search" name="q" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="suggestions"></label></search>'+
    '<ul id="suggestions" role="listbox" aria-label="Search suggestions" hidden></ul></main>'+
    '<script>window.effects=[];const box=document.getElementById("query"),list=document.getElementById("suggestions");'+
    'for(const kind of ["input","submit","keydown","click"]) document.addEventListener(kind,()=>{'+
    'window.effects.push(kind);if(kind==="input"){setTimeout(()=>{list.innerHTML=\'<li role="option"><a href="/guide">Documentation result</a></li>\';'+
    'list.setAttribute("aria-label","Search suggestions for "+box.value);list.hidden=false;box.setAttribute("aria-expanded","true");},120)}})</script>'});
  });
  const site=await context.newPage();await site.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Site suggestions may not use a planner')}});
  const run=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('Show search suggestions for C++ & React on this site');
  await expect(panel.locator('.result-message')).toContainText('Verified fresh search suggestions on this website. Nothing was selected.');
  await expect(site.getByRole('option',{name:'Documentation result'})).toBeVisible();
  expect(await site.evaluate(()=>(window as any).effects)).toEqual(['input']);
  const ledger=await panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key];
  });
  expect(ledger.attempts).toMatchObject([{operation:'search',phase:'verified',objectiveVerified:true}]);
  expect(JSON.stringify(ledger)).not.toMatch(/C\+\+|Documentation result/);
  await site.reload();
  await run('Search this site for C++ & React');
  await expect(panel.locator('.result-message')).toContainText('No unambiguous site search was available');
  expect(await site.evaluate(()=>(window as any).effects)).toEqual([]);
  expect(visits).toEqual([url,url]);

  const select='Select the suggestion titled "Documentation result" for "C++ & React" on this site';
  const review=panel.getByRole('region',{name:'Website access review'});
  const approve=()=>review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await run(select);
  await expect(review).toBeVisible();
  await site.evaluate(()=>{const original=document.querySelector('[role="option"]')!;original.replaceWith(original.cloneNode(true))});
  await approve();
  await expect(panel.locator('.result-message')).toContainText('suggestion changed during review');
  await expect(site).toHaveURL(url);

  await site.reload();
  await run(select);
  await expect(review).toBeVisible();
  await approve();
  await expect(site).toHaveURL(destination);
  await expect(panel.locator('.result-message')).toContainText('Opened the verified suggestion');
  expect(visits).toEqual([url,url,url,destination]);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('Run task verifies headingless site results only after the labeled result list changes',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-labeled-site-search-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://example.org/labeled-search',visits:string[]=[];
  await context.route(/^https:/,route=>{
   if(route.request().isNavigationRequest())visits.push(route.request().url());
   if(route.request().url()!==url)return route.abort();
   return route.fulfill({contentType:'text/html',body:
    '<main><search><label>Search docs <input id="query" type="search" name="q" aria-controls="results"></label></search>'+
    '<div id="results" role="status" aria-label="Search results">'+
    '<ul><li>Old results</li></ul></div></main>'+
    '<script>window.effects=[];const box=document.getElementById("query"),results=document.getElementById("results");'+
    'for(const kind of ["input","submit","keydown","click"]) document.addEventListener(kind,()=>{'+
    'window.effects.push(kind);if(kind!=="input")return;const query=box.value;'+
    'results.setAttribute("aria-label","Search results for "+query);'+
    'if(query==="React")setTimeout(()=>results.querySelector("li").textContent="React cleanup guide",350);'+
    'if(query==="Svelte")setTimeout(()=>results.innerHTML="<p>No results</p>",350);'+
    '})</script>'});
  });
  const site=await context.newPage();await site.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Labeled site results may not use a planner')}});
  const run=async(query:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Search this site for '+query);
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const ledger=()=>panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key];
  });
  const expected='Verified the live search results on this website.';
  await run('React');
  await expect(site.getByText('React cleanup guide')).toBeVisible();
  await expect.poll(async()=>(await ledger()).attempts).toMatchObject([{operation:'search',phase:'verified',objectiveVerified:true}]);
  await expect(panel.locator('.result-message')).toContainText(expected);
  expect(JSON.stringify(await ledger())).not.toContain('React');
  expect(await site.evaluate(()=>(window as any).effects)).toEqual(['input']);
  await site.reload();
  await run('Svelte');
  await expect(site.getByText('No results',{exact:true})).toBeVisible();
  await expect.poll(async()=>(await ledger()).attempts).toMatchObject([{operation:'search',phase:'verified',objectiveVerified:true}]);
  await expect(panel.locator('.result-message')).toContainText(expected);
  expect(await site.evaluate(()=>(window as any).effects)).toEqual(['input']);
  await site.reload();
  await run('TypeScript');
  await expect(site.locator('#results')).toHaveAttribute('aria-label','Search results for TypeScript');
  await expect(panel.locator('.result-message')).toContainText('couldn’t verify its results. It was not repeated.');
  await expect(site.getByText('Old results',{exact:true})).toBeVisible();
  expect((await ledger()).attempts).toMatchObject([{operation:'search',phase:'uncertain'}]);
  expect(await site.evaluate(()=>(window as any).effects)).toEqual(['input']);
  expect(visits).toEqual([url,url,url]);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

for(const mode of ['button','keyboard','keyboard-spa'] as const)test('Run task reviews one exact native Search '+mode+' and never dispatches on cancellation or replacement',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-reviewed-site-search-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://example.org/explicit-search',visits:string[]=[];
  await context.route(/^https:/,route=>{
   if(route.request().isNavigationRequest())visits.push(route.request().url());
   if(route.request().url()!==url)return route.abort();
   return route.fulfill({contentType:'text/html',body:
    '<main><search><label>Query <input id="query" type="search" name="q" aria-controls="results"'+
    (mode!=='button'?' enterkeyhint="search"':'')+'></label>'+
    (mode==='button'?'<button id="native-search" type="button" aria-controls="results">Search</button>':'')+'</search>'+
    '<div id="results" role="status" aria-label="Search results"><ul><li>Old results</li></ul></div></main>'+
    '<script>window.effects=[];const results=document.getElementById("results");'+
    // The synthetic page delegates to its currently mounted input. Another
    // Run task may freshly review a replacement after the earlier approval
    // refused it; a handler closed over the old node would model a broken site.
    'for(const kind of ["input","submit","keydown","click"]) document.addEventListener(kind,event=>{'+
    'const box=document.getElementById("query");window.effects.push(kind+":"+box.value);if('+ (mode==='button'?'kind!=="click"||event.target.id!=="native-search"':
     'kind!=="keydown"||event.key!=="Enter"||event.target!==box')+')return;const query=box.value;'+
    (mode==='keyboard-spa'?'history.replaceState(null,"",location.pathname+"?q="+encodeURIComponent(query));':'')+
    'results.setAttribute("aria-label","Search results for "+query);'+
    'setTimeout(()=>results.querySelector("li").textContent="React cleanup guide",250);'+
    '})</script>'});
  });
  const site=await context.newPage();await site.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Approved site search may not use a planner')}});
  const effectLog=()=>site.evaluate(()=>(window as any).effects);
  const review=panel.getByRole('region',{name:'Website search review'});
  const submit=review.getByRole('button',{name:'Search this website once'});
  const run=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Search this site for C++ & React');
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(review).toBeVisible();
   await expect(review).toContainText('C++ & React');
   await expect(review).toContainText(mode==='button'?'Search button':'Press Enter in the website search box');
   await expect(review).toContainText('https://example.org');
   await expect(site.locator('#query')).toHaveValue('');
   expect(await effectLog()).toEqual([]);
  };
  const ledger=()=>panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key];
  });

  await run();
  await review.getByRole('button',{name:'Cancel'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('Website search canceled. No search was sent.');
  expect(await effectLog()).toEqual([]);

  await run();
  const selector=mode==='button'?'#native-search':'#query';
  await site.locator(selector).evaluate(node=>node.replaceWith(node.cloneNode(true)));
  await submit.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('No unambiguous site search was available');
  expect(await effectLog()).toEqual([]);
  expect((await ledger()).attempts).toMatchObject([{operation:'search',phase:'not_dispatched'}]);

  await run();
  await submit.evaluate((button:HTMLButtonElement)=>{button.click();button.click()});
  await expect(site.getByText('React cleanup guide')).toBeVisible();
  await expect(panel.locator('.result-message')).toContainText('Verified the live search results on this website.');
  await expect(site.locator('#query')).toHaveValue('C++ & React');
  expect(await effectLog()).toEqual([(mode==='button'?'click':'keydown')+':C++ & React']);
  expect((await ledger()).attempts).toMatchObject([{operation:'search',phase:'verified',objectiveVerified:true}]);
  expect(JSON.stringify(await ledger())).not.toContain('C++');
  expect(visits).toEqual([url]);
  await expect(site).toHaveURL(mode==='keyboard-spa'?url+'?q='+encodeURIComponent('C++ & React'):url);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('a reviewed keyboard script reconciles one same-path query update and rejects injected SPA state',async({page})=>{
 const url='https://example.org/spa';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><search><input id="query" type="search" name="q" enterkeyhint="search" aria-controls="results"></search>'+
  '<div id="results" role="status" aria-label="Search results"><ul><li>Old results</li></ul></div></main>'+
  '<script>const box=document.querySelector("input"),r=document.querySelector("#results");'+
  'window.count=0;box.addEventListener("keydown",e=>{if(e.key!=="Enter")return;window.count++;'+
  'history.replaceState(null,"",location.pathname+"?q="+encodeURIComponent(box.value));'+
  'r.setAttribute("aria-label","Search results for "+box.value);r.querySelector("li").textContent="Fresh React docs";});</script>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.fixtureSearch=('+scriptedSiteSearch.toString()+')'});
 const run=(step:string)=>page.evaluate(({url,step})=>(globalThis as any).fixtureSearch(
  url,'React','c03517ca-7bb8-4943-96d3-2e50558703c0',step),{url,step});
 expect(await run('capture')).toBe('review_keyboard');
 expect(await run('dispatch_approved_keyboard')).toBe('dispatched');
 expect(await page.evaluate(()=>location.href)).toBe(url+'?q=React');
 await page.evaluate(()=>history.replaceState(null,'','?q=React&injected=1'));
 expect(await run('verify')).toBe('unavailable');
 await page.evaluate(()=>history.replaceState(null,'','?q=React'));
 expect(await run('verify')).toBe('pending');
 expect(await run('verify')).toBe('verified');
 expect(await page.evaluate(()=>(globalThis as any).count)).toBe(1);
});
