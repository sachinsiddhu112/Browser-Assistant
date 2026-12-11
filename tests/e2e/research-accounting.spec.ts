import {expect,test,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('Run task research stops selected sources after losing a tab creation response',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-research-accounting-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://www.google.com/search?*',r=>r.fulfill({contentType:'text/html',body:
   '<main><a href="https://example.com/framework"><h3>Framework one</h3></a><a href="https://example.org/framework"><h3>Framework two</h3></a></main>'}));
  await context.route(/https:\/\/example\.(?:com|org)\//,r=>r.fulfill({contentType:'text/html',body:'<h1>Initial page</h1>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const state=globalThis as typeof globalThis & {providerCalls:number;issued:number;lostSource:boolean};
   state.providerCalls=0;state.issued=0;state.lostSource=false;
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   chrome.permissions.request=async()=>true;
   globalThis.fetch=async(_input,init)=>{
    state.providerCalls++;
    const body=JSON.parse(String(init?.body));
    if(body.mode!=='agent')throw Error('No research excerpt may be sent after the fault');
    return Response.json({decision:{kind:'research',text:'request validation in two frameworks'}});
   };
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=(async(options:chrome.tabs.CreateProperties)=>{
    if(options.url?.includes('/research-staging.html'))state.issued++;
    const tab=await create(options);
    if(state.lostSource&&options.url?.includes('/research-staging.html'))throw Error('Lost first source tab acknowledgment');
    return tab;
   }) as typeof chrome.tabs.create;
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Could you look up the differences in request validation in two frameworks?');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const review=panel.getByRole('region',{name:'Research sources'});
  await expect(review).toContainText('Framework one');
  await review.getByRole('checkbox').nth(0).check();
  await review.getByRole('checkbox').nth(1).check();
  await panel.evaluate(()=>{(globalThis as typeof globalThis & {lostSource:boolean}).lostSource=true});
  await review.getByRole('button',{name:'Open and read selected sources'}).click();
  await expect(panel.getByRole('alert')).toContainText('No action was replayed');
  expect(context.pages().map(page=>page.url()).filter(url=>url.endsWith('/framework'))).toEqual([]);
  const outcome=await panel.evaluate(async()=>{
   const {issued,providerCalls}=globalThis as typeof globalThis & {issued:number;providerCalls:number};
   const stored=await chrome.storage.session.get(null);
   const snapshots=Object.entries(stored).filter(([key])=>key.startsWith('assistant.dispatch.attempts.research.'));
   return {issued,providerCalls,snapshots};
  });
  expect(outcome.issued).toBe(2);
  expect(outcome.providerCalls).toBe(1);
  expect(outcome.snapshots).toHaveLength(1);
  expect(outcome.snapshots[0][1].attempts.map(({operation,phase}:{operation:string;phase:string})=>[operation,phase])).toEqual([
   ['research_tab_create','verified'],['research_navigate','verified'],['research_tab_create','uncertain'],
  ]);
  expect(JSON.stringify(outcome.snapshots)).not.toMatch(/example\.|validation|research-staging|https/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('answers the current tab locally and completes reviewed research without activating work tabs',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-background-research-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://www.google.com/search?*',r=>r.fulfill({contentType:'text/html',body:
   '<main><a href="https://example.org/framework"><h3>Framework reference</h3></a></main>'}));
  await context.route(/https:\/\/example\.(?:com|org)\//,r=>r.fulfill({contentType:'text/html',body:
   '<title>Original workspace</title><main><h1>Framework reference</h1><p>Request validation checks a request against a declared schema before an application handler receives the input.</p></main>'}));
  const source=await context.newPage();
  await source.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   chrome.permissions.request=async()=>true;
   (globalThis as typeof globalThis & {requests:string[]}).requests=[];
   globalThis.fetch=async(_input,init)=>{
    const body=JSON.parse(String(init?.body));
    (globalThis as typeof globalThis & {requests:string[]}).requests.push(body.mode??'summary');
    if(body.mode==='short_command')return Response.json({decision:{kind:'background_research',query:'request validation'}});
    return Response.json({decision:{type:'finish',answer:'Request validation checks the input before its handler. Source 1.'}});
   };
  });
  const submit=async(text:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(text);
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const activeUrl=()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.url);
  await submit('What is the current page or tab?');
  await expect(panel.locator('.result-message')).toContainText('Original workspace');
  expect(await panel.evaluate(()=>(globalThis as typeof globalThis & {requests:string[]}).requests)).toEqual([]);
  await submit('In the background, search Google for request validation and summarize a source');
  await panel.getByRole('button',{name:'Yes, continue'}).click();
  const review=panel.getByRole('region',{name:'Research sources'});
  await expect(review).toContainText('Framework reference');
  expect(await activeUrl()).toBe(source.url());
  await review.getByRole('checkbox').check();
  await review.getByRole('button',{name:'Open and read selected sources'}).click();
  await expect(panel.getByRole('region',{name:'Research result'})).toContainText('Request validation checks the input');
  expect(await activeUrl()).toBe(source.url());
  expect(context.pages().some(page=>page.url()==='https://example.org/framework')).toBe(true);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
