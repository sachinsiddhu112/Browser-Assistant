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
