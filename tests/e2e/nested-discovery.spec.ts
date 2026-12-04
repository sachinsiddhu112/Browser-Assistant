import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {discoverRenderedExactLink} from '../../apps/extension/core/agent/named-discovery';

test('reveals a distinct descriptive match only in the trusted nested scroller',async({page})=>{
 const url='https://example.com/catalog';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><div id="catalog" style="height:100px;overflow-y:auto"><div style="height:220px">Older content</div>'+
  '<a href="https://example.com/redis">Guide to Redis persistence in practice</a>'+
  '<div style="height:300px">Later content</div></div><footer style="height:1600px">Footer</footer></main>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const inspect=(approved:unknown=null)=>page.evaluate(({url,approved})=>
  (globalThis as any).findFixture(url,'Redis persistence',approved,'description',true),{url,approved});
 const row=await inspect();
 expect(row).toMatchObject({kind:'offscreen',url:'https://example.com/redis',direction:'down',viewportKey:expect.stringMatching(/^container:/)});
 expect(await inspect({...row,viewportKey:'document'})).toEqual({kind:'not_dispatched'});
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#catalog')!.scrollTop])).toEqual([0,0]);
 await page.locator('#catalog a').first().evaluate(el=>el.replaceWith(el.cloneNode(true)));
 expect(await inspect(row)).toEqual({kind:'not_dispatched'});
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#catalog')!.scrollTop])).toEqual([0,0]);
 const clonedAnchor=await inspect();
 expect(clonedAnchor.targetKey).not.toBe(row.targetKey);
 await page.locator('#catalog').evaluate(el=>el.replaceWith(el.cloneNode(true)));
 expect(await inspect(row)).toEqual({kind:'not_dispatched'});
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#catalog')!.scrollTop])).toEqual([0,0]);
 const replacement=await inspect();
 expect(replacement.viewportKey).not.toBe(row.viewportKey);
 expect(await inspect(replacement)).toEqual({kind:'verified'});
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#catalog')!.scrollTop])).toEqual([0,expect.any(Number)]);
 expect(await inspect()).toMatchObject({kind:'rendered',url:'https://example.com/redis'});
});

test('expands only the pinned lazy viewport and refuses an identical replacement',async({page})=>{
 const url='https://example.com/lazy';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><div id="list" style="height:100px;overflow-y:auto;position:relative"><a href="/intro">Introduction</a>'+
  '<div style="height:600px"></div></div><footer style="height:1600px">Footer</footer></main>'+
  '<script>document.querySelector("#list").addEventListener("scroll",function(){'+
  'this.insertAdjacentHTML("beforeend",\'<a href="/redis" style="position:absolute;top:130px">Redis guide</a>\');'+
  '},{once:true});</script>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const inspect=(approved:unknown=null)=>page.evaluate(({url,approved})=>
  (globalThis as any).findFixture(url,'Redis guide',approved,'title',true),{url,approved});
 const listing=await inspect();
 expect(listing).toMatchObject({kind:'missing',canExpand:true,expansionViewport:expect.stringMatching(/^container:/)});
 const approved={viewportKey:listing.expansionViewport,prefix:listing.prefix};
 expect(await inspect(approved)).toEqual({kind:'verified'});
 expect(await inspect()).toMatchObject({kind:'rendered',prefix:expect.arrayContaining(listing.prefix)});
 expect(await page.evaluate(()=>scrollY)).toBe(0);
 await page.reload();
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const initial=await inspect();
 await page.locator('#list').evaluate(el=>el.replaceWith(el.cloneNode(true)));
 expect(await inspect({viewportKey:initial.expansionViewport,prefix:initial.prefix})).toEqual({kind:'not_dispatched'});
 expect(await page.locator('#list').evaluate(el=>el.scrollTop)).toBe(0);
});

test('a staged follow-up scroll requires the complete confirmed census at dispatch',async({page})=>{
 const url='https://example.com/stages';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><div id="list" style="height:100px;overflow-y:auto"><a href="/initial">Initial guide</a>'+
  '<div style="height:800px"></div></div></main>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const inspect=(approved:unknown=null)=>page.evaluate(({url,approved})=>
  (globalThis as any).findFixture(url,'Missing guide',approved,'title',true),{url,approved});
 const initial=await inspect();
 expect(await inspect({viewportKey:initial.expansionViewport,prefix:initial.prefix})).toEqual({kind:'verified'});
 const list=page.locator('#list');
 await list.evaluate(el=>el.insertAdjacentHTML('beforeend','<a href="/new">New stage</a>'));
 const staged=await inspect();
 expect(staged).toMatchObject({kind:'missing',completePrefix:true,prefix:[initial.prefix[0],expect.any(String)]});
 const approved={viewportKey:staged.expansionViewport,prefix:staged.prefix,completePrefix:true};
 const before=await list.evaluate(el=>el.scrollTop);
 await list.evaluate(el=>el.insertAdjacentHTML('beforeend','<a href="/late">Late mutation</a>'));
 expect(await inspect(approved)).toEqual({kind:'not_dispatched'});
 expect(await list.evaluate(el=>el.scrollTop)).toBe(before);
 await list.evaluate(el=>el.lastElementChild!.remove());
 expect(await inspect(approved)).toEqual({kind:'verified'});
 expect(await list.evaluate(el=>el.scrollTop)).toBeGreaterThan(before);
});

test('a description is evidence only for a unique rendered same-card link',async({page})=>{
 const url='https://example.org/catalog';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><ul><li><a href="/other" aria-describedby="target-desc">Other guide</a></li>'+
  '<li><a href="/guide" aria-describedby="target-desc">Repository guide</a><p id="target-desc">Explore Redis persistence modes.</p></li>'+
  '<li><a href="/hidden" aria-describedby="hidden-desc">Decoy</a><p id="hidden-desc" hidden>Redis persistence</p></li></ul></main>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.describeFixture=('+discoverRenderedExactLink.toString()+')'});
 const inspect=()=>page.evaluate(url=>(globalThis as any).describeFixture(url,'Redis persistence',null,'description',true),url);
 expect(await inspect()).toMatchObject({kind:'rendered',url:'https://example.org/guide'});
 await page.locator('main ul').evaluate(node=>node.insertAdjacentHTML('beforeend',
  '<li><a href="/second" aria-describedby="second-desc">Another topic</a><p id="second-desc">A Redis persistence tutorial.</p></li>'));
 expect(await inspect()).toMatchObject({kind:'ambiguous'});
 await page.locator('#target-desc').evaluate(node=>node.hidden=true);
 expect(await inspect()).toMatchObject({kind:'rendered',url:'https://example.org/second'});
});

test('a same-URL cloned link cannot inherit the staged discovery prefix',async({page})=>{
 const url='https://example.org/cloned-anchor';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><div id="list" style="height:100px;overflow-y:auto"><a href="/intro">Introduction</a>'+
  '<div style="height:800px"></div></div></main>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const inspect=(approved:unknown=null)=>page.evaluate(({url,approved})=>
  (globalThis as any).findFixture(url,'Missing guide',approved,'title',true),{url,approved});
 const baseline=await inspect();
 await page.locator('#list a').evaluate(node=>node.replaceWith(node.cloneNode(true)));
 expect(await inspect({viewportKey:baseline.expansionViewport,prefix:baseline.prefix})).toEqual({kind:'not_dispatched'});
 expect(await page.locator('#list').evaluate(node=>node.scrollTop)).toBe(0);
});

test('Run task reviews a link grounded in its visible same-card description and rejects changed evidence',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-description-discovery-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://example.com',catalog=origin+'/catalog',visits:string[]=[];
  await context.route(/^https?:\/\//,route=>route.abort());
  await context.route(origin+'/**',route=>{
   if(route.request().isNavigationRequest())visits.push(route.request().url());
   return route.fulfill({contentType:'text/html',body:route.request().url()===catalog?
    '<main><ul><li><a href="/decoy" aria-describedby="description">Wrong item</a></li>'+
    '<li><a href="/guide" aria-describedby="description">Database guide</a><p id="description">Learn Redis persistence.</p></li></ul></main>':
    '<main><h1>Verified database guide</h1></main>'});
  });
  const site=await context.newPage();await site.goto(catalog);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   globalThis.fetch=async()=>{throw Error('Rendered card description stays local')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=>{
    throw Error('Explicit description needs no planner');
   }}});
  });
  const review=panel.getByRole('button',{name:'Open and continue'});
  const run=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Open the article about Redis persistence on this page');
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(review).toBeVisible();
  };
  await run();
  await site.locator('#description').evaluate(node=>node.textContent='Learn about JavaScript.');
  await review.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('No link opened.');
  await expect(site).toHaveURL(catalog);
  expect(visits).toEqual([catalog]);
  await site.locator('#description').evaluate(node=>node.textContent='Learn Redis persistence.');
  await run();
  await site.locator('#description').evaluate(node=>node.replaceWith(node.cloneNode(true)));
  await review.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('No link opened.');
  await expect(site).toHaveURL(catalog);
  expect(visits).toEqual([catalog]);
  await run();
  await review.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL(origin+'/guide');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(visits).toEqual([catalog,origin+'/guide']);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
