import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('named discovery includes lazy appended links but refuses a replaced catalog anchor',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-lazy-title-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  let opened=0;
  await context.route('https://example.com/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/target')opened++;
   return route.fulfill({contentType:'text/html',body:path==='/target'?'<main><h1>Target opened</h1></main>':
    `<!doctype html><main><h1>Catalog</h1><a id="anchor" href="/intro">Introduction</a>
    <div style="height:3400px"></div><div id="late" style="position:absolute;top:800px"></div></main>
    <script>addEventListener('scroll',function reveal(){
     if(!scrollY)return;
     ${path==='/drift'?"document.querySelector('#anchor').textContent='Replacement';":""}
     document.querySelector('#late').innerHTML='<a href="/target">Session renewal guide</a>';
     removeEventListener('scroll',reveal);
    });</script>`});
  });
  const page=await context.newPage(),panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Lazy named discovery must stay local')}});
  const command='Open the link titled Session renewal guide on this page';
  const run=async(path:string)=>{
   await page.goto('https://example.com/'+path);
   await expect(page.locator('#late')).toBeEmpty();
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('stable');
  await expect(page).toHaveURL('https://example.com/target');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  await run('drift');
  await expect(panel.locator('.result-message')).toContainText('earlier link identities changed');
  await expect(page).toHaveURL('https://example.com/drift');
  expect(opened).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
