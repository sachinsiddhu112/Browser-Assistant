import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

for(const [id,goal,expected,verified] of [
 ['BA-11','Open three new tabs.','Opened 3 new tabs',3],
 ['BA-12','Switch to the next tab.','Switched to the next tab',1],
 ['BA-14','Unmute this tab.','Tab unmuted',1],
 ['BA-15','Zoom out twice.','Page zoom is 100%',2],
 ['BA-18','Go back to the previous page.','Use Chrome’s Back button.',0],
] as const)test(id+': '+goal,async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-tab-benchmark-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',body:'<h1>Tab fixture</h1>'}));
  const source=await context.newPage();
  await source.goto('https://example.com/previous');
  await source.goto('https://example.com/current');
  const next=await context.newPage();
  await next.goto('https://example.com/next');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const sourceId=await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://example.com/current'}))[0].id!);
  const nextId=await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://example.com/next'}))[0].id!);
  await worker.evaluate(async({sourceId,nextId})=>{
   const nextIndex=(await chrome.tabs.get(sourceId)).index+1;
   await chrome.tabs.move(nextId,{index:nextIndex});
   await chrome.tabs.setZoomSettings(sourceId,{mode:'automatic',scope:'per-tab'});
   await chrome.tabs.setZoom(sourceId,1.25);
   await chrome.tabs.update(sourceId,{muted:true});
  },{sourceId,nextId});
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('These exact tab commands should not call the cloud planner')};
  });
  const count=context.pages().length;
  await panel.getByRole('textbox',{name:'Command'}).fill(goal);
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText(expected);
  if(verified)await expect(panel.locator('.task-outcome summary')).toContainText('completed ('+verified+'/'+verified+' verified)');
  else{
   await expect(panel.locator('.task-outcome summary')).not.toContainText('completed (1/1 verified)');
   await expect(panel.locator('.result-message')).not.toContainText('Which previously visited page');
   await expect(source).toHaveURL('https://example.com/current');
  }
  expect(context.pages()).toHaveLength(count+(id==='BA-11'?3:0));
  const state=await worker.evaluate(async sourceId=>{
   const tab=await chrome.tabs.get(sourceId);
   return {url:tab.url,muted:tab.mutedInfo?.muted,zoom:await chrome.tabs.getZoom(sourceId),
    active:(await chrome.tabs.query({windowId:tab.windowId,active:true}))[0]?.id};
  },sourceId);
  expect(state).toMatchObject({url:'https://example.com/current',muted:id!=='BA-14',zoom:id==='BA-15'?1:1.25});
  if(id==='BA-12')expect(state.active).toBe(nextId);
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});

test('BA-13: requires approval before closing only the bound tab',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-close-tab-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<h1>Tab fixture</h1>'}));
  const source=await context.newPage();await source.goto('https://example.com/source');
  const survivor=await context.newPage();await survivor.goto('https://example.com/survivor');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const count=context.pages().length,review=panel.getByRole('region',{name:'Tab closure review'});
  const submit=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Close this tab.');
   await source.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await submit();
  await expect(review).toContainText('Unsaved changes');
  expect(context.pages()).toHaveLength(count);
  await review.getByRole('button',{name:'Cancel'}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(panel.locator('.result-message')).toContainText('Nothing was closed');
  await submit();
  await expect(review).toBeVisible();
  const closed=source.waitForEvent('close');
  await review.getByRole('button',{name:'Close this tab'}).evaluate((b:HTMLButtonElement)=>b.click());
  await closed;
  await expect(panel.locator('.result-message')).toContainText('Closed the reviewed tab');
  await expect(survivor).toHaveURL('https://example.com/survivor');
  expect(context.pages()).toHaveLength(count-1);
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
