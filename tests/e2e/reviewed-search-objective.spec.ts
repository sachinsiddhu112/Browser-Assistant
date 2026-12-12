import {approveLink,approveSearch} from './review-destination';
import {measureCommand} from './command-metrics';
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
  await approveSearch(panel,'https://www.google.com/search?q=Framework%20documentation');
  const approve=panel.getByRole('button',{name:'Open and continue'});
  await expect(approve).toBeVisible();
  await expect(page).toHaveURL(/www\.google\.com\/search/);
  expect(searches).toBe(1);expect(visits).toBe(0);
  const requests=await panel.evaluate(()=>(globalThis as any).reviewedSearchCalls);
  expect(requests.map((request:{mode:string})=>request.mode)).toEqual(['agent']);
  expect(requests.at(-1).publicSearch).toEqual({provider:'google',items:[{id:'e1',title:'Framework Documentation',domain:'example.org'}]});
  expect(JSON.stringify(requests)).not.toMatch(/PRIVATE-TEST-CONTENT|NEVER-TRANSMIT|example\.org\/docs/);
  await approve.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page).toHaveURL('https://example.org/docs');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  expect(searches).toBe(1);expect(visits).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

for(const startingPage of ['https://example.com/start','https://agents-kart.com/','https://www.youtube.com/']){
 const primary=startingPage==='https://example.com/start';
 const withHistory=startingPage==='https://agents-kart.com/';
 test((primary?'benchmark BA-08':withHistory?'R10/R11 with competing history from '+startingPage:'R11 from '+startingPage)+': list the first three and open the second observed result in the same new tab',async({},testInfo)=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-list-then-open-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const visits:string[]=[];
  const deliver=(route:import('@playwright/test').Route,body:string)=>{
   visits.push(route.request().url());return route.fulfill({contentType:'text/html; charset=utf-8',body});
  };
  await context.route('https://www.google.com/',r=>deliver(r,'<main>Google fixture</main>'));
  await context.route('https://www.google.com/search?**',r=>{
   const query=new URL(r.request().url()).searchParams.get('q');
   const historical=query==='EarlierAlpha'||query==='EarlierBeta';
   const prefix=historical?query:'result';
   const label=historical?query:'NestJS result';
   return deliver(r,'<main><div id="search">'+['First','Second','Third'].map((title,index)=>
    '<a href="https://example.org/'+prefix+'-'+(index+1)+'"><h3>'+title+' '+label+'</h3></a>').join('')+'</div></main>');
  });
  await context.route('https://example.org/**',r=>deliver(r,'<main>Verified public destination</main>'));
  await context.route(startingPage,r=>r.fulfill({contentType:'text/html',body:'<main>Origin</main>'}));
  const starter=await context.newPage();await starter.goto(startingPage);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const state={homeUrl:'',release:undefined as undefined|(()=>void)};
   Object.assign(globalThis,{listBenchmark:state});
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://www.google.com/')return create(options);
    const tab=await create({...options,url:'about:blank'});
    state.homeUrl=options.url;
    return new Promise(resolve=>{state.release=()=>resolve(tab)});
   };
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async(_url,init)=>{
    const req=JSON.parse(String(init?.body));
    if(req.mode==='objectives')return Response.json({decision:{version:1,objectives:[
     {id:'o1',capability:'navigate',dependsOn:[],source:'Open Google in a new tab',args:{destination:'Google',placement:'new'}},
     {id:'o2',capability:'catalog_search',dependsOn:['o1'],source:'search for NestJS documentation',args:{query:'NestJS documentation',placement:'current'}},
     {id:'o3',capability:'list_items',dependsOn:['o2'],source:'list the first three results',args:{count:3}},
     {id:'o4',capability:'open_link',dependsOn:['o3'],source:'open the second result',args:{reference:'second result',placement:'current',selector:null}},
    ]}});
    return Response.json({decision:{kind:'search',text:'NestJS documentation',placement:'current'}});
   };
  });
  if(withHistory){
   for(const query of ['EarlierAlpha','EarlierBeta']){
    const earlier=await context.newPage();
    await earlier.goto('https://www.google.com/search?q='+query);
    await panel.getByRole('textbox',{name:'Command'}).fill('Show the first three results.');
    await earlier.bringToFront();
    await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
    await expect(panel.getByRole('status')).toContainText('2. Second '+query);
   }
   await expect.poll(()=>panel.evaluate(async()=>{
    const window=await chrome.windows.getCurrent();
    const key='assistant.chat.'+window.id;
    const state=(await chrome.storage.session.get(key))[key];
    return state?.turns.filter((turn:{note?:{collection?:unknown}})=>turn.note?.collection).length;
   })).toBe(2);
   visits.length=0;
  }
  const sample=measureCommand();
  const goal='Open Google in a new tab, search for NestJS documentation, list the first three results, and open the second result.';
  await panel.getByRole('textbox',{name:'Command'}).fill(goal);
  await starter.bringToFront();
  const before=context.pages().length;
  const next=context.waitForEvent('page');
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  // Known destinations still use the application’s browser approval gate.
  const review=panel.getByRole('button',{name:'Open and continue'});
  await expect(panel.getByRole('region',{name:'Website access review'})).toContainText('https://www.google.com/');
  await review.evaluate((button:HTMLButtonElement)=>button.click());
  const resultPage=await next;
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).listBenchmark.release)).toBe('function');
  await resultPage.goto(await panel.evaluate(()=>(globalThis as any).listBenchmark.homeUrl));
  await panel.evaluate(()=>(globalThis as any).listBenchmark.release());
  await approveSearch(panel,'https://www.google.com/search?q=NestJS%20documentation');
  await approveLink(panel,'https://example.org/result-2');
  await expect(resultPage).toHaveURL('https://example.org/result-2');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (4/4 verified)');
  await expect(panel.locator('.result-message')).toContainText('2. Second NestJS result');
  await expect(panel.getByRole('region',{name:'Choose an earlier result list'})).toHaveCount(0);
  await expect(starter).toHaveURL(startingPage);
  expect(context.pages()).toHaveLength(before+1);
  expect(visits).toEqual(['https://www.google.com/','https://www.google.com/search?q=NestJS%20documentation','https://example.org/result-2']);
  if(primary)await sample(testInfo,'BA-08','completed',{verifiedObjectives:4,tabsCreated:context.pages().length-before,navigationsObserved:visits.length});
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
}
