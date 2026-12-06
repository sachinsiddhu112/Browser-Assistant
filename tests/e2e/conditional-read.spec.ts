import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('Run task distinguishes a matched heading, bounded negative and unknown without inference or browser effects',async()=>{
 const temp=await mkdtemp(resolve(tmpdir(),'assistant-conditional-read-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(temp,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://example.org';
  const body={
   '/present':'<main><h2>Install</h2><p>First eligible paragraph.</p><form><p>PRIVATE-FORM-COPY</p></form><p>Second eligible paragraph.</p><p>Out of scope.</p></main>',
   '/missing':'<main><h2>Install elsewhere</h2><p>Nothing under the exact heading.</p><h2 hidden>Install</h2></main>',
   '/unknown':'<main aria-busy="true"><h2>Install</h2><p>INCOMPLETE-RENDER</p></main>',
  };
  let navigations=0;
  await context.route(origin+'/**',route=>{
   navigations++;return route.fulfill({contentType:'text/html',body:body[new URL(route.request().url()).pathname as keyof typeof body]??'<main>Unplanned URL</main>'});
  });
  const page=await context.newPage(),panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const calls={local:0,cloud:0};
   Object.assign(globalThis,{conditionalFixture:calls});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>{calls.local++;throw Error('Conditional read must not invoke a model')}}});
   globalThis.fetch=async()=>{calls.cloud++;throw Error('Conditional read must not use cloud')};
  });
  const tabs=context.pages().length;
  const result=panel.locator('.result-message');
  const run=async(goal='If the heading “Install” is visible on this page, show me the next two paragraphs.')=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };

  await page.goto(origin+'/present');await run();
  await expect(result).toContainText('The heading “Install” was visible.');
  await expect(result).toContainText('First eligible paragraph.');
  await expect(result).toContainText('Second eligible paragraph.');
  await expect(result).not.toContainText(/PRIVATE-FORM-COPY|Out of scope/);
  await expect(page).toHaveURL(origin+'/present');

  await page.goto(origin+'/missing');await run();
  await expect(result).toContainText('I skipped the quote.');
  await expect(result).not.toContainText('Nothing under the exact heading.');
  await expect(page).toHaveURL(origin+'/missing');

  await page.goto(origin+'/unknown');await run();
  await expect(result).toContainText('couldn’t establish whether that heading was present');
  await expect(result).not.toContainText('INCOMPLETE-RENDER');
  await expect(page).toHaveURL(origin+'/unknown');

  await run('Close this tab only if the heading “Install” is visible.');
  await expect(result).toContainText('No action ran.');
  expect(context.pages()).toHaveLength(tabs);
  expect(navigations).toBe(3);
  expect(await panel.evaluate(()=>(globalThis as any).conditionalFixture)).toEqual({local:0,cloud:0});
 }finally{await context.close();await rm(temp,{recursive:true,force:true})}
});

test('conditional tab settings consume the same verified rendered heading before writing',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-conditional-setting-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://example.org/manual';
  await context.route(url,route=>route.fulfill({contentType:'text/html',body:'<main><h2 id="predicate">Install</h2></main>'}));
  const page=await context.newPage();await page.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({url}))[0].id!,url);
  const muted=()=>worker.evaluate(async tabId=>(await chrome.tabs.get(tabId)).mutedInfo?.muted??false,tabId);
  await panel.evaluate(()=>{
   const state={reads:0,displaced:false,mutate:false,local:0,cloud:0,writes:0,zoomWrites:[] as number[]};
   Object.assign(globalThis,{conditionalSettingFixture:state});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>{state.local++;throw Error('Conditional settings must not use a model')}}});
   globalThis.fetch=async()=>{state.cloud++;throw Error('Conditional settings must not use cloud')};
   const execute=chrome.scripting.executeScript.bind(chrome.scripting);
   chrome.scripting.executeScript=(async (details:chrome.scripting.ScriptInjection)=>{
    if(details.args?.[1]==='Install'&&details.args[4]===0&&details.args[5]===true&&++state.reads===3&&state.mutate){
     state.displaced=true;
     await execute({target:details.target,func:()=>{
      const node=document.querySelector('#predicate');
      if(node)node.replaceWith(node.cloneNode(true));
     }});
    }
    return execute(details);
   }) as typeof chrome.scripting.executeScript;
   const setZoom=chrome.tabs.setZoom.bind(chrome.tabs);
   chrome.tabs.setZoom=(async (tabId:number,factor:number)=>{
    state.zoomWrites.push(factor);
    return setZoom(tabId,factor);
   }) as typeof chrome.tabs.setZoom;
   const update=chrome.tabs.update.bind(chrome.tabs);
   chrome.tabs.update=(async (tabId:number,properties:chrome.tabs.UpdateProperties)=>{
    if(properties.muted!==undefined)state.writes++;
    return update(tabId,properties);
   }) as typeof chrome.tabs.update;
  });
  const tabs=context.pages().length;
  const run=async(heading:string,operation:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('If this page has a rendered heading titled “'+heading+'”, '+operation+' this tab.');
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const message=panel.locator('.result-message'),outcome=panel.locator('.task-outcome summary');
  await run('Missing','mute');
  await expect(message).toContainText('I skipped the tab setting.');
  expect(await muted()).toBe(false);
  await run('Install','mute');
  await expect(outcome).toContainText('completed (2/2 verified)');
  expect(await muted()).toBe(true);
  await panel.evaluate(()=>{
   const state=(globalThis as any).conditionalSettingFixture;state.reads=0;state.mutate=true;
  });
  await run('Install','unmute');
  await expect(message).toContainText('conditional heading changed');
  await expect(outcome).toContainText('partially completed (1/2 verified)');
  expect(await muted()).toBe(true);
  await expect(page).toHaveURL(url);
  expect(context.pages()).toHaveLength(tabs);
  expect(await panel.evaluate(()=>(globalThis as any).conditionalSettingFixture)).toMatchObject(
   {displaced:true,reads:3,writes:1,local:0,cloud:0});

  await panel.evaluate(()=>{
   const state=(globalThis as any).conditionalSettingFixture;state.reads=0;state.mutate=false;
  });
  await panel.getByRole('textbox',{name:'Command'}).fill(
   'If this page has a rendered heading titled “Install”, zoom in twice and unmute this tab.');
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(outcome).toContainText('completed (4/4 verified)');
  expect(await muted()).toBe(false);
  expect(await worker.evaluate(tabId=>chrome.tabs.getZoom(tabId),tabId)).toBeCloseTo(1.25);
  expect(await panel.evaluate(()=>(globalThis as any).conditionalSettingFixture)).toMatchObject(
   {writes:2,zoomWrites:[1.1,1.25],local:0,cloud:0});
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
