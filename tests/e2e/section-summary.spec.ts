import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('a counted on-device summary uses only the requested visible section and verifies the count',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-section-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:
   '<main><h1>Docs</h1><p>UNRELATED-BEFORE</p><h2>Message lifecycle</h2><p>Start by opening a connection.</p><p>End by closing the connection.</p>'+
   '<form><p>NOT-FOR-INFERENCE</p><input type="password" value="NEVER-SEND"></form><h2>Appendix</h2><p>UNRELATED-AFTER</p></main>'}));
  const page=await context.newPage();await page.goto('https://example.com/docs');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const state={calls:[] as unknown[],cloud:0,bad:false};Object.assign(globalThis,{summaryFixture:state});
   globalThis.fetch=async()=>{state.cloud++;throw new Error('No page evidence may use cloud')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const value=JSON.parse(raw);state.calls.push(value);
     return JSON.stringify({points:state.bad?['Only one point']:['Open a connection','Close the connection']});
    }})}});
  });
  const command=panel.getByRole('textbox',{name:'Command'}),result=panel.locator('.result-message');
  const run=async()=>{
   await command.fill('Find the section about Message lifecycle, and summarize it in two points.');
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run();
  await expect(result).toContainText('Summary of the visible section');
  await expect(result).toContainText('2. Close the connection');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  await panel.evaluate(()=>(globalThis as any).summaryFixture.bad=true);
  await run();
  await expect(result).toContainText('couldn’t summarize the verified page');
  await expect(panel.locator('.task-outcome summary')).not.toContainText('completed (1/1 verified)');
  const {calls,cloud}=await panel.evaluate(()=>(globalThis as any).summaryFixture);
  expect(cloud).toBe(0);
  expect(calls).toEqual(Array.from({length:2},()=>({instruction:'Summarize the visible document',count:2,
   excerpts:['Start by opening a connection.','End by closing the connection.']})));
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
