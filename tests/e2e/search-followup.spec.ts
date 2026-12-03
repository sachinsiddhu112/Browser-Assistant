import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

for(const mode of ['legacy-cloud','context-cloud','context-local','context-chain','context-delay','context-lazy','context-reordered-lazy','context-retry','context-title'] as const){
 const contextual=mode!=='legacy-cloud',chain=mode==='context-chain',delayed=mode==='context-delay',byTitle=mode==='context-title',retry=mode==='context-retry',reordered=mode==='context-reordered-lazy',lazy=mode==='context-lazy'||reordered;
test((contextual?'a presented search list survives DOM reordering and resolves very first item ('+mode+')':'a search follow-up uses observed results and opens the requested tab once without redundant review'),async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-search-followup-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  let searchRequests=0;
  await context.route('https://www.google.com/search?**',route=>{searchRequests++;return route.fulfill({contentType:'text/html',body:
   '<main><div id="tads"><a href="https://example.org/ad"><h3>Sponsored</h3></a></div>'+
   '<div id="search"><a href="/url?q=https%3A%2F%2Fexample.com%2Fagents"><h3>Agents Kart</h3></a>'+
   '<a href="https://example.org/other"><h3>Other result</h3></a>'+(contextual&&!delayed&&!lazy&&!retry?'<a href="https://example.org/third"><h3>Third result</h3></a>':'')+'</div>'+(lazy?'<div style="height:150vh"></div><script>addEventListener("scroll",()=>{if(!scrollY||document.querySelector("#lazy-result"))return;const a=document.createElement("a");a.id="lazy-result";a.href="https://example.org/third";const h=document.createElement("h3");h.textContent="Third result";a.append(h);document.querySelector("#search").'+(reordered?'prepend':'append')+'(a)})</script>':'')+'</main>'})});
  await context.route('https://example.org/other',route=>route.fulfill({contentType:'text/html',body:'<main><h1>Other result destination</h1></main>'}));
  await context.route('https://example.com/agents',route=>route.fulfill({contentType:'text/html',body:'<main><h1>Agents Kart destination</h1></main>'}));
  const search=await context.newPage();
  await context.route('https://example.com/',route=>route.fulfill({contentType:'text/html',body:'<main><h1>Start here</h1></main>'}));
  await search.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(mode=>{
   const decision=(b:any)=>b.history.length?{kind:'finish',status:'done',message:'Google search results opened'}:
    {kind:'search',text:'agents-kart',placement:b.goal.startsWith('Open a new tab')?'new':'current'};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=>mode==='context-local'?'available':'unavailable',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{const b=JSON.parse(raw);(globalThis as any).fixtureCalls.push(b);return JSON.stringify({decision:decision(b)})}}),
   }});
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(mode!=='legacy-cloud'&&options.url==='https://www.google.com/search?q=agents-kart'){
     const tab=await create({...options,url:'about:blank'});
     return new Promise(resolve=>{(globalThis as any).releaseGoogleFixture=()=>resolve(tab)});
    }
    if(options.url!=='https://example.com/agents')return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{(globalThis as any).releaseSearchFixture=()=>resolve(tab)});
   };
   const g=globalThis as any;
   g.fixtureCalls=[];
   globalThis.fetch=async(_url,init)=>{
    const b=JSON.parse(String(init?.body));
    g.fixtureCalls.push(b);
    if(b.mode!=='agent')throw Error('Expected the unified planner');
    if(b.goal.startsWith('Search Google')||b.goal.startsWith('Open a new tab and search')){
     return Response.json({decision:b.history.length?{kind:'finish',status:'done',message:'Google search results opened'}:
      {kind:'search',text:'agents-kart',placement:b.goal.startsWith('Open a new tab')?'new':'current'}});
    }
    const results=b.observation.elements.filter((e:{purpose:string})=>e.purpose==='search_result');
    if(results.length!==2||b.history.length>1)throw Error('The current page must expose exactly two eligible organic results');
    return Response.json({decision:b.observation.resolvedItem?
     {kind:'open_link',observation:b.observation.id,element:b.observation.resolvedItem,placement:'current'}:
     {kind:'resolve_item',observation:b.observation.id,referenceType:'position',value:'first',group:''}});
   };
  },mode);
  const command=panel.getByRole('textbox',{name:'Command'});
  await search.bringToFront();
  const submit=()=>panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await command.fill(contextual?'Open a new tab and search for agents-kart and tell me what are the first 3 items.':'Search Google for agents-kart');
  const results= contextual?await (async()=>{
   const next=context.waitForEvent('page');await submit();const page=await next;
   await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).releaseGoogleFixture)).toBe('function');
   await page.goto('https://www.google.com/search?q=agents-kart');
   await panel.evaluate(()=>(globalThis as any).releaseGoogleFixture());
   if(delayed){
    await expect(panel.getByRole('status')).toContainText('Rechecking the current step');
    await page.evaluate(()=>{
     const link=document.createElement('a');
     link.href='https://example.org/third';
     const heading=document.createElement('h3');heading.textContent='Third result';link.append(heading);
     document.querySelector('#search')!.append(link);
    });
   }
   return page;
  })():(await submit(),search);
  await expect(results).toHaveURL('https://www.google.com/search?q=agents-kart');
  if(retry){
   await expect(panel.locator('.task-outcome summary')).toHaveText('Outcome: partially completed (1/2 verified)');
   await expect(panel.getByRole('status')).toContainText('Only 2 of 3');
   const fix=panel.getByRole('button',{name:'Retry objective o2'});
   await expect(fix).toBeVisible();
   await results.evaluate(()=>{
    const link=document.createElement('a');
    link.href='https://example.org/third';
    const heading=document.createElement('h3');heading.textContent='Third result';link.append(heading);
    document.querySelector('#search')!.append(link);
   });
   await fix.evaluate((button:HTMLButtonElement)=>button.click());
   await expect(panel.locator('.task-outcome summary')).toHaveText('Outcome: completed (2/2 verified)');
   await expect(panel.getByRole('status')).toContainText('3. Third result');
   await expect(fix).toHaveCount(0);
   expect(searchRequests).toBe(1);
   return;
  }
  if(reordered){
   await expect(panel.getByRole('status')).toContainText('The visible list could not be checked safely');
   await expect(panel.locator('.task-outcome summary')).toHaveText('Outcome: partially completed (1/2 verified)');
   expect(searchRequests).toBe(1);
   return;
  }
  await expect(panel.getByRole('status')).toContainText(contextual?'First 3 verified items':'Google search results opened');
  if(lazy){
   await expect(panel.getByRole('status')).toContainText('3. Third result');
   expect(await results.evaluate(()=>scrollY)).toBeGreaterThan(0);
   expect(searchRequests).toBe(1);
  }
  if(contextual){
   await expect(panel.getByRole('status')).toContainText('1. Agents Kart');
   await results.evaluate(()=>{const group=document.querySelector('#search')!;group.prepend(group.lastElementChild!)});
   await expect.poll(()=>panel.evaluate(async()=>{const [w]=await chrome.windows.getAll();const key='assistant.chat.'+w.id;const state=(await chrome.storage.session.get(key))[key];return state?.turns.at(-1)?.note?.collection?.items.length})).toBe(3);
  }
  await command.fill(byTitle?'Open Agents Kart from the earlier list.':chain?'Open very first item in a new tab':contextual?'Open very first item.':'Open first one result came in agents-kart search result in a new tab');
  if(contextual&&!chain){
   const tabCount=context.pages().length;
   await submit();
   await expect(results).toHaveURL('https://example.com/agents');
   expect(context.pages()).toHaveLength(tabCount);
   await expect(panel.getByRole('status')).toContainText('Agents Kart in this tab');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  }else{
   const opened=context.waitForEvent('page');
   await submit();
   const result=await opened;
   await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).releaseSearchFixture)).toBe('function');
   await result.route('https://example.com/agents',route=>route.fulfill({contentType:'text/html',body:'<main><h1>Agents Kart destination</h1></main>'}));
   await result.goto('https://example.com/agents');
   await panel.evaluate(()=>(globalThis as any).releaseSearchFixture());
   await expect(result).toHaveURL('https://example.com/agents');
   await expect(results).toHaveURL('https://www.google.com/search?q=agents-kart');
   await expect(panel.getByRole('status')).toContainText(chain?'Agents Kart in a new tab':'Opened Visible search result 1: Agents Kart in a new tab');
  }
  if(chain){
   await expect.poll(()=>panel.evaluate(async()=>{const [w]=await chrome.windows.getAll();const key='assistant.chat.'+w.id;
    return (await chrome.storage.session.get(key))[key]?.turns.at(-1)?.note?.result;
   })).toBe('A reference to the earlier list was resolved locally.');
   await results.bringToFront();
   await command.fill('Open the second result.');
   await submit();
   await expect(results).toHaveURL('https://example.org/other');
   await expect(panel.getByRole('status')).toContainText('Other result in this tab');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  }
  await expect(panel.getByRole('region',{name:'Link review'})).toHaveCount(0);
  const calls=await panel.evaluate(()=>(globalThis as any).fixtureCalls);
  expect(calls).toHaveLength(contextual?1:4);
  expect(JSON.stringify(calls)).not.toContain('https://example.com/agents');
  expect(JSON.stringify(calls)).not.toContain('Sponsored');
  expect(JSON.stringify(calls)).not.toContain('Agents Kart');
  if(!contextual)expect(calls[2].observation.elements.filter((e:{purpose:string})=>e.purpose==='search_result')).toHaveLength(2);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
}
