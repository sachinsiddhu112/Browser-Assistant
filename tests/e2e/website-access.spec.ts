import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('broad access is optional and revocable; checkout content does not reach the planner',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-website-access-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:
   r.request().url().endsWith('/portal')?'<main><h1>Private checkout fixture</h1><input autocomplete="cc-number" value="4111111111111111"></main>':'<main><h1>Public page</h1></main>'}));
  const site=await context.newPage();await site.goto('https://example.com/portal');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  // Reload once with permission APIs wrapped at document start. The Chrome
  // dialog itself is not being automated: these are UI intent assertions.
  await panel.addInitScript(()=>{
   const g=globalThis as any;
   g.accessFixture={broad:false,requests:[],removals:[],cloud:0};
   chrome.permissions.contains=async()=>g.accessFixture.broad;
   chrome.permissions.request=async scope=>{g.accessFixture.requests.push(scope);g.accessFixture.broad=true;return true};
   chrome.permissions.remove=async scope=>{g.accessFixture.removals.push(scope);g.accessFixture.broad=false;return true};
   g.fetch=async()=>{g.accessFixture.cloud++;throw Error('Private content must never reach the planner')};
  });
  await panel.reload();
  const state=()=>panel.evaluate(()=>(globalThis as any).accessFixture);
  await expect(panel.getByRole('heading',{name:'Choose how Browser Assistant can access websites'})).toBeVisible();
  await expect(panel.getByText('Per-site access',{exact:true})).toBeVisible();
  await expect(panel.getByText(/Chrome’s all-sites grant does not exclude those pages/)).toBeVisible();
  expect((await state()).requests).toEqual([]);
  await panel.getByRole('button',{name:'Allow all HTTPS sites'}).click();
  await expect(panel.getByRole('heading',{name:'Choose how Browser Assistant can access websites'})).toHaveCount(0);
  const access=panel.locator('details').filter({has:panel.getByText('Website access',{exact:true})});
  if(!await access.evaluate((el:HTMLDetailsElement)=>el.open))await access.locator('summary').click();
  await expect(panel.getByText('All HTTPS sites',{exact:true})).toBeVisible();
  expect((await state()).requests).toEqual([{origins:['https://*/*']}]);
  const submit=async(input:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(input);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await submit('Summarize this page');
  await expect(panel.getByRole('alert')).toContainText('does not read or operate payment');
  expect((await state()).cloud).toBe(0);
  await site.goto('https://example.com/shop/checkout');
  await submit('Inspect page');
  await expect(panel.locator('.result-message')).toContainText('does not read or operate payment');
  await site.goto('https://example.com/public');
  await submit('Inspect page');
  await expect(panel.locator('.result-message')).toContainText('Observed');
  await panel.getByRole('button',{name:'Turn off all-sites access'}).click();
  await expect(panel.getByText('Per-site access',{exact:true})).toBeVisible();
  expect((await state()).removals).toEqual([{origins:['https://*/*']}]);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
