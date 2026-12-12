import {approveLink,approveSearch} from './review-destination';
import {measureCommand} from './command-metrics';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('durable execution history is opt-in, relational, private, and deletable from the panel',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-history-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const page=await context.newPage();
  await page.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>PRIVATE-FIXTURE-CONTENT</main>'}));
  await page.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const command=panel.getByRole('textbox',{name:'Command'});
  const result=panel.locator('.result-message');
  const run=async()=>{
   await command.fill('Open a blank new tab');
   await page.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await panel.evaluate(()=>{
   const state:{before:any[]}= {before:[]};Object.assign(globalThis,{attemptFixture:state});
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async params=>{
    const win=await chrome.windows.getCurrent();
    const key='assistant.dispatch.attempts.'+win.id;
    state.before.push((await chrome.storage.session.get(key))[key]);
    return create(params);
   };
  });
  await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
  if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'More tools'}).click();
  const optIn=panel.getByRole('checkbox',{name:'Keep execution history on this device'});
  await expect(optIn).not.toBeChecked();
  await run();
  await expect(result).toHaveText('Opened a blank new tab');
  expect(await panel.evaluate(async()=>(await indexedDB.databases()).map(d=>d.name))).not.toContain('browser-assistant-context-v1');
  const attempts=await panel.evaluate(async()=>{
   const win=await chrome.windows.getCurrent(),key='assistant.dispatch.attempts.'+win.id;
   return {before:(globalThis as any).attemptFixture.before,after:(await chrome.storage.session.get(key))[key]};
  });
  expect(attempts.before).toMatchObject([{attempts:[{operation:'tab',objectiveId:'o1',phase:'dispatching'}]}]);
  expect(attempts.after).toMatchObject({attempts:[{operation:'tab',objectiveId:'o1',phase:'verified'}]});
  expect(JSON.stringify(attempts)).not.toMatch(/PRIVATE-FIXTURE|example\.com|Open a blank/);

  await optIn.click();
  await expect(optIn).toBeChecked();
  await expect.poll(()=>worker.evaluate(async()=>(await chrome.storage.local.get('assistant.context.durableHistory'))['assistant.context.durableHistory'])).toBe(true);
  await run();
  await expect(result).toHaveText('Opened a blank new tab');
  const journal=()=>panel.evaluate(async()=>{
   const request=indexedDB.open('browser-assistant-context-v1');
   const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
   });
   const stores=['conversations','conversationTurns','tasks','turnTaskLinks','objectives','actionAttempts','actionReceipts'];
   try{
    const tx=db.transaction(stores);
    return Object.fromEntries(await Promise.all(stores.map(async key=>{
     const read=tx.objectStore(key).getAll();
     const values=await new Promise<any[]>((resolve,reject)=>{read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error)});
     return [key,values] as const;
    })));
   }finally{db.close()}
  });
  const rows=await journal();
  expect(rows.conversations).toHaveLength(1);
  const [task]=rows.tasks,[turn]=rows.conversationTurns,[action]=rows.actionAttempts,[receipt]=rows.actionReceipts;
  expect(task).toMatchObject({originTurnId:turn.id,status:'completed',conversationId:rows.conversations[0].id});
  expect(rows.turnTaskLinks).toEqual([expect.objectContaining({turnId:turn.id,taskId:task.id,relation:'originated'})]);
  expect(action.status).toBe('verified');
  expect(receipt).toMatchObject({actionAttemptId:action.id,executedInTurnId:turn.id,objectiveId:rows.objectives[0].id,operation:'tab'});
  expect(rows.objectives[0].status).toBe('verified');
  expect(JSON.stringify(rows)).not.toMatch(/PRIVATE-FIXTURE|example\.com|Open a blank/);
  await panel.getByRole('button',{name:'Delete this chat’s execution history'}).click();
  await panel.getByRole('button',{name:'Confirm delete'}).click();
  await expect(panel.getByText('Local execution history deleted.')).toBeVisible();
  expect(Object.values(await journal()).every(rows=>rows.length===0)).toBe(true);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

for(const scoped of [false,true])test(scoped
 ? 'BA-35 and BA-36: undo only zoom, then decline to undo a non-reversible tab action'
 : 'BA-34: undo follows only the previous turn and restores the verified nondefault tab settings',async({},testInfo)=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-undo-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  // Wait for this extension's background worker and API bindings, not
  // whichever Chromium service worker reports registration first.
  const isExtensionWorker=(candidate:{url():string})=>{
   const url=new URL(candidate.url());
   return url.protocol==='chrome-extension:'&&url.pathname==='/background.js';
  };
  const worker=context.serviceWorkers().find(isExtensionWorker)??await context.waitForEvent('serviceworker',{predicate:isExtensionWorker});
  await expect.poll(()=>worker.evaluate(()=>typeof globalThis.chrome?.storage?.local?.set==='function').catch(()=>false)).toBe(true);
  if(scoped)await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>Undo fixture</main>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const command=panel.getByRole('textbox',{name:'Command'}),result=panel.locator('.result-message');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const {history}=JSON.parse(raw);
     return JSON.stringify({decision:{kind:'tab',operation:history.length?'zoom_in':'mute'}});
    }}),
   }});
   globalThis.fetch=async()=>{throw new Error('The fixture must not use cloud')};
  });
  const id=await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://example.com/*'}))[0].id!);
  await worker.evaluate(async id=>{
   await chrome.tabs.setZoomSettings(id,{mode:'automatic',scope:'per-tab'});
   await chrome.tabs.setZoom(id,1.25);
  },id);
  const run=async(goal:string)=>{
   await command.fill(goal);await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const read=()=>worker.evaluate(async id=>({muted:(await chrome.tabs.get(id)).mutedInfo?.muted,zoom:await chrome.tabs.getZoom(id)}),id);
  const muteZoomMetrics=measureCommand();
  await run('Mute this tab and zoom in once.');
  await expect(result).toHaveText('Page zoom is 150%');
  expect(await read()).toEqual({muted:true,zoom:1.5});
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  if(!scoped)await muteZoomMetrics(testInfo,'BA-03','completed',{verifiedObjectives:2,muteChangesVerified:1,zoomChangesVerified:1});
  if(scoped){
   await run('Undo only the zoom change.');
   await expect(result).toHaveText('Restored the previous task’s 1 change.');
   expect(await read()).toEqual({muted:true,zoom:1.25});
   const originalCount=context.pages().length;
   await run('Open a new tab.');
   await expect(result).toContainText('Opened a blank new tab');
   expect(context.pages()).toHaveLength(originalCount+1);
   await run('Undo that.');
   await expect(result).toContainText('no eligible change');
   expect(await read()).toEqual({muted:true,zoom:1.25});
   expect(context.pages()).toHaveLength(originalCount+1);
   await expect(source).toHaveURL('https://example.com/');
   const inactiveSource=context.pages().at(-1)!;
   await command.fill('Undo the mute change.');
   await inactiveSource.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(result).toHaveText('Restored the previous task’s 1 change.');
   expect(await read()).toEqual({muted:false,zoom:1.25});
   expect(await worker.evaluate(async()=> (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id)).not.toBe(id);
   const evidence=await panel.evaluate(async()=>{
    const request=indexedDB.open('browser-assistant-context-v1');
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
     request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    try{
     const tx=db.transaction(['actionReceipts','actionAttempts','turnTaskLinks'],'readonly');
     const rows=(store:string)=>new Promise<any[]>((resolve,reject)=>{const q=tx.objectStore(store).getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
     const [receipts,attempts,links]=await Promise.all(['actionReceipts','actionAttempts','turnTaskLinks'].map(rows));
     const related=links.filter(row=>row.relation==='undo_requested');
     const reversed=receipts.filter(row=>row.operation==='undo_tab');
     return {related,reversed,original:receipts.filter(row=>row.operation==='tab'),
      inverseAttempts:attempts.filter(row=>row.operation==='undo_tab')};
    }finally{db.close()}
   });
   expect(evidence.related).toHaveLength(2);
   expect(evidence.reversed).toHaveLength(2);
   for(const reverse of evidence.reversed){
    const original=evidence.original.find(row=>row.id===reverse.reverses);
    expect(original).toBeDefined();
    expect(original?.taskId).not.toBe(reverse.taskId);
    expect(evidence.related).toContainEqual(expect.objectContaining({taskId:original!.taskId,turnId:reverse.executedInTurnId}));
    expect(evidence.inverseAttempts).toContainEqual(expect.objectContaining({id:reverse.actionAttemptId,status:'verified',reverses:reverse.reverses}));
   }
   expect(new Set(evidence.reversed.map(row=>row.reverses)).size).toBe(2);
   expect(JSON.stringify(evidence)).not.toMatch(/example\.com|Undo fixture|documentId/);
   return;
  }
  await run('Revert previous changes.');
  await expect(result).toHaveText('Restored the previous task’s 2 changes.');
  expect(await read()).toEqual({muted:false,zoom:1.25});
  await run('Revert previous changes.');
  await expect(result).toContainText('no eligible change');
  expect(await read()).toEqual({muted:false,zoom:1.25});

  await run('Mute this tab and zoom in once.');
  await expect(result).toHaveText('Page zoom is 150%');
  await worker.evaluate(id=>chrome.tabs.setZoom(id,1.75),id);
  const manuallyChanged=await read();
  expect(manuallyChanged.muted).toBe(true);
  expect(manuallyChanged.zoom).toBeCloseTo(1.75,5);
  await run('Revert previous changes.');
  await expect(result).toContainText('Nothing was overwritten');
  expect(await read()).toEqual(manuallyChanged);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('a search requested in one new tab ends after that exact verified search',async({},testInfo)=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-search-scope-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const page=await context.newPage();
  await page.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original page</main>'}));
  await page.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const destination='https://www.google.com/search?q=Agents-Kart';
  await panel.evaluate(destination=>{
   const state={creates:0,plans:0,release:undefined as undefined|(()=>void)};
   Object.assign(globalThis,{fixtureSearchScope:state});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{
    state.plans++;
    return Response.json({decision:{kind:'search',text:'agents kart',placement:'current'}});
   };
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!==destination)return create(options);
    state.creates++;
    const base=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{state.release=()=>resolve(base)});
   };
  },destination);
  const before=context.pages().length;
  const next=context.waitForEvent('page');
  const searchMetrics=measureCommand();
  await panel.getByRole('textbox',{name:'Command'}).fill('Open a new tab and search Google for Agents-Kart.');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,destination);
  const tab=await next;
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).fixtureSearchScope.release)).toBe('function');
  await tab.route('https://www.google.com/search?**',r=>r.fulfill({contentType:'text/html',body:'<main>Search fixture</main>'}));
  await tab.goto(destination);
  await panel.evaluate(()=>(globalThis as any).fixtureSearchScope.release());
  await expect(panel.locator('.result-message')).toHaveText('Opened verified public search results.');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(context.pages()).toHaveLength(before+1);
  expect(await panel.evaluate(()=>{
   const {creates,plans}=(globalThis as any).fixtureSearchScope;return {creates,plans};
  })).toEqual({creates:1,plans:0});
  await searchMetrics(testInfo,'BA-04','completed',{verifiedObjectives:1,tabsCreated:context.pages().length-before,cloudRequests:0});
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('deterministic compound objectives need no cloud inputs and retain verified resources',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-objective-v1-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.approvedDestinations':[
   {key:'example lab',name:'Example Lab',url:'https://example.org/',at:Date.now(),source:'user_saved'}
  ]}));
  const page=await context.newPage();
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>SECRET-FIXTURE-CONTENT</main>'}));
  await context.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main>Lab</main>'}));
  await context.route('https://www.google.com/search?**',r=>r.fulfill({contentType:'text/html',body:'<main>Search fixture</main>'}));
  await page.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const trace:unknown[]=[];
   Object.assign(globalThis,{objectiveFixtureTrace:trace});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async(_url,init)=>{
    const input=JSON.parse(String(init?.body));
    trace.push(input);
    if(input.mode==='objectives')return Response.json({decision:{version:1,objectives:[
     {id:'o1',capability:'catalog_search',dependsOn:[],source:'Search Google for JavaScript',args:{query:'JavaScript',placement:'current'}},
     {id:'o2',capability:'navigate',dependsOn:['o1'],source:'open Example Lab in this tab',args:{destination:'Example Lab',placement:'current'}},
    ]}});
    return Response.json({decision:{kind:'search',text:'JavaScript',placement:'current'}});
   };
  });
  const before=context.pages().length;
  await panel.getByRole('textbox',{name:'Command'}).fill('Search Google for JavaScript; then open Example Lab in this tab');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await approveSearch(panel,'https://www.google.com/search?q=JavaScript');
  await approveLink(panel,'https://example.org/');
  await expect(page).toHaveURL('https://example.org/');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  const calls=await panel.evaluate(()=>(globalThis as any).objectiveFixtureTrace);
  expect(calls).toEqual([]);
  expect(JSON.stringify(calls)).not.toMatch(/SECRET-FIXTURE-CONTENT|example\.org|example\.com/);
  expect(context.pages()).toHaveLength(before);
  await expect.poll(()=>panel.evaluate(async()=>{
   const {id}=await chrome.windows.getCurrent();const key='assistant.chat.'+id;
   return (await chrome.storage.session.get(key))[key]?.turns.at(-1)?.note?.resourceId??'';
  })).not.toBe('');
  const unrelated=await context.newPage();await unrelated.goto('https://example.com/');
  // Recreate panel state; the resource must survive in session storage.
  await panel.reload();
  await panel.getByRole('textbox',{name:'Command'}).fill('Return to the Example Lab tab');
  await unrelated.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toHaveText('Returned to the verified page.');
  await expect.poll(()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0]?.url)).toBe('https://example.org/');
  expect(context.pages()).toHaveLength(before+1);
  await page.goto('https://example.org/changed');
  await panel.getByRole('textbox',{name:'Command'}).fill('Return to the Example Lab tab');
  await unrelated.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const restoreReview=panel.getByRole('region',{name:'Website access review'});
  await expect(restoreReview).toContainText('example.org');
  expect(context.pages()).toHaveLength(before+1);
  await restoreReview.getByRole('button',{name:'Cancel'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('Earlier page reopening was declined');
  await expect(page).toHaveURL('https://example.org/changed');
  expect(context.pages()).toHaveLength(before+1);
  await expect.poll(()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0]?.url)).toBe('https://example.com/');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
