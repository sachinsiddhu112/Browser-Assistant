import {approveLink} from './review-destination';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {inspectCatalogPage,nextCatalogPage,verifiesAdjacentCatalog} from '../../apps/extension/core/agent/catalog-pagination';

const origin='https://example.org';
const markup=(sourcePath:string,path:string)=>'<main><ul aria-label="Reference articles"><li><a href="'+
 (path.includes('/page/2')?'/fault-guide': '/intro')+'">'+(path.includes('/page/2')?'Fault tolerance':'Introduction')+
 '</a></li></ul><nav aria-label="Pagination">'+(path.includes('/page/2')?
 '<a rel="prev" href="'+(sourcePath.includes('bad')?'/unrelated':sourcePath)+'">Previous page</a><a rel="next" href="'+sourcePath+'/page/3">Next page</a>':
 '<a id="next" rel="next" href="'+sourcePath+'/page/2">Next page</a>')+'</nav></main>';

test('adjacent catalog proof uses stable rendered identities and an exact linked predecessor',async({page})=>{
 const source=origin+'/catalog',destination=source+'/page/2';
 await page.route(origin+'/**',route=>{
  const path=new URL(route.request().url()).pathname;
  return route.fulfill({contentType:'text/html',body:markup('/catalog',path)});
 });
 await page.goto(source);
 const add=()=>page.addScriptTag({content:'globalThis.inspectCatalog=('+inspectCatalogPage.toString()+')'});
 const capture=(url:string)=>page.evaluate(url=>(globalThis as any).inspectCatalog(url),url);
 await add();
 const before=await capture(source);
 expect(nextCatalogPage(source,before)).toBe(destination);
 expect(nextCatalogPage(source,{...before,next:{...before.next,url:source+'/page/3'}})).toBeUndefined();
 await page.locator('#next').evaluate(link=>link.replaceWith(link.cloneNode(true)));
 expect((await capture(source)).next.witness).not.toBe(before.next.witness);
 await page.goto(destination);await add();
 const after=await capture(destination);
 expect(verifiesAdjacentCatalog(source,before,after)).toBe(true);
 expect(verifiesAdjacentCatalog(source,before,{...after,items:before.items})).toBe(false);
 expect(verifiesAdjacentCatalog(source,before,{...after,prev:{...after.prev,url:origin+'/unrelated'}})).toBe(false);
});

test('Run task opens one reviewed next catalog page, then only its verified item',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-catalog-pagination-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const visits:string[]=[];
  await context.route(/^https?:\/\//,route=>route.abort());
  await context.route(origin+'/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(route.request().isNavigationRequest())visits.push(path);
   return route.fulfill({contentType:'text/html',body:path==='/fault-guide'?'<main>Fault tolerance guide</main>':
    markup(path.startsWith('/catalog-bad')?'/catalog-bad':'/catalog',path)});
  });
  const site=await context.newPage();await site.goto(origin+'/catalog');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Pagination must not call a provider')}});
  const run=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const request=async()=>{
   await run('Open the link titled Fault tolerance');
   await expect(panel.getByRole('button',{name:'Open and continue'})).toBeVisible();
  };
  const approve=()=>panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  const receipts=()=>panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key].attempts;
  });
  await run('Open the link titled Fault tolerance on this page');
  await expect(panel.locator('.result-message')).toContainText('No visible item had that exact title');
  await expect(panel.getByRole('button',{name:'Open and continue'})).toHaveCount(0);
  await request();
  await site.locator('#next').evaluate(node=>node.replaceWith(node.cloneNode(true)));
  await approve();
  await expect(panel.locator('.result-message')).toContainText('Catalog expansion was not run.');
  await expect(site).toHaveURL(origin+'/catalog');
  expect(await receipts()).toMatchObject([{operation:'navigate',phase:'not_dispatched'}]);
  await request();await approve();
  await approveLink(panel,origin+'/fault-guide');
  await expect(site).toHaveURL(origin+'/fault-guide');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(await receipts()).toMatchObject([
   {operation:'navigate',phase:'verified',objectiveId:'o1'},
   {operation:'resolve_item',phase:'verified',objectiveId:'o1'},
   {operation:'open_link',phase:'verified',objectiveId:'o1',objectiveVerified:true}]);
  const completed=await receipts();
  expect(new Set(completed.map((row:{actionId:number})=>row.actionId)).size).toBe(3);
  expect(completed.slice(0,2).every((row:{objectiveVerified?:boolean})=>!row.objectiveVerified)).toBe(true);
  await site.goto(origin+'/catalog-bad');
  await request();await approve();
  await expect(site).toHaveURL(origin+'/catalog-bad/page/2');
  await expect(panel.locator('.result-message')).toContainText('No item was opened and the action was not repeated.');
  expect(await receipts()).toMatchObject([{operation:'navigate',phase:'uncertain'}]);
  expect(visits).toEqual(['/catalog','/catalog/page/2','/fault-guide','/catalog-bad','/catalog-bad/page/2']);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
