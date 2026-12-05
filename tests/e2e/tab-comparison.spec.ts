import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('one Run task compares verified headings across two public tabs without switching or navigating',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-tab-comparison-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/guide',route=>route.fulfill({contentType:'text/html',
   body:'<!DOCTYPE html><title>Browser Manual</title><main><h1>Quick start</h1><h2>Browser guide</h2><h2 hidden>Do not include this</h2></main>'}));
  await context.route('https://example.org/guide',route=>route.fulfill({contentType:'text/html',
   body:'<!DOCTYPE html><title>Server Manual</title><main><h1>Quick Start</h1><h2>Server guide</h2><p>Do not include this body</p></main>'}));
  const current=await context.newPage(),other=await context.newPage();
  await current.goto('https://example.com/guide');await other.goto('https://example.org/guide');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Cross-tab comparison must stay local')};
  });
  const index=await worker.evaluate(async()=>(await chrome.tabs.query({currentWindow:true})).find(tab=>tab.url==='https://example.org/guide')!.index+1);
  const tabsBefore=context.pages().length;
  await panel.getByRole('textbox',{name:'Command'}).fill('Compare the headings on this page with tab '+index);
  await current.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const result=panel.locator('.result-message');
  await expect(result).toContainText('Shared headings: Quick start');
  await expect(result).toContainText('Only on the current page: Browser guide');
  await expect(result).toContainText('Only in tab '+index+': Server guide');
  await expect(result).not.toContainText('Do not include this');
  await expect.poll(()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].url)).toBe('https://example.com/guide');
  await expect(current).toHaveURL('https://example.com/guide');await expect(other).toHaveURL('https://example.org/guide');
  expect(context.pages()).toHaveLength(tabsBefore);
  await context.route('https://example.net/unrelated',route=>route.fulfill({contentType:'text/html',
   body:'<!DOCTYPE html><main><h1>Unrelated active tab</h1></main>'}));
  const unrelated=await context.newPage();await unrelated.goto('https://example.net/unrelated');
  const leftIndex=await worker.evaluate(async()=>(await chrome.tabs.query({currentWindow:true})).find(tab=>tab.url==='https://example.com/guide')!.index+1);
  await panel.getByRole('textbox',{name:'Command'}).fill('Compare headings in tabs '+leftIndex+' and '+index);
  await unrelated.bringToFront();
  // The third tab deliberately has no host grant. Chrome still exposes its
  // tab ID, but not its URL, to the extension's background worker.
  const activeTab=()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id);
  const unrelatedId=await activeTab();expect(typeof unrelatedId).toBe('number');
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(result).toContainText('Only in tab '+leftIndex+': Browser guide');
  await expect(result).toContainText('Only in tab '+index+': Server guide');
  await expect(result).not.toContainText('Unrelated active tab');
  await expect.poll(activeTab).toBe(unrelatedId);
  await expect(unrelated).toHaveURL('https://example.net/unrelated');
  await expect(current).toHaveURL('https://example.com/guide');await expect(other).toHaveURL('https://example.org/guide');
  expect(context.pages()).toHaveLength(tabsBefore+1);
  const named='Compare headings in tabs “Browser Manual” and “Server Manual”.';
  const runNamed=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(named);
   await unrelated.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await runNamed();
  await expect(result).toContainText('Only in the first named tab: Browser guide');
  await expect(result).toContainText('Only in the second named tab: Server guide');
  await expect.poll(activeTab).toBe(unrelatedId);
  await context.route('https://example.org/duplicate',route=>route.fulfill({contentType:'text/html',
   body:'<!DOCTYPE html><title>Server Manual</title><main><h1>Unrelated same-title page</h1></main>'}));
  const duplicate=await context.newPage();await duplicate.goto('https://example.org/duplicate');
  await runNamed();
  await expect(result).toContainText('Use tab numbers if titles are missing or repeated');
  await expect(result).not.toContainText('Unrelated same-title page');
  await expect.poll(activeTab).toBe(unrelatedId);
  expect(context.pages()).toHaveLength(tabsBefore+2);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
