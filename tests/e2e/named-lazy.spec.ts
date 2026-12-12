import {approveLink} from './review-destination';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

for(const nested of [false,true])test('named discovery includes lazy appended links but refuses a replaced catalog anchor ('+(nested?'nested':'document')+')',async()=>{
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
    `<!doctype html><main><h1>Catalog</h1><div id="catalog" style="${nested?'position:relative;height:150px;overflow-y:auto':''}">
    <a id="anchor" href="/intro">Introduction</a>
    <div style="height:3400px"></div><div id="late" style="position:absolute;top:${nested?'140px':'800px'}"></div>
    </div></main>
    <script>const scroller=${nested?"document.getElementById('catalog')":"window"};
    scroller.addEventListener('scroll',function reveal(){
     if(!(${nested?'scroller.scrollTop':'scrollY'}))return;
     ${path==='/drift'?"document.querySelector('#anchor').textContent='Replacement';":""}
     ${nested?"document.documentElement.dataset.windowScroll=String(scrollY);":""}
     document.querySelector('#late').innerHTML='<a href="/target">Session renewal guide</a>';
     scroller.removeEventListener('scroll',reveal);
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
  await approveLink(panel,'https://example.com/target');
  await expect(page).toHaveURL('https://example.com/target');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  await run('drift');
  await expect(panel.locator('.result-message')).toContainText('earlier link identities changed');
  await expect(page).toHaveURL('https://example.com/drift');
  if(nested){
   expect(await page.locator('html').getAttribute('data-window-scroll')).toBe('0');
   expect(await page.locator('#catalog').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  }
  expect(opened).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
