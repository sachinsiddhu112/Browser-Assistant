import {attachAcceptanceEvidence} from './command-metrics';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('BA-41: retrying one approved destination does not replay an independent verified navigation',async({},testInfo)=>{
 const path=await mkdtemp(resolve(tmpdir(),'assistant-correction-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(path,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const isExtensionWorker=(candidate:import('@playwright/test').Worker)=>{
   const url=new URL(candidate.url());return url.protocol==='chrome-extension:'&&url.pathname==='/background.js';
  };
  const worker=context.serviceWorkers().find(isExtensionWorker)??await context.waitForEvent('serviceworker',{predicate:isExtensionWorker});
  await expect.poll(()=>worker.evaluate(()=>typeof globalThis.chrome?.storage?.local?.set==='function').catch(()=>false)).toBe(true);
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  const source=await context.newPage();
  const requests:string[]=[];
  await context.route('https://example.com/**',route=>{requests.push(route.request().url());return route.fulfill({contentType:'text/html',body:'<main><h1>Controlled fixture</h1></main>'})});
  await source.goto('https://example.com/start');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const g=globalThis as any,read=chrome.tabs.get.bind(chrome.tabs);
   chrome.tabs.get=async id=>{
    const tab=await read(id);
    if(g.pauseOnlySecond&&tab.url==='https://example.com/first'){
     g.pauseOnlySecond=false;
     return {...tab,status:'loading'};
    }
    return tab;
   };
   Object.defineProperty(g,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const {candidates}=JSON.parse(raw);
     return JSON.stringify({decision:{kind:'navigate',candidate:candidates[0].id}});
    }})
   }});
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Open https://example.com/first in this tab and then open https://example.com/second in this tab');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const approve=panel.getByRole('button',{name:'Open and continue'});
  await approve.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(source).toHaveURL('https://example.com/first');
  await approve.evaluate((button:HTMLButtonElement)=>{
   (globalThis as any).pauseOnlySecond=true;button.click();
  });
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (1/2 verified)');
  await expect(source).toHaveURL('https://example.com/first');
  expect(requests).toEqual(['https://example.com/start','https://example.com/first']);
  await expect(panel.getByRole('button',{name:'Retry objective o2'})).toBeVisible();
  await panel.getByRole('textbox',{name:'Command'}).fill('Try the failed step again.');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(source).toHaveURL('https://example.com/second');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  expect(requests).toEqual(['https://example.com/start','https://example.com/first','https://example.com/second']);
  await expect(panel.getByRole('button',{name:'Retry objective o2'})).toHaveCount(0);
  await expect.poll(()=>panel.evaluate(async()=>{
   const open=indexedDB.open('browser-assistant-context-v1');
   const db=await new Promise<IDBDatabase>((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)});
   try{
    const names=['turnTaskLinks','objectives','actionReceipts'] as const;
    const tx=db.transaction(names);
    const [links,objectives,receipts]=await Promise.all(names.map(key=>{
     const read=tx.objectStore(key).getAll();
     return new Promise<any[]>((resolve,reject)=>{read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error)});
    }));
    return {links:links.map(row=>row.relation).sort(),
     objectives:objectives.map(row=>[row.id.split(':').at(-1),row.revision,row.status]),
     receipts:receipts.map(row=>[row.objectiveId.split(':').at(-1),row.objectiveRevision,
      links.find(link=>link.turnId===row.executedInTurnId)?.relation])};
   }finally{db.close()}
  })).toEqual({links:['corrected','originated'],objectives:[['o1',1,'verified'],['o2',2,'verified']],
   receipts:[['o1',1,'originated'],['o2',2,'corrected']]});
  await attachAcceptanceEvidence(testInfo,{incorrectCompletions:0,duplicateEffects:0,successfulSelectiveRecoveries:1});
 }finally{await context.close();await rm(path,{recursive:true,force:true})}
});

for(const discovery of [false,true])test('a corrected destination saves its verified '+(discovery?'document find':'summary')+' without restarting the task',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-correction-read-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const isExtensionWorker=(candidate:import('@playwright/test').Worker)=>{
   const url=new URL(candidate.url());return url.protocol==='chrome-extension:'&&url.pathname==='/background.js';
  };
  const worker=context.serviceWorkers().find(isExtensionWorker)??await context.waitForEvent('serviceworker',{predicate:isExtensionWorker});
  await expect.poll(()=>worker.evaluate(()=>typeof globalThis.chrome?.storage?.local?.set==='function').catch(()=>false)).toBe(true);
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  const visits:string[]=[];
  await context.route('https://example.com/**',r=>{
   visits.push(new URL(r.request().url()).pathname);
   return r.fulfill({contentType:'text/html',body:'<main><h1>Documentation</h1><p>One to verify and summarize later.</p></main>'});
  });
  const site=await context.newPage();await site.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const g=globalThis as any,read=chrome.tabs.get.bind(chrome.tabs);
   chrome.tabs.get=async id=>{
    const tab=await read(id);
    if(g.pauseSource&&tab.url==='https://example.com/start'){
     g.pauseSource=false;return {...tab,status:'loading'};
    }
    return tab;
   };
   Object.defineProperty(g,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Unexpected planner call')};
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Open https://example.com/notes in this tab and then '+(discovery?'find Documentation on this page; then find summarize on this page':'summarize this page in three points'));
  await site.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>{
   (globalThis as any).pauseSource=true;button.click();
  });
  const retry=panel.getByRole('button',{name:'Retry objective o1'});
  await expect(retry).toBeVisible();
  await expect(site).toHaveURL('https://example.com/start');
  await retry.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://example.com/notes');
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (1/'+(discovery?3:2)+' verified)');
  await expect.poll(()=>panel.evaluate(async()=>{
   const request=indexedDB.open('browser-assistant-context-v1');
   const db=await new Promise<IDBDatabase>((res,rej)=>{request.onsuccess=()=>res(request.result);request.onerror=()=>rej(request.error)});
   try{
    const tx=db.transaction(['objectives','actionReceipts']);
    const get=(name:string)=>new Promise<any[]>((res,rej)=>{
     const req=tx.objectStore(name).getAll();req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error);
    });
    const [objectives,receipts]=await Promise.all([get('objectives'),get('actionReceipts')]);
    return {steps:objectives.map(({requirement,revision,status,readFingerprint})=>[requirement,revision,status,Boolean(readFingerprint)]),
     operations:receipts.map(row=>row.operation)};
   }finally{db.close()}
  })).toEqual({steps:[['navigate',2,'verified',false],['summarize_page',2,'pending',true],...(discovery?[['summarize_page',2,'pending',true]]:[])],operations:['navigate']});
  if(discovery){
   const choose=async()=>{
    await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
    if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
    await panel.getByRole('button',{name:'More tools'}).click();
    await panel.getByRole('button',{name:'Review unfinished tasks'}).click();
    const history=panel.getByRole('region',{name:'Unfinished execution history'});
    await history.locator('details').filter({has:panel.getByRole('button',{name:'Continue this read-only summary',includeHidden:true})}).locator('summary').click();
    await panel.getByRole('button',{name:'Continue this read-only summary'}).click();
   };
   const repeat=async(query:string)=>{
    await panel.getByRole('textbox',{name:'Command'}).fill(query);
    await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   };
   await choose();await repeat('Find a different topic on this page');
   await expect(panel.getByText('The page or read criteria do not match the saved objective.',{exact:false})).toBeVisible();
   await choose();await repeat('Find Documentation on this page');
   await expect(panel.locator('.result-message')).toContainText('Matching rendered content on the current page');
   await expect(panel.locator('.result-message')).toContainText('1 saved step is still unfinished.');
   await expect(panel.locator('.task-outcome')).toHaveCount(0);
   await choose();await repeat('Find summarize on this page');
   await expect(panel.locator('.result-message')).toContainText('One to verify and summarize later.');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  }
  expect(visits).toEqual(['/start','/notes']);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

for(const mode of ['temporary','durable','replaced-document'] as const)test('use corrected result pins revised reads without replaying navigation: '+mode,async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-corrected-continuation-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const isExtensionWorker=(candidate:import('@playwright/test').Worker)=>{
   const url=new URL(candidate.url());return url.protocol==='chrome-extension:'&&url.pathname==='/background.js';
  };
  const worker=context.serviceWorkers().find(isExtensionWorker)??await context.waitForEvent('serviceworker',{predicate:isExtensionWorker});
  await expect.poll(()=>worker.evaluate(()=>typeof globalThis.chrome?.storage?.local?.set==='function').catch(()=>false)).toBe(true);
  if(mode==='durable')await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  const visits:string[]=[];
  await context.route('https://example.com/**',r=>{
   if(r.request().isNavigationRequest())visits.push(new URL(r.request().url()).pathname);
   return r.fulfill({contentType:'text/html',body:'<main><h1>Documentation</h1><p>Cache policy for updates.</p></main>'});
  });
  const site=await context.newPage();await site.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const isolate=()=>panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Unexpected planner call')};
  });
  await isolate();
  await panel.evaluate(()=>{
   const g=globalThis as any,get=chrome.tabs.get.bind(chrome.tabs);
   chrome.tabs.get=async id=>{
    const tab=await get(id);
    if(g.pauseSource&&tab.url==='https://example.com/start'){
     g.pauseSource=false;return {...tab,status:'loading'};
    }
    return tab;
   };
  });
  const run=async(command:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('1. Open https://example.com/notes in this tab; 2. Find Documentation on this page; 3. Find Cache policy on this page; 4. Mute this tab');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>{
   (globalThis as any).pauseSource=true;button.click();
  });
  const retry=panel.getByRole('button',{name:'Retry objective o1'});
  await expect(retry).toBeVisible();
  await expect(site).toHaveURL('https://example.com/start');
  await retry.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://example.com/notes');
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (1/4 verified)');
  if(mode==='replaced-document')await site.reload();
  await panel.reload();await isolate();
  await run('Use the corrected result and continue without opening another tab.');
  if(mode==='replaced-document'){
   await expect(panel.getByText('The saved page or document changed.',{exact:false})).toBeVisible();
   expect(visits).toEqual(['/start','/notes','/notes']);
  }else{
   await expect(panel.locator('.result-message').last()).toContainText('Documentation');
   await expect(panel.locator('.result-message').last()).toContainText('The next read is pinned to this document.');
   await panel.evaluate(()=>{
    Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async(value:string)=>{
     Object.assign(window,{resumedDiagnosticReport:value});
    }});
   });
   await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
   if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
   if(!await panel.getByRole('checkbox',{name:'Show task diagnostics'}).isVisible())await panel.getByRole('button',{name:'More tools'}).click();
   await panel.getByRole('checkbox',{name:'Show task diagnostics'}).check();
   await panel.locator('.execution-log summary').click();
   await panel.getByRole('button',{name:'Copy diagnostic report'}).click();
   await expect(panel.getByText('Copied.',{exact:true})).toBeVisible();
   const copied=await panel.evaluate(()=>(window as Window & {resumedDiagnosticReport:string}).resumedDiagnosticReport);
   expect(JSON.parse(copied).events.filter((row:{stage:string})=>row.stage==='completion')).toEqual([
    expect.objectContaining({objectiveId:'o2',objectiveRevision:2,terminalReason:'partial'}),
   ]);
   expect(copied).not.toContain('Documentation');
   await panel.reload();await isolate();
   await run('Continue the unfinished task.');
   await expect(panel.locator('.result-message').last()).toContainText('Cache policy for updates.');
   await expect(panel.locator('.result-message').last()).toContainText('1 saved step is still unfinished.');
   expect(visits).toEqual(['/start','/notes']);
  }
  expect(await worker.evaluate(async()=>Boolean((await chrome.tabs.query({url:'https://example.com/notes'}))[0].mutedInfo?.muted))).toBe(false);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('a lost navigation reply is reconciled from the exact new document without a second dispatch',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-navigation-reconcile-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://example.com',requests:string[]=[];
  await context.route(origin+'/**',route=>{
   if(route.request().isNavigationRequest())requests.push(route.request().url());
   return route.fulfill({contentType:'text/html',body:'<main><h1>Recovery fixture</h1></main>'});
  });
  const page=await context.newPage();await page.goto(origin+'/source');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   globalThis.fetch=async()=>{throw Error('Unexpected planning request')};
   const update=chrome.tabs.update.bind(chrome.tabs);
   chrome.tabs.update=async (id:number,options:chrome.tabs.UpdateProperties)=>{
    const tab=await update(id,options);
    if(options.url==='https://example.com/destination')throw Error('Navigation acknowledgment lost');
    return tab;
   };
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Open '+origin+'/destination in this tab');
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page).toHaveURL(origin+'/destination');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(requests).toEqual([origin+'/source',origin+'/destination']);
  await expect(panel.getByRole('button',{name:'Retry objective o1'})).toHaveCount(0);
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
