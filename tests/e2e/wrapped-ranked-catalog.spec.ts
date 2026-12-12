import {approveLink} from './review-destination';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {scrollObservedRankedList,semanticPage} from '../../apps/extension/core/agent/semantic-page';

const origin='https://example.com';
const fixture=(address:string,drift=false)=>`<!doctype html><style>
 body{margin:0} #port{height:192px;overflow:auto;overflow-anchor:none}
 #articles{height:640px;position:relative;list-style:none;padding:0;margin:0}
 #articles li{position:absolute;height:64px;left:0;right:0} #articles a{display:block;height:64px}
 </style><main><div id="port"><ol id="articles" aria-label="Articles"></ol></div></main><footer style="height:1500px"></footer>
 <script>
 const viewport=document.getElementById('port'),articles=document.getElementById('articles');
 const draw=(positions,changed)=>articles.innerHTML=positions.map(n=>{
  const key=changed&&n===3?'other':n;
  return '<li aria-posinset="'+n+'" aria-setsize="10" style="top:'+((n-1)*64)+'px">'+
   '<a href="${address}/article-'+key+'">Verified article '+key+'</a></li>';
 }).join('');
 draw([1,2,3,4,5],false);
 viewport.addEventListener('scroll',()=>{if(viewport.scrollTop>90)draw([3,4,5],${drift});});
 </script>`;

test('rank evidence excludes clipped rows and a replacement viewport cannot inherit a reserved scroll',async({page})=>{
 const url=origin+'/catalog-ranks';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:fixture(origin)}));
 await page.goto(url);
 await page.addScriptTag({content:`globalThis.observeRanks=(${semanticPage.toString()});globalThis.moveRanks=(${scrollObservedRankedList.toString()});`});
 const observe=(id:string)=>page.evaluate(({url,id})=>(globalThis as any).observeRanks(url,{kind:'observe',id}),{url,id});
 const move=(id:string,group:string)=>page.evaluate(({url,id,group})=>(globalThis as any).moveRanks(url,id,group),{url,id,group});
 const old=await observe('old');
 expect(old.items.map((row:any)=>row.logicalRank?.position)).toEqual([1,2,3]);
 const group=old.items[0].groupId;
 await page.locator('#port').evaluate(el=>{
  const replacement=el.cloneNode(false);
  replacement.appendChild(el.firstElementChild!);el.replaceWith(replacement);
 });
 expect(await move('old',group)).toBe('not_dispatched');
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#port')!.scrollTop])).toEqual([0,0]);
 expect((await observe('replacement')).items[0].groupId).not.toBe(group);
 await page.reload();
 await page.addScriptTag({content:`globalThis.observeRanks=(${semanticPage.toString()});globalThis.moveRanks=(${scrollObservedRankedList.toString()});`});
 const original=await observe('original'),freshGroup=original.items[0].groupId;
 expect(await move('original',freshGroup)).toBe('verified');
 const next=await observe('next');
 expect(next.items.slice(0,2).map((row:any)=>[row.groupId,row.logicalRank.position])).toEqual([[freshGroup,3],[freshGroup,4]]);
 expect(await page.evaluate(()=>scrollY)).toBe(0);
});

test('unranked catalog identity follows its DOM group, not its ordinal among observed groups',async({page})=>{
 const url=origin+'/unranked-list-identity';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><ul id="current"><li><a href="/intro">Introduction</a></li></ul></main>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.captureGroup=('+semanticPage.toString()+')'});
 const capture=(id:string)=>page.evaluate(({url,id})=>(globalThis as any).captureGroup(url,{kind:'observe',id}),{url,id});
 const group=(await capture('initial')).items[0].groupId;
 await page.locator('main').evaluate(main=>main.insertAdjacentHTML('afterbegin','<ul><li><a href="/separate">Separate group</a></li></ul>'));
 const reordered=(await capture('separate')).items;
 expect(reordered[1].groupId).toBe(group);
 expect(reordered[0].groupId).not.toBe(group);
 await page.locator('#current').evaluate(node=>node.replaceWith(node.cloneNode(true)));
 const replaced=(await capture('replaced')).items;
 expect(replaced[1]).toMatchObject({title:'Introduction',url:origin+'/intro'});
 expect(replaced[1].groupId).not.toBe(group);
});

test('unknown ranks in a clipped catalog do not inherit visible list positions',async({page})=>{
 const url=origin+'/catalog-ranks';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:fixture(origin)}));
 await page.goto(url);
 await page.addScriptTag({content:`globalThis.observeRanks=(${semanticPage.toString()});globalThis.moveRanks=(${scrollObservedRankedList.toString()});`});
 const observe=(id:string)=>page.evaluate(({url,id})=>(globalThis as any).observeRanks(url,{kind:'observe',id}),{url,id});
 const first=await observe('initial'),group=first.items[0].groupId;
 await page.locator('#articles li').first().evaluate(row=>row.setAttribute('aria-posinset','2'));
 expect(await page.evaluate(({url,group})=>(globalThis as any).moveRanks(url,'initial',group),{url,group})).toBe('not_dispatched');
 await page.locator('#articles li').evaluateAll(rows=>rows.slice(0,3).forEach(row=>{
  row.removeAttribute('aria-posinset');row.removeAttribute('aria-setsize');
 }));
 // The remaining explicit ranks are below the clipped viewport. Their
 // presence must still prevent implicit positions for the visible rows.
 const unrated=await observe('missing');
 expect(unrated.items).toHaveLength(3);
 expect(unrated.items.every((row:any)=>row.logicalRank===null)).toBe(true);
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#port')!.scrollTop])).toEqual([0,0]);
});

test('Run task opens only the fourth ranked article inside its enclosing viewport',async()=>{
 const profile=await mkdtemp(resolve(tmpdir(),'assistant-wrapped-ranked-catalog-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=browser.serviceWorkers()[0]??await browser.waitForEvent('serviceworker');
  const visits:string[]=[];
  await browser.route(origin+'/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path.startsWith('/article-')){
    visits.push(path);
    return route.fulfill({contentType:'text/html',body:'<main>Reached article</main>'});
   }
   return route.fulfill({contentType:'text/html',body:fixture(origin,path.endsWith('drift'))});
  });
  const site=await browser.newPage();await site.goto(origin+'/catalog-ranks');
  const panel=await browser.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.assign(globalThis,{rankProviderCalls:0});
   globalThis.fetch=async()=>{(globalThis as any).rankProviderCalls++;throw Error('Unexpected provider call')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
  });
  const run=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Open the fourth item in this tab');
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run();
  await approveLink(panel,origin+'/article-4');
  await expect(site).toHaveURL(origin+'/article-4');
  await expect(panel.getByRole('status')).toContainText('Opened Verified article 4');
  const operations=await panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return ((await chrome.storage.session.get(key))[key]?.attempts??[]).filter((row:{operation:string})=>row.operation==='scroll'||row.operation==='open_link');
  });
  expect(operations).toMatchObject([{operation:'scroll',phase:'verified'},{operation:'open_link',phase:'verified',objectiveVerified:true}]);
  await site.goto(origin+'/catalog-ranks-drift');await run();
  await expect(panel.getByRole('status')).toContainText('The result order or document changed');
  expect(await site.evaluate(()=>[scrollY,document.querySelector('#port')!.scrollTop])).toEqual([0,expect.any(Number)]);
  expect(await site.locator('#port').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await expect(site).toHaveURL(origin+'/catalog-ranks-drift');
  expect(visits).toEqual(['/article-4']);
  expect(await panel.evaluate(()=>(globalThis as any).rankProviderCalls)).toBe(0);
 }finally{await browser.close();await rm(profile,{recursive:true,force:true})}
});
