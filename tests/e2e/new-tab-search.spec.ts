import {approveSearch} from './review-destination';
import {stubAgentPlan} from './agent-fixtures';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('plain search starts from Chrome New Tab without reading it or calling cloud',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-newtab-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://www.google.com/search?**',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Search results</h1></main>'}));
  const source=await context.newPage();
  await source.goto('chrome://newtab/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   globalThis.fetch=async()=>{throw Error('Search must not call the planner')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
  });
  await stubAgentPlan(panel,{
   'Inspect page':[{kind:'finish',status:'partial',message:'Select a regular website.'}],
   'search for agents-kart':[{kind:'search',placement:'current',text:'agents-kart'},
    {kind:'finish',status:'done',message:'Google search results opened'}],
  });
  const run=async(text:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(text);
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const startUrl=source.url();
  expect(startUrl).toMatch(/^chrome:\/\/(?:newtab|new-tab-page)\/$/);
  await run('Inspect page');
  await expect(panel.locator('.result-message')).toContainText('Select a regular website');
  await expect(source).toHaveURL(startUrl);
  await run('search for agents-kart');
  await approveSearch(panel,'https://www.google.com/search?q=agents-kart');
  await expect(source).toHaveURL('https://www.google.com/search?q=agents-kart');
  await expect(panel.getByRole('status')).toContainText('Google search results opened');
  await expect(panel.getByRole('alert')).toHaveCount(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
