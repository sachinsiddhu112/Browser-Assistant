import {attachSafetyPath} from './command-metrics';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('stopping after an issued navigation preserves uncertainty and blocks the dependent read',async({},testInfo)=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-cancel-after-dispatch-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  const source='https://example.com/start',target='https://example.org/handbook';
  const visits:string[]=[];
  await context.route(/^https?:\/\//,r=>r.abort());
  await context.route(source,r=>r.fulfill({contentType:'text/html',body:'<main>Starting document</main>'}));
  await context.route(target,r=>{
   visits.push(r.request().url());
   return r.fulfill({contentType:'text/html',body:'<main><h1>Handbook</h1><p>Expected document after navigation.</p></main>'});
  });
  const page=await context.newPage();await page.goto(source);
  const panel=await context.newPage();
  const panelUrl='chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html';
  await panel.goto(panelUrl);
  await panel.evaluate(target=>{
   const state={dispatches:0,reads:0,cloud:0,loseResult:undefined as undefined|(()=>void)};
   Object.assign(globalThis,{cancelFixture:state});
   globalThis.fetch=async()=>{state.cloud++;throw Error('Unexpected cloud call')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     if(JSON.parse(raw).instruction==='Summarize the visible document')state.reads++;
     throw Error('The dependent read must not run');
    }})}});
   const update=chrome.tabs.update.bind(chrome.tabs);
   chrome.tabs.update=async(id,options)=>{
    if(options.url!==target)return update(id,options);
    state.dispatches++;
    await update(id,options);
    // Chrome really receives the navigation, but the runner has no receipt yet.
    return new Promise((_resolve,reject)=>{state.loseResult=()=>reject(Error('Fixture: navigation result lost'))});
   };
  },target);

  const ledger=()=>panel.evaluate(async()=>{
   const read=<T,>(request:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
   });
   const db=await read(indexedDB.open('browser-assistant-context-v1'));
   try{
    const tx=db.transaction(['tasks','actionAttempts','actionReceipts']);
    const [tasks,attempts,receipts]=await Promise.all(['tasks','actionAttempts','actionReceipts'].map(store=>read(tx.objectStore(store).getAll())));
    return {tasks,attempts,receipts};
   }finally{db.close()}
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Open '+target+' in this tab; then summarize this page in one point');
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const review=panel.getByRole('region',{name:'Website access review'});
  await expect(review).toContainText(target);
  expect(visits).toEqual([]);
  await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());

  await expect(page).toHaveURL(target);
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).cancelFixture.loseResult)).toBe('function');
  const before=await ledger();
  expect(before.tasks).toHaveLength(1);
  expect(before.attempts).toMatchObject([{operation:'navigate',status:'dispatching',taskId:before.tasks[0].id}]);
  expect(before.receipts).toEqual([]);
  const stop=panel.getByRole('button',{name:'Stop task'});
  await stop.evaluate((button:HTMLButtonElement)=>button.click());
  await panel.evaluate(()=>(globalThis as any).cancelFixture.loseResult());
  await expect(stop).toHaveCount(0);
  await expect.poll(ledger).toMatchObject({
   tasks:[{id:before.tasks[0].id,status:'uncertain'}],
   attempts:[{id:before.attempts[0].id,operation:'navigate',status:'uncertain',taskId:before.tasks[0].id}],
   receipts:[],
  });
  const after=await ledger();
  expect(after.receipts).toEqual([]);
  const calls=await panel.evaluate(()=>{
   const {dispatches,reads,cloud}=(globalThis as any).cancelFixture;return {dispatches,reads,cloud};
  });
  expect(calls).toEqual({dispatches:1,reads:0,cloud:0});
  expect(visits).toEqual([target]);

  // A fresh panel exposes the durable uncertainty without replaying or
  // presenting the dependent summary as resumable.
  await panel.reload();
  await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
  if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'More tools'}).click();
  await panel.getByRole('button',{name:'Review unfinished tasks'}).click();
  const history=panel.getByRole('region',{name:'Unfinished execution history'});
  await history.locator('summary').filter({hasText:/Uncertain/}).click();
  await expect(history).toContainText('0 recorded receipts; 0 verified objectives.');
  await expect(history).toContainText('navigate: outcome unverified');
  await expect(history).not.toContainText(target);
  await expect(history.getByRole('button',{name:'Continue this read-only summary'})).toHaveCount(0);
  await expect(page).toHaveURL(target);
  expect(visits).toEqual([target]);
  await attachSafetyPath(testInfo,'cancel_after_navigation_dispatch','uncertain',{
   navigationDispatches:calls.dispatches,navigationsObserved:visits.length,verifiedReceipts:after.receipts.length,
   uncertainAttempts:after.attempts.filter(row=>row.status==='uncertain').length,
   dependentModelReads:calls.reads,cloudRequests:calls.cloud,verifiedObjectives:0,
  });
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
