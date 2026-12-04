import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('Run task distinguishes a matched heading, bounded negative and unknown without inference or browser effects',async()=>{
 const temp=await mkdtemp(resolve(tmpdir(),'assistant-conditional-read-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(temp,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://example.org';
  const body={
   '/present':'<main><h2>Install</h2><p>First eligible paragraph.</p><form><p>PRIVATE-FORM-COPY</p></form><p>Second eligible paragraph.</p><p>Out of scope.</p></main>',
   '/missing':'<main><h2>Install elsewhere</h2><p>Nothing under the exact heading.</p><h2 hidden>Install</h2></main>',
   '/unknown':'<main aria-busy="true"><h2>Install</h2><p>INCOMPLETE-RENDER</p></main>',
  };
  let navigations=0;
  await context.route(origin+'/**',route=>{
   navigations++;return route.fulfill({contentType:'text/html',body:body[new URL(route.request().url()).pathname as keyof typeof body]??'<main>Unplanned URL</main>'});
  });
  const page=await context.newPage(),panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const calls={local:0,cloud:0};
   Object.assign(globalThis,{conditionalFixture:calls});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>{calls.local++;throw Error('Conditional read must not invoke a model')}}});
   globalThis.fetch=async()=>{calls.cloud++;throw Error('Conditional read must not use cloud')};
  });
  const tabs=context.pages().length;
  const result=panel.locator('.result-message');
  const run=async(goal='If the heading “Install” is visible on this page, show me the next two paragraphs.')=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };

  await page.goto(origin+'/present');await run();
  await expect(result).toContainText('The heading “Install” was visible.');
  await expect(result).toContainText('First eligible paragraph.');
  await expect(result).toContainText('Second eligible paragraph.');
  await expect(result).not.toContainText(/PRIVATE-FORM-COPY|Out of scope/);
  await expect(page).toHaveURL(origin+'/present');

  await page.goto(origin+'/missing');await run();
  await expect(result).toContainText('I skipped the quote.');
  await expect(result).not.toContainText('Nothing under the exact heading.');
  await expect(page).toHaveURL(origin+'/missing');

  await page.goto(origin+'/unknown');await run();
  await expect(result).toContainText('couldn’t establish whether that heading was present');
  await expect(result).not.toContainText('INCOMPLETE-RENDER');
  await expect(page).toHaveURL(origin+'/unknown');

  await run('Close this tab only if the heading “Install” is visible.');
  await expect(result).toContainText('No action ran.');
  expect(context.pages()).toHaveLength(tabs);
  expect(navigations).toBe(3);
  expect(await panel.evaluate(()=>(globalThis as any).conditionalFixture)).toEqual({local:0,cloud:0});
 }finally{await context.close();await rm(temp,{recursive:true,force:true})}
});
