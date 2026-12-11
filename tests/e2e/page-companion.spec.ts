import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('a permitted tab restores only the floating launcher even with saved character preferences',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-page-companion-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://example.org';
  await context.route(origin+'/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Companion fixture</title><input id=website value=unchanged><script>window.pageKeys=[]; document.addEventListener("keydown",event=>window.pageKeys.push(event.key),true)</script>'}));
  const page=await context.newPage();
  await page.goto(origin+'/companion');
  const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({url}))[0]?.id!,page.url());
  await worker.evaluate(({id,origin})=>chrome.storage.session.set({
   ['assistant.companion.'+id]:{origin,visible:true,x:25,y:40},
  }),{id:tabId,origin});
  const other=await context.newPage();
  await other.bringToFront();
  const isActive=()=>worker.evaluate(async id=>(await chrome.tabs.get(id)).active,tabId);
  expect(await isActive()).toBe(false);
  await page.reload();
  const cdp=await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  const scan=()=>cdp.send('DOM.getFlattenedDocument',{depth:-1,pierce:true});
  await expect.poll(async()=>{
   const {nodes}=await scan();
   return nodes.find(node=>node.nodeName==='BUTTON'&&node.attributes?.includes('Open Browser Assistant side panel'));
  }).toBeDefined();
  expect(await isActive()).toBe(false);
  await page.bringToFront();
  const {nodes}=await scan();
  expect(nodes.some(node=>node.attributes?.includes('Browser Assistant character'))).toBe(false);
  expect(page.frames()).toHaveLength(1);
  const close=nodes.find(node=>node.nodeName==='BUTTON'&&node.attributes?.includes('Close floating launcher'));
  expect(close).toBeDefined();
  await cdp.send('DOM.focus',{nodeId:close!.nodeId});
  await page.keyboard.press('Enter');
  await expect(page.locator('#browser-assistant-overlay')).toBeHidden();
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
