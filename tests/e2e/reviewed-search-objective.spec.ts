import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('a model can suggest a relevant public result but only a fresh review opens it',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-semantic-search-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  let searches=0,visits=0;
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>PRIVATE-TEST-CONTENT</main>'}));
  await context.route('https://example.org/**',r=>{visits++;return r.fulfill({contentType:'text/html',body:'<main>Framework docs</main>'})});
  await context.route('https://www.google.com/search?**',r=>{searches++;return r.fulfill({contentType:'text/html',body:
   '<main><p>NEVER-TRANSMIT-FIXTURE-BODY</p><div id="search"><a href="https://example.org/docs"><h3>Framework Documentation</h3></a></div></main>'})});
  const page=await context.newPage();await page.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const calls:unknown[]=[];Object.assign(globalThis,{reviewedSearchCalls:calls});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async(_url,init)=>{
    const request=JSON.parse(String(init?.body));calls.push(request);
    if(request.mode==='objectives')return Response.json({decision:{version:1,objectives:[
     {id:'o1',capability:'catalog_search',dependsOn:[],source:'Search Google for Framework documentation',
      args:{query:'Framework documentation',placement:'current'}},
     {id:'o2',capability:'open_link',dependsOn:['o1'],source:'open the official website',
      args:{selector:null,reference:'official website',placement:'current'}},
    ]}});
    if(request.publicSearch)return Response.json({decision:{kind:'open_link',element:request.publicSearch.items[0].id,placement:'current'}});
    return Response.json({decision:{kind:'search',text:'Framework documentation',placement:'current'}});
   };
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Search Google for Framework documentation; then open the official website');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const approve=panel.getByRole('button',{name:'Open and continue'});
  await expect(approve).toBeVisible();
  await expect(page).toHaveURL(/www\.google\.com\/search/);
  expect(searches).toBe(1);expect(visits).toBe(0);
  const requests=await panel.evaluate(()=>(globalThis as any).reviewedSearchCalls);
  expect(requests.at(-1).publicSearch).toEqual({provider:'google',items:[{id:'e1',title:'Framework Documentation',domain:'example.org'}]});
  expect(JSON.stringify(requests)).not.toMatch(/PRIVATE-TEST-CONTENT|NEVER-TRANSMIT|example\.org\/docs/);
  await approve.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page).toHaveURL('https://example.org/docs');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  expect(searches).toBe(1);expect(visits).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
