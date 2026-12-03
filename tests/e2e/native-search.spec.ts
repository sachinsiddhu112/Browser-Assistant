import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('website-native search uses one exact same-site GET and does not submit page controls or contact a planner',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-native-search-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const attempts:string[]=[];
  await context.route('https://www.google.com/search?**',r=>{attempts.push('public');return r.abort()});
  await context.route('https://example.org/docs/start',r=>r.fulfill({contentType:'text/html',body:
   '<main><h1>Public documentation</h1><form method="GET" action="/docs/search"><label>Search docs <input type="search" name="q"></label><button>Search</button></form></main>'}));
  await context.route('https://example.org/docs/search?**',r=>{
   attempts.push(r.request().method()+':'+new URL(r.request().url()).searchParams.get('q'));
   return r.fulfill({contentType:'text/html',body:'<main><h1>Search results for C++ &amp; React</h1><a href="/docs/result">Documentation</a></main>'});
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
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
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
  // A matching URL alone is not proof that the new query rendered.
  await context.route('https://example.org/docs/search?**',r=>{
   attempts.push(r.request().method()+':'+new URL(r.request().url()).searchParams.get('q'));
   return r.fulfill({contentType:'text/html',body:'<main><h1>Search results for C++ &amp; React</h1></main>'});
  });
  await page.goto('https://example.org/docs/start');
  await panel.getByRole('textbox',{name:'Command'}).fill('Search this site for TypeScript');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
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
