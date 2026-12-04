import {expect,test,chromium} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

for(const mode of ['reload','replace','retry'] as const)test('session read continuation: '+mode,async()=>{
 const replaceDocument=mode==='replace';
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
  const run=async(command:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('Open https://example.com/notes in this tab and then find useEffect on this page');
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
  }
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
