import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('Chrome restart exposes unresolved execution evidence without replaying the operation',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-interrupted-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const launch=()=>chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 let context=await launch();
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>PRIVATE-INTERRUPTION-FIXTURE</main>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();
  const panelUrl='chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html';
  await panel.goto(panelUrl);
  // Simulate losing the process after the browser call is issued and before receipt.
  await panel.evaluate(()=>{
   chrome.tabs.create=async()=>{Object.assign(globalThis,{fixtureDispatchReached:true});return new Promise(()=>{})};
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Open a blank new tab');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect.poll(()=>panel.evaluate(()=>(globalThis as any).fixtureDispatchReached??false)).toBe(true);
  await context.close();
  context=await launch();
  const after=await context.newPage();await after.goto(panelUrl);
  await after.evaluate(()=>{
   const state={dispatches:0,inferences:0};
   Object.assign(globalThis,{fixtureAfterRestart:state});
   chrome.tabs.create=async()=>{state.dispatches++;throw new Error('Unexpected replay')};
   globalThis.fetch=async()=>{state.inferences++;throw new Error('Unexpected inference')};
  });
  await after.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
  if(await after.getByRole('button',{name:'Open configuration'}).isVisible())await after.getByRole('button',{name:'Open configuration'}).click();
  await after.getByRole('button',{name:'More tools'}).click();
  await after.getByRole('button',{name:'Review unfinished tasks'}).click();
  const history=after.getByRole('region',{name:'Unfinished execution history'});
  await expect(history.getByText('Read-only history.',{exact:false})).toBeVisible();
  await history.locator('summary').filter({hasText:/Not finalized|Uncertain/}).click();
  await expect(history).toContainText('0 recorded receipts; 0 verified objectives.');
  await expect(history).toContainText('One or more operations may have run');
  await expect(history).toContainText('tab: outcome unverified');
  await expect(history).not.toContainText(/PRIVATE-INTERRUPTION-FIXTURE|example\.com|Open a blank new tab/);
  await expect(after.getByRole('textbox',{name:'Command'})).toHaveValue('');
  expect(await after.evaluate(()=>(globalThis as any).fixtureAfterRestart)).toEqual({dispatches:0,inferences:0});
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('an unfinished local summary can explicitly continue after Chrome restarts',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-resume-summary-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const launch=()=>chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 let context=await launch();
 async function openPanel(){
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  return {worker,panel};
 }
 async function journal(panel:import('@playwright/test').Page){
  return panel.evaluate(async()=>{
   const request=indexedDB.open('browser-assistant-context-v1');
   const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
   });
   try{
    const names=['tasks','turnTaskLinks','actionReceipts'] as const,tx=db.transaction(names);
    const [tasks,links,receipts]=await Promise.all(names.map(key=>{
     const query=tx.objectStore(key).getAll();
     return new Promise<any[]>((resolve,reject)=>{query.onsuccess=()=>resolve(query.result);query.onerror=()=>reject(query.error)});
    }));
    return {tasks,links,receipts};
   }finally{db.close()}
  });
 }
 try{
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><h1>First observation</h1><p>A local summary was requested.</p></main>'}));
  const initial=await context.newPage();await initial.goto('https://example.com/article');
  const {worker,panel}=await openPanel();
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw new Error('A private summary must not use the cloud')};
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Summarize this page in one point.');
  await initial.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('couldn’t summarize the verified page');
  const prior=(await journal(panel)).tasks[0];expect(['blocked','partial']).toContain(prior.status);

  await context.close();context=await launch();
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Fresh observation</h1><p>Restart verified the current page.</p></main>'}));
  const active=await context.newPage();await active.goto('https://example.com/article');
  const {panel:restored}=await openPanel();
  await restored.evaluate(()=>{
   const state={calls:[] as any[],fetches:0};Object.assign(globalThis,{resumeSummaryFixture:state});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     state.calls.push(JSON.parse(raw));return JSON.stringify({points:['Restart verified the current page.']});
    }})}});
   globalThis.fetch=async()=>{state.fetches++;throw new Error('A private summary must not use the cloud')};
  });
  const select=async()=>{
   await restored.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
   if(await restored.getByRole('button',{name:'Open configuration'}).isVisible())await restored.getByRole('button',{name:'Open configuration'}).click();
   await restored.getByRole('button',{name:'More tools'}).click();
   await restored.getByRole('button',{name:'Review unfinished tasks'}).click();
   const history=restored.getByRole('region',{name:'Unfinished execution history'});
   await history.locator('details').filter({has:restored.getByRole('button',{name:'Continue this read-only summary',includeHidden:true})}).locator('summary').click({timeout:5_000});
   await restored.getByRole('button',{name:'Continue this read-only summary'}).click();
  };
  // A changed browser epoch is not permission to bind a different URL, even on the same origin.
  const unrelated=await context.newPage();await unrelated.goto('https://example.com/unrelated');
  await select();
  await restored.getByRole('textbox',{name:'Command'}).fill('Summarize this page in one point.');
  await unrelated.bringToFront();await restored.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(restored.getByText('The page or read criteria do not match the saved objective.',{exact:false})).toBeVisible();
  await select();
  await expect(restored.getByText('Open the intended page and describe the summary again.',{exact:false})).toBeVisible();
  expect(await restored.evaluate(()=>(globalThis as any).resumeSummaryFixture)).toEqual({calls:[],fetches:0});
  await restored.getByRole('textbox',{name:'Command'}).fill('Summarize this page in one point.');
  await active.bringToFront();await restored.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(restored.locator('.result-message')).toContainText('1. Restart verified the current page.');
  await expect(restored.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  const after=await journal(restored);expect(after.tasks).toHaveLength(1);
  expect(after.tasks[0]).toMatchObject({id:prior.id,status:'completed',originTurnId:prior.originTurnId});
  expect(after.links.map(row=>row.relation).sort()).toEqual(['continued','originated']);
  expect(after.receipts).toMatchObject([{taskId:prior.id,executedInTurnId:after.links.find(row=>row.relation==='continued').turnId,operation:'page_summary'}]);
  expect(await restored.evaluate(()=>(globalThis as any).resumeSummaryFixture)).toEqual({calls:[{
   instruction:'Summarize the visible document',count:1,excerpts:['Fresh observation','Restart verified the current page.']
  }],fetches:0});
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
