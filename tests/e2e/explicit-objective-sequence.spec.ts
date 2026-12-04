import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('Run task verifies spoken objective order without a model and rejects a conditional sequence before changes',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-typed-sequence-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const target='https://example.com/sequence';
  await context.route(target,route=>route.fulfill({contentType:'text/html',body:'<main><h1>Sequence fixture</h1></main>'}));
  const page=await context.newPage();await page.goto(target);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const tabId=await worker.evaluate(async target=>(await chrome.tabs.query({url:target}))[0].id!,target);
  await worker.evaluate(async tabId=>{
   await chrome.tabs.setZoomSettings(tabId,{mode:'automatic',scope:'per-tab'});
   await chrome.tabs.setZoom(tabId,1);
  },tabId);
  await panel.evaluate(()=>{
   const calls={local:0,cloud:0};
   Object.assign(globalThis,{explicitSequenceCalls:calls});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>{calls.local++;throw Error('An exact sequence does not need a model')}}});
   globalThis.fetch=async()=>{calls.cloud++;throw Error('An exact sequence does not need cloud')};
  });
  const readTab=()=>worker.evaluate(async tabId=>({
   muted:(await chrome.tabs.get(tabId)).mutedInfo?.muted,zoom:await chrome.tabs.getZoom(tabId),
  }),tabId);
  const run=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const count=context.pages().length;
  await run('First, mute this tab; Next, zoom in once');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  const applied=await readTab();
  expect(applied).toEqual({muted:true,zoom:1.1});
  await run('1. Unmute this tab; 2. If the content changes, zoom out once');
  await expect(panel.locator('.result-message')).toContainText('No step ran.');
  expect(await readTab()).toEqual(applied);
  expect(context.pages()).toHaveLength(count);
  await expect(page).toHaveURL(target);
  expect(await panel.evaluate(()=>(globalThis as any).explicitSequenceCalls)).toEqual({local:0,cloud:0});
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
