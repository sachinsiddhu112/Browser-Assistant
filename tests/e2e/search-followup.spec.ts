import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('a search follow-up uses observed results and waits for exact destination review',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-search-followup-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://www.google.com/search?**',route=>route.fulfill({contentType:'text/html',body:
   '<main><div id="tads"><a href="https://example.org/ad"><h3>Sponsored</h3></a></div>'+
   '<div id="search"><a href="/url?q=https%3A%2F%2Fexample.com%2Fagents"><h3>Agents Kart</h3></a>'+
   '<a href="https://example.org/other"><h3>Other result</h3></a></div></main>'}));
  await context.route('https://example.com/agents',route=>route.fulfill({contentType:'text/html',body:'<main><h1>Agents Kart destination</h1></main>'}));
  const search=await context.newPage();
  await context.route('https://example.com/',route=>route.fulfill({contentType:'text/html',body:'<main><h1>Start here</h1></main>'}));
  await search.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   chrome.permissions.request=async scope=>{
    if(scope.origins?.join()!=='https://example.com/*')throw Error('Expected only the reviewed site');
    return true; // Already granted by the test-only manifest.
   };
   const g=globalThis as any;
   g.fixtureCalls=[];
   globalThis.fetch=async(_url,init)=>{
    const b=JSON.parse(String(init?.body));
    g.fixtureCalls.push(b);
    if(b.mode==='intent')return new Response(JSON.stringify({message:'Cloud model did not return a safe step'}),{status:502});
    if(b.text.includes('Agents Kart destination')&&!JSON.parse(b.workingChat).verifiedInTask?.length)throw Error('Missing verified link result');
    const decision=b.text.includes('Agents Kart destination')?
     {type:'finish',answer:'Opened Agents Kart.'}:{type:'open_link',link:b.links.indexOf('Visible search result 1: Agents Kart')};
    return new Response(JSON.stringify({decision}));
   };
  });
  const command=panel.getByRole('textbox',{name:'Command'});
  await search.bringToFront();
  const submit=()=>panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await command.fill('Search Google for agents-kart');
  await submit();
  await expect(search).toHaveURL('https://www.google.com/search?q=agents-kart');
  await expect(panel.getByRole('status')).toContainText('success');
  await command.fill('Open first one result came in agents-kart search result');
  await submit();
  const review=panel.getByRole('region',{name:'Link review'});
  await expect(review).toContainText('https://example.com/agents');
  await expect(search).toHaveURL('https://www.google.com/search?q=agents-kart');
  const calls=await panel.evaluate(()=>(globalThis as any).fixtureCalls);
  const state=JSON.parse(calls[0].workingChat);
  expect(state.recent[0]).toMatchObject({request:'Search Google for agents-kart',output:'Google search results opened',
   verified:[{action:'search_results_opened',label:'agents-kart'}]});
  expect(JSON.parse(calls[1].workingChat)).toEqual(state);
  expect(state.activePage.visibleResults[0]).toBe('Visible search result 1: Agents Kart');
  expect(JSON.stringify(calls)).not.toContain('https://example.com/agents');
  expect(calls[1].links).not.toContain('Visible search result 1: Sponsored');
  await review.getByRole('button',{name:'Open this link'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(search).toHaveURL('https://example.com/agents');
  await expect(panel.getByRole('status')).toContainText('Opened Agents Kart.');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
