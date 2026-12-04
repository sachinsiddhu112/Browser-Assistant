import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('one Run task can switch to a verified numbered tab and compose ordinary independent reads',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-numbered-tab-read-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',
   body:'<!DOCTYPE html><main><h1>Only the original tab</h1></main>'}));
  await context.route('https://example.org/**',route=>route.fulfill({contentType:'text/html',
   body:'<!DOCTYPE html><main><h1>Indexes in the selected document</h1><a href="/alpha">Alpha guide</a><a href="/beta">Beta guide</a></main>'}));
  const current=await context.newPage(),other=await context.newPage();
  await current.goto('https://example.com/guide');await other.goto('https://example.org/guide');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Tab selection and these reads must stay local')};
  });
  const index=await worker.evaluate(async()=>(await chrome.tabs.query({currentWindow:true})).find(tab=>tab.url==='https://example.org/guide')!.index+1);
  const active=()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].url);
  const run=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Switch to tab '+index+', then '+goal);
   await current.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const result=panel.locator('.result-message');
  await run('find indexes on this page');
  await expect(result).toContainText('Indexes in the selected document');
  await expect(result).not.toContainText('Only the original tab');
  await expect.poll(active).toBe('https://example.org/guide');
  await run('list the first two links');
  await expect(result).toContainText('Alpha guide');
  await expect(result).toContainText('Beta guide');
  await expect.poll(active).toBe('https://example.org/guide');
  await run('send a message');
  await expect(result).toContainText('No tab was switched');
  await expect.poll(active).toBe('https://example.com/guide');
  await expect(other).toHaveURL('https://example.org/guide');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
