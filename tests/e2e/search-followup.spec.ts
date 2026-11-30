import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('a search follow-up uses observed results and opens the requested tab once without redundant review',async()=>{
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
    if(b.mode==='ordered'){const step=b.goal.startsWith('Search Google')?{action:'search_web',value:'agents-kart',tab:'default'}:{action:'page_task',value:b.goal,tab:'default'};return new Response(JSON.stringify({decision:{steps:[step],question:null,resume:false}}))}
    if(b.text.includes('Agents Kart destination'))throw Error('A simple open must not plan on the destination.');
    const decision={type:'open_link',link:b.links.indexOf('Visible search result 1: Agents Kart'),reference:'first one',tab:'new'};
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
  await command.fill('Open first one result came in agents-kart search result in a new tab');
  const opened=context.waitForEvent('page');
  await submit();
  await expect(await opened).toHaveURL('https://example.com/agents');
  await expect(search).toHaveURL('https://www.google.com/search?q=agents-kart');
  await expect(panel.getByRole('status')).toContainText('Opened Visible search result 1: Agents Kart in a new tab');
  await expect(panel.getByRole('region',{name:'Link review'})).toHaveCount(0);
  const calls=await panel.evaluate(()=>(globalThis as any).fixtureCalls);
  expect(calls).toHaveLength(3);
  const state=JSON.parse(calls[1].workingChat);
  expect(state.recent[0]).toMatchObject({request:'Search Google for agents-kart',output:'Google search results opened',
   verified:[{action:'search_results_opened',label:'agents-kart'}]});
  expect(JSON.parse(calls[2].workingChat)).toEqual(state);
  expect(JSON.stringify(calls)).not.toContain('https://example.com/agents');
  expect(calls[2].links).not.toContain('Visible search result 1: Sponsored');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
