import {step,stubOrderedPlan} from './ordered-fixtures';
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
  // Drive the URL in a page-level fixture before releasing the Chrome API call.
  // This avoids the initial request attaching to DevTools after a live load.
  await worker.evaluate(()=>{
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(!options.url?.startsWith('https://mail.google.com/')&&!options.url?.startsWith('https://www.google.com/search?'))return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{(globalThis as any).orderedNavigationFixture={
     url:options.url, release:()=>{delete (globalThis as any).orderedNavigationFixture;resolve(tab)},
    }});
   };
  });
  const fixtureUrl=()=>worker.evaluate(()=>(globalThis as any).orderedNavigationFixture?.url);
  const release=()=>worker.evaluate(()=>(globalThis as any).orderedNavigationFixture?.release());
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
    if(!options.url?.startsWith('https://www.google.com/search?'))return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{(globalThis as any).orderedSearchFixture={
     url:options.url,release:()=>{delete (globalThis as any).orderedSearchFixture;resolve(tab)},
    }});
   };
  });
  const searchUrl=()=>panel.evaluate(()=>(globalThis as any).orderedSearchFixture?.url??'');
  await stubOrderedPlan(panel,{
   'Could you pull up Gmail in a new tab?':[step('open','Gmail','new')],
   'Open the Forgeworks website in the same tab':[step('open','Forgeworks','current')],
   'Open Gmail in a new tab':[step('open','Gmail','new')],
  });
  const run=async(command:string,active=source)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await active.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const mailTab=context.waitForEvent('page');
  await run('Could you pull up Gmail in a new tab?');
  const mail=await mailTab;
  await expect.poll(fixtureUrl).toBe('https://mail.google.com/');
  await mail.route('https://mail.google.com/**',r=>{mailVisits++;return r.fulfill({contentType:'text/html',body:'<main><h1>Gmail destination fixture</h1></main>'})});
  await mail.goto('https://mail.google.com/');
  await release();
  await expect(mail).toHaveURL('https://mail.google.com/');
  await expect(mail.getByRole('heading',{name:'Gmail destination fixture'})).toBeVisible();
  await expect(panel.locator('.result-message')).toContainText('in a new tab');
  await expect(source).toHaveURL('https://example.com/');
  const total=context.pages().length;
  const searchPage=context.waitForEvent('page');
  await run('Open the Forgeworks website in the same tab');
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
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.blockedOrigins':['https://mail.google.com']}));
  await run('Open Gmail in a new tab');
  await expect(panel.getByRole('alert')).toContainText('website is blocked');
  expect(mailVisits).toBe(1);
  expect(context.pages()).toHaveLength(total);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
