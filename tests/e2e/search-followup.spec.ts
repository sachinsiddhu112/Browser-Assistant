import {approveLink,approveSearch} from './review-destination';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

for(const mode of ['legacy-cloud','context-cloud','context-local','context-chain','context-delay','context-lazy','context-reordered-lazy','context-retry','context-title','context-explicit-title','context-topic'] as const){
 const contextual=mode!=='legacy-cloud',chain=mode==='context-chain',delayed=mode==='context-delay',byTitle=mode==='context-title'||mode==='context-explicit-title',retry=mode==='context-retry',reordered=mode==='context-reordered-lazy',lazy=mode==='context-lazy'||reordered;
test((contextual?'a presented search list survives DOM reordering and resolves very first item ('+mode+')':'a search follow-up uses observed results and opens the requested tab once after destination review'),async()=>{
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
  // Use the loaded extension page, not a potentially starting/stopped MV3 worker.
  if(byTitle)await panel.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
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
   const next=context.waitForEvent('page');await submit();await approveSearch(panel,'https://www.google.com/search?q=agents-kart');const page=await next;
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
  })():(await submit(),await approveSearch(panel,'https://www.google.com/search?q=agents-kart'),search);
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
   const trace=await panel.evaluate(async()=>{
    const [w]=await chrome.windows.getAll();
    const key='assistant.dispatch.attempts.'+w.id;
    return (await chrome.storage.session.get(key))[key]?.attempts??[];
   });
   const scrolls=trace.filter((row:{operation:string})=>row.operation==='discovery_scroll');
   expect(scrolls.length).toBeGreaterThanOrEqual(1);
   expect(scrolls.length).toBeLessThanOrEqual(2);
   expect(scrolls).toEqual(scrolls.map(()=>expect.objectContaining({phase:'verified',objectiveId:'o2'})));
   expect(scrolls.every((row:{objectiveVerified?:boolean})=>!row.objectiveVerified)).toBe(true);
   expect(trace.at(-1)).toMatchObject({operation:'list_items',phase:'verified',objectiveVerified:true});
   expect(searchRequests).toBe(1);
  }
  if(contextual){
   await expect(panel.getByRole('status')).toContainText('1. Agents Kart');
   await results.evaluate(()=>{const group=document.querySelector('#search')!;group.prepend(group.lastElementChild!)});
   await expect.poll(()=>panel.evaluate(async()=>{const [w]=await chrome.windows.getAll();const key='assistant.chat.'+w.id;const state=(await chrome.storage.session.get(key))[key];return state?.turns.at(-1)?.note?.collection?.items.length})).toBe(3);
  }
  if(byTitle)await panel.evaluate(()=>{
   const calls:string[]=[];Object.assign(globalThis,{relationshipReads:calls});
   const getAll=IDBIndex.prototype.getAll;
   IDBIndex.prototype.getAll=function(...args:Parameters<typeof getAll>){
    if(this.objectStore.transaction.mode==='readonly')calls.push(this.objectStore.name+':'+this.name);
    return getAll.apply(this,args);
   };
  });
  await command.fill(mode==='context-topic'?'Open the first result from the earlier search about agents-kart.':mode==='context-explicit-title'?'Open the “Agents Kart” result from the earlier list.':byTitle?'Open Agents Kart from the earlier list.':chain?'Open very first item in a new tab':contextual?'Open very first item.':'Open first one result came in agents-kart search result in a new tab');
  if(contextual&&!chain){
   const tabCount=context.pages().length;
   await submit();
   await approveLink(panel,'https://example.com/agents');
   await expect(results).toHaveURL('https://example.com/agents');
   expect(context.pages()).toHaveLength(tabCount);
   await expect(panel.getByRole('status')).toContainText('Agents Kart in this tab');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
   if(byTitle)expect(await panel.evaluate(()=>(globalThis as any).relationshipReads)).toEqual(expect.arrayContaining([
    'turnTaskLinks:turnId','turnTaskLinks:taskId','objectives:taskId','actionReceipts:taskId',
   ]));
  }else{
   const opened=context.waitForEvent('page');
   await submit();
   await approveLink(panel,'https://example.com/agents');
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
   await approveLink(panel,'https://example.org/other');
   await expect(results).toHaveURL('https://example.org/other');
   await expect(panel.getByRole('status')).toContainText('Other result in this tab');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  }
  await expect(panel.getByRole('region',{name:'Link review'})).toHaveCount(0);
  const calls=await panel.evaluate(()=>(globalThis as any).fixtureCalls);
  expect(calls).toHaveLength(contextual?0:4);
  expect(JSON.stringify(calls)).not.toContain('https://example.com/agents');
  expect(JSON.stringify(calls)).not.toContain('Sponsored');
  expect(JSON.stringify(calls)).not.toContain('Agents Kart');
  if(!contextual)expect(calls[2].observation.elements.filter((e:{purpose:string})=>e.purpose==='search_result')).toHaveLength(2);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
}

test('BA-19/43: delayed searches preserve ranks and do not repeat the search',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-ba19-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const start='https://example.com/',query='TypeScript decorators';
  let searches=0;
  await context.route(start,r=>r.fulfill({contentType:'text/html',body:'<main>Starting document</main>'}));
  await context.route('https://www.google.com/search?**',r=>{
   searches++;
   return r.fulfill({contentType:'text/html',body:'<main id="search"><a href="https://example.org/intro"><h3>Decorator introduction</h3></a></main>'});
  });
  const page=await context.newPage();
  await page.goto(start);
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(query=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async(_url,init)=>{
    const {history}=JSON.parse(String(init?.body));
    return Response.json({decision:history.length?{kind:'finish',status:'done',message:'Finished'}:{kind:'search',text:query,placement:'current'}});
   };
  },query);
  await panel.getByRole('textbox',{name:'Command'}).fill('Search Google for TypeScript decorators, then show the first two results.');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,'https://www.google.com/search?q=TypeScript%20decorators');
  const status=panel.getByRole('status');
  await expect(page).toHaveURL('https://www.google.com/search?q=TypeScript%20decorators');
  await expect(status).toContainText('Rechecking the current step');
  await page.evaluate(()=>{
   const link=document.createElement('a');link.href='https://example.org/reference';
   const heading=document.createElement('h3');heading.textContent='Decorator reference';link.append(heading);
   document.querySelector('#search')!.append(link);
  });
  await expect(status).toContainText('1. Decorator introduction');
  await expect(status).toContainText('2. Decorator reference');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  expect(searches).toBe(1);
  await panel.getByRole('textbox',{name:'Command'}).fill('Show me the first three search results.');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(status).toContainText('Rechecking the current step');
  await page.evaluate(()=>{
   const link=document.createElement('a');link.href='https://example.org/details';
   const heading=document.createElement('h3');heading.textContent='Decorator examples';link.append(heading);
   document.querySelector('#search')!.append(link);
  });
  await expect(status).toContainText('1. Decorator introduction');
  await expect(status).toContainText('2. Decorator reference');
  await expect(status).toContainText('3. Decorator examples');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(searches).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('BA-21/22/23/24/37/50: preserve sparse ranks, clarify competing lists, and reject stale documents',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-sparse-results-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const fixture=(label:string)=>'<main id="search">'+[
   ['https://example.org/intro',label+' first'],['https://example.org/checkout',label+' unsafe'],
   ['https://example.org/third',label+' third'],['https://example.org/fourth',label+' fourth'],
  ].map(([url,title])=>'<a href="'+url+'"><h3>'+title+'</h3></a>').join('')+'</main>';
  await context.route('https://www.google.com/search?**',r=>r.fulfill({contentType:'text/html',body:fixture(
   new URL(r.request().url()).searchParams.get('q')==='Safety'?'Safety':'Other')}));
  let visits:string[]=[];
  await context.route('https://example.org/**',r=>{
   if(r.request().isNavigationRequest())visits.push(new URL(r.request().url()).pathname);
   return r.fulfill({contentType:'text/html',body:'<main><h1>Destination fixture</h1></main>'});
  });
  const page=await context.newPage();
  const safety='https://www.google.com/search?q=Safety',alternate='https://www.google.com/search?q=Other';
  await page.goto(safety);
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('These exact locally scoped references must not use cloud inference')};
  });
  const status=panel.getByRole('status');
  const submit=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await page.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const count=context.pages().length;
  await submit('Show the first three results.');
  await expect(status).toContainText('Only 2 of 3');
  await expect(status).toContainText('1. Safety first');
  await expect(status).toContainText('3. Safety third');
  await expect(status).not.toContainText(/Safety unsafe|Safety fourth/);
  await submit('Open the second result you showed.');
  await expect(status).toContainText('That position was not in the list I showed');
  await expect(page).toHaveURL(safety);
  expect(visits).toEqual([]);
  await submit('Open the last result you showed.');
  await approveLink(panel,'https://example.org/third');
  await expect(page).toHaveURL('https://example.org/third');
  await expect(status).toContainText('Safety third in this tab');
  expect(visits).toEqual(['/third']);
  await page.goto(alternate);
  await submit('Open the first result I showed you earlier.');
  await expect(panel.getByText('I don’t have a verified list you shared earlier.',{exact:false})).toBeVisible();
  await expect(page).toHaveURL(alternate);
  expect(visits).toEqual(['/third']);
  await submit('Show the first three results.');
  await expect(status).toContainText('3. Other third');
  await submit('Mute this tab.');
  await expect(status).toContainText('Tab muted');
  await submit('Open the first result.');
  const clarify=panel.getByRole('region',{name:'Choose an earlier result list'});
  await expect(clarify.getByText('Which earlier result list do you mean?',{exact:false})).toBeVisible();
  await expect(page).toHaveURL(alternate);
  expect(visits).toEqual(['/third']);
  expect(context.pages()).toHaveLength(count);
  await clarify.getByRole('button',{name:'Cancel'}).click();
  await expect(status).toContainText('No earlier list was chosen');
  expect(visits).toEqual(['/third']);
  await submit('Open the first result.');
  await clarify.getByRole('button',{name:/current tab/}).evaluate((button:HTMLButtonElement)=>button.click());
  await approveLink(panel,'https://example.org/intro');
  await expect(page).toHaveURL('https://example.org/intro');
  await expect(status).toContainText('Other first in this tab');
  expect(visits).toEqual(['/third','/intro']);
  await page.goto(safety);
  await submit('Okay now open first one item from current page.');
  await approveLink(panel,'https://example.org/intro');
  await expect(page).toHaveURL('https://example.org/intro');
  await expect(status).toContainText('Safety first in this tab');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(visits).toEqual(['/third','/intro','/intro']);
  expect(context.pages()).toHaveLength(count);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('BA-45: bounded provider recovery makes one grounded browser search',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-search-provider-recovery-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const page=await context.newPage();
  await context.route('https://example.com/',r=>r.fulfill({contentType:'text/html',body:'<main>Starting page</main>'}));
  const searches:string[]=[];
  await context.route('https://www.google.com/search?**',r=>{
   searches.push(new URL(r.request().url()).searchParams.get('q')??'');
   return r.fulfill({contentType:'text/html',body:'<main id="search">Search results fixture</main>'});
  });
  await page.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const s:{attempts:{id:string;recovery?:string}[]}={attempts:[]};Object.assign(window,{providerFixture:s});
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async(_url,init)=>{
    const b=JSON.parse(String(init?.body));
    s.attempts.push({id:b.observation.id,recovery:b.recovery?.code});
    if(s.attempts.length===1)return Response.json({code:'TRANSIENT_INFERENCE',retryable:true},{status:503});
    return Response.json({decision:b.history.some((r:any)=>r.kind==='search'&&r.status==='verified')?
     {kind:'finish',status:'done',message:'Search results opened.'}:
     {kind:'search',text:'Agent tool contracts',placement:'current'}});
   };
  });
  const count=context.pages().length;
  await panel.getByRole('textbox',{name:'Command'}).fill('Search Google for Agent tool contracts.');
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,'https://www.google.com/search?q=Agent%20tool%20contracts');
  await expect(page).toHaveURL('https://www.google.com/search?q=Agent%20tool%20contracts');
  await expect(panel.locator('.result-message')).toContainText('Search results opened.');
  const attempts=await panel.evaluate(()=>((window as any).providerFixture.attempts) as {id:string;recovery?:string}[]);
  expect(attempts).toHaveLength(3);
  expect(attempts[1].recovery).toBe('TRANSIENT_INFERENCE');
  expect(attempts[0].id).not.toBe(attempts[1].id);
  expect(searches).toEqual(['Agent tool contracts']);
  expect(context.pages()).toHaveLength(count);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
