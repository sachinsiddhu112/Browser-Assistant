import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('a permitted background tab restores its previously visible character on reload',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-page-companion-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://example.org';
  await context.route(origin+'/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Companion fixture</title>'}));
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
  await expect.poll(async()=>{
   const {nodes}=await cdp.send('DOM.getFlattenedDocument',{depth:-1,pierce:true});
   const character=nodes.find(node=>node.nodeName==='SECTION'&&node.attributes?.includes('Browser Assistant character'));
   return character?.attributes;
  }).toEqual(expect.arrayContaining(['aria-label','Browser Assistant character',expect.stringContaining('translate(25px, 40px)')]));
  expect(await isActive()).toBe(false);
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
