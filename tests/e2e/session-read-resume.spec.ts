import {expect,test,chromium} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {HISTORY_KEY} from '../../apps/extension/core/context/contracts';

for(const mode of ['reload','replace','retry','dependent','durable-dependent','chain','durable-chain','paragraph-chain','long-chain','durable-long-chain'] as const)test('session read continuation: '+mode,async()=>{
 const replaceDocument=mode==='replace';
 const paragraphs=mode==='paragraph-chain';
 const longChain=mode==='long-chain'||mode==='durable-long-chain';
 const chain=mode==='chain'||mode==='durable-chain'||paragraphs||longChain;
 const dependent=chain||mode==='dependent'||mode==='durable-dependent';
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-read-resume-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await expect.poll(()=>worker.evaluate(()=>!!globalThis.chrome?.storage?.session)).toBe(true);
  const visits:string[]=[];
  await context.route('https://example.com/**',route=>{
   visits.push(new URL(route.request().url()).pathname);
   return route.fulfill({contentType:'text/html',body:'<main><h1>Documentation</h1><p>Starting text.</p></main>'});
  });
  const site=await context.newPage();await site.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const isolate=()=>panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Unexpected planner call')};
  });
  await isolate();
  if(mode==='durable-dependent'||mode==='durable-chain'||mode==='durable-long-chain')await panel.evaluate(key=>chrome.storage.local.set({[key]:true}),HISTORY_KEY);
  const run=async(command:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run(dependent?'1. Open https://example.com/notes in this tab; 2. Find useEffect on this page; 3. '+(paragraphs?'Find the Cleanup heading and show the next two paragraphs':'Find cleanup guidance on this page')+(chain?'; 4. Find subscription teardown on this page':'')+(longChain?'; 5. Find resource cleanup on this page; 6. Find final verification on this page':''):
   'Open https://example.com/notes in this tab and then find useEffect on this page');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://example.com/notes');
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed');
  if(replaceDocument)await site.reload();
  if(mode==='retry'){
   await panel.reload();await isolate();
   await run('Continue the unfinished task without opening another tab.');
   await expect(panel.locator('.result-message').last()).toContainText('couldn’t verify matching content');
   expect(visits).toEqual(['/start','/notes']);
  }
  await site.evaluate(()=>{const p=document.createElement('p');p.textContent='useEffect cleans up the prior subscription.';document.querySelector('main')!.replaceChildren(p)});
  await panel.reload();await isolate();
  await run(mode==='retry'?'Retry only the failed step.':'Continue the unfinished task without opening another tab.');
  if(replaceDocument){
   await expect(panel.getByText('The saved page or document changed.',{exact:false})).toBeVisible();
   expect(visits).toEqual(['/start','/notes','/notes']);
  }else{
   await expect(panel.locator('.result-message').last()).toContainText('useEffect cleans up the prior subscription');
   expect(visits).toEqual(['/start','/notes']);
   if(dependent){
    await expect(panel.locator('.result-message').last()).toContainText('The next read is pinned to this document.');
    await site.evaluate(paragraphs=>{const p=document.createElement('p');p.textContent='Cleanup guidance for custom subscriptions.';
     const main=document.querySelector('main')!;
     if(paragraphs){const h=document.createElement('h2'),second=document.createElement('p');h.textContent='Cleanup';second.textContent='Release the saved listener.';main.replaceChildren(h,p,second)}
     else main.replaceChildren(p);
    },paragraphs);
    await panel.reload();await isolate();
    await run('Continue the unfinished task.');
    await expect(panel.locator('.result-message').last()).toContainText('Cleanup guidance for custom subscriptions.');
    if(paragraphs)await expect(panel.locator('.result-message').last()).toContainText('Release the saved listener.');
    expect(visits).toEqual(['/start','/notes']);
    if(chain){
     await expect(panel.locator('.result-message').last()).toContainText('The next read is pinned to this document.');
     await site.evaluate(()=>{const p=document.createElement('p');p.textContent='Subscription teardown releases resources.';document.querySelector('main')!.replaceChildren(p)});
     await panel.reload();await isolate();
     await run('Continue the unfinished task.');
     await expect(panel.locator('.result-message').last()).toContainText('Subscription teardown releases resources.');
     if(longChain)for(const sentence of ['Resource cleanup releases memory.','Final verification checks the result.']){
      await expect(panel.locator('.result-message').last()).toContainText('The next read is pinned to this document.');
      await site.evaluate(text=>{
       const paragraph=document.createElement('p');
       paragraph.textContent=text;
       document.querySelector('main')!.replaceChildren(paragraph);
      },sentence);
      await panel.reload();await isolate();
      await run('Continue the unfinished task.');
      await expect(panel.locator('.result-message').last()).toContainText(sentence);
     }
     await expect(panel.locator('.task-outcome summary').last()).toContainText('Outcome: completed');
     expect(visits).toEqual(['/start','/notes']);
    }
   }
  }
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

for(const mode of ['temporary continuation','explicit durable history','later effect stays pending'] as const)
 test('selective recovery preserves an independently verified read: '+mode,async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'assistant-independent-resume-'));
  const extension=resolve('apps/extension/.output/chrome-mv3-test');
  const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
   args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  try{
   const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
   const visits:string[]=[];
   await context.route('https://example.com/**',route=>{
    if(route.request().isNavigationRequest())visits.push(new URL(route.request().url()).pathname);
    return route.fulfill({contentType:'text/html',body:'<main><h1>Cache policy</h1><p>Use the documented cache policy.</p></main>'});
   });
   const site=await context.newPage();await site.goto('https://example.com/start');
   const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
   const isolate=()=>panel.evaluate(()=>{
    Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
    globalThis.fetch=async()=>{throw Error('Public exact reads and continuation must stay local')};
   });
   await isolate();
   const durable=mode==='explicit durable history',pendingEffect=mode==='later effect stays pending';
   if(durable)await panel.evaluate(key=>chrome.storage.local.set({[key]:true}),HISTORY_KEY);
   const run=async(command:string)=>{
    await panel.getByRole('textbox',{name:'Command'}).fill(command);
    await site.bringToFront();
    await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   };
   await run('Open https://example.com/notes in this tab; then find teardown on this page; separately find Cache policy on this page'+
    (pendingEffect?'; then mute this tab':''));

   await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
   await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (2/'+(pendingEffect?'4':'3')+' verified)');

   await expect(panel.locator('.result-message').last()).toContainText('Cache policy');
   await site.evaluate(()=>{document.querySelector('main')!.innerHTML='<p>Teardown releases the subscription.</p>'});
   await panel.reload();await isolate();
   if(durable){
    await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
    if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
    await panel.getByRole('button',{name:'More tools'}).click();
    await panel.getByRole('button',{name:'Review unfinished tasks'}).click();
    const history=panel.getByRole('region',{name:'Unfinished execution history'});
    await history.locator('summary').click();
    await history.getByRole('button',{name:'Continue this read-only summary'}).click();
   }
   await run(durable?'Find teardown on this page.':'Retry only the failed step.');
   await expect(panel.locator('.result-message').last()).toContainText('Teardown releases the subscription.');
   await expect(panel.locator('.result-message').last()).not.toContainText('Cache policy');
   if(pendingEffect){
    await expect(panel.locator('.result-message').last()).toContainText('1 saved step is still unfinished.');
    expect(await worker.evaluate(async()=> Boolean((await chrome.tabs.query({url:'https://example.com/notes'}))[0].mutedInfo?.muted))).toBe(false);
   }else await expect(panel.locator('.task-outcome summary').last()).toContainText('Outcome: completed');
   expect(visits).toEqual(['/start','/notes']);
  }finally{await context.close();await rm(dir,{recursive:true,force:true})}
 });

for(const durable of [false,true])test('resume skips a verified independent sibling across reloads ('+(durable?'durable':'temporary')+')',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-sibling-recovery-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const visits:string[]=[];
  await context.route('https://example.com/**',route=>{
   if(route.request().isNavigationRequest())visits.push(new URL(route.request().url()).pathname);
   return route.fulfill({contentType:'text/html',body:'<main><h1>Cache policy</h1><p>Apply the published cache policy.</p></main>'});
  });
  const site=await context.newPage();await site.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const isolate=()=>panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Reading and continuation must not use a provider')};
  });
  await isolate();
  if(durable)await panel.evaluate(key=>chrome.storage.local.set({[key]:true}),HISTORY_KEY);
  const run=async(command:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('Open https://example.com/notes in this tab; then find teardown on this page; separately find Cache policy on this page; separately find unsubscribe on this page');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (2/4 verified)');
  await expect(panel.locator('.result-message').last()).toContainText('Cache policy');

  await site.evaluate(()=>{document.querySelector('main')!.innerHTML='<p>Teardown releases the resource.</p>'});
  await panel.reload();await isolate();
  await run('Retry only the failed step.');
  await expect(panel.locator('.result-message').last()).toContainText('Teardown releases the resource.');
  await expect(panel.locator('.result-message').last()).toContainText('1 saved step is still unfinished.');
  await expect(panel.locator('.result-message').last()).toContainText('The next read is pinned to this document.');
  await expect(panel.locator('.result-message').last()).not.toContainText('Cache policy');

  await site.evaluate(()=>{document.querySelector('main')!.innerHTML='<p>Unsubscribe closes an active subscription.</p>'});
  await panel.reload();await isolate();
  await run('Continue the unfinished task without opening another tab.');
  await expect(panel.locator('.result-message').last()).toContainText('Unsubscribe closes an active subscription.');
  await expect(panel.locator('.task-outcome summary').last()).toContainText('Outcome: completed');
  expect(visits).toEqual(['/start','/notes']);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('resume the pinned read when a side-panel reload interrupts its pre-dispatch observation',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-interrupted-read-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await worker.evaluate(key=>chrome.storage.local.set({[key]:true}),HISTORY_KEY);
  const visits:string[]=[];
  await context.route('https://example.com/**',route=>{
   if(route.request().isNavigationRequest())visits.push(new URL(route.request().url()).pathname);
   return route.fulfill({contentType:'text/html',body:'<main><p>The local cache keeps a verified copy.</p></main>'});
  });
  const site=await context.newPage();await site.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const isolate=()=>panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Read continuation must stay local')};
  });
  await isolate();
  await panel.evaluate(()=>{
   const execute=chrome.scripting.executeScript.bind(chrome.scripting);
   chrome.scripting.executeScript=(async (injection:chrome.scripting.ScriptInjection)=>{
    if(injection.args?.[0]==='https://example.com/notes'&&injection.args?.[1]==='local cache'){
     document.body.dataset.heldRead='true';
     return await new Promise(()=>{});
    }
    return await execute(injection);
   }) as typeof execute;
  });
  const run=async(command:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('Open https://example.com/notes in this tab and then find local cache on this page');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://example.com/notes');
  await expect(panel.locator('body')).toHaveAttribute('data-held-read','true');

  await panel.reload();await isolate();
  await expect.poll(()=>panel.evaluate(async()=>{
   const request=indexedDB.open('browser-assistant-context-v1');
   const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
   });
   try{
    const tx=db.transaction(['tasks','actionAttempts']);
    const all=(name:string)=>new Promise<any[]>((resolve,reject)=>{
     const req=tx.objectStore(name).getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    const [tasks,attempts]=await Promise.all([all('tasks'),all('actionAttempts')]);
    return {tasks:tasks.map(row=>row.status),attempts:attempts.map(row=>[row.operation,row.status])};
   }finally{db.close()}
  })).toEqual({tasks:['running'],attempts:[['navigate','verified']]});
  await run('Continue from where you stopped.');
  await expect(panel.locator('.result-message').last()).toContainText('The local cache keeps a verified copy.');
  expect(visits).toEqual(['/start','/notes']);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
