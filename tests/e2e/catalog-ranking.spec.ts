import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('Run task ranks one inspected product collection without inferring a site-wide minimum',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-catalog-ranking-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://example.com';
  const item=(title:string,price:string)=>'<li><a href="/'+title.toLowerCase()+'">'+title+'</a> <span itemprop="price">'+price+'</span></li>';
  await context.route(origin+'/**',route=>route.fulfill({contentType:'text/html',body:
   '<main><ul>'+item('Alpha','USD 19.99')+item('Beta','USD 12.99')+'</ul>'+
   '<ul id="other" hidden>'+item('Gamma','USD 1.99')+'</ul></main>'}));
  const page=await context.newPage();
  await page.goto(origin+'/catalog');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Ranking must stay local')}});
  const run=async(goal='Identify the cheapest product on this page')=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await page.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run();
  await expect(panel.locator('.result-message')).toContainText('Lowest price among 2 inspected items: Beta (USD 12.99)');
  await page.evaluate(()=>document.getElementById('other')!.hidden=false);
  await run();
  await expect(panel.locator('.result-message')).toContainText('couldn’t verify a unique ranking');
  await page.evaluate(()=>{
   document.querySelector('main')!.innerHTML='<ol><li><a href="/owner/alpha">Alpha</a> <a href="/owner/alpha/stargazers">42 stars</a></li>'+
    '<li><a href="/owner/beta">Beta</a> <a href="/owner/beta/stargazers">912 stars</a></li></ol>';
  });
  await run('Which repository has the most stars on this page?');
  await expect(panel.locator('.result-message')).toContainText('Most stars among 2 inspected items: Beta (912 stars)');
  await expect(page).toHaveURL(origin+'/catalog');
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
