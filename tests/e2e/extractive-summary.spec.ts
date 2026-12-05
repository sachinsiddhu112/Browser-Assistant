import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('Run task summarizes only verified quoted paragraphs and refuses substituted evidence',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-extractive-summary-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const source='https://example.com/manual';
  let navigations=0;
  await context.route('https://example.com/**',route=>{
   navigations++;
   return route.fulfill({contentType:'text/html; charset=utf-8',
    body:'<main><h1>Manual</h1><h2>Install</h2><p id="first">Prepare the workspace. Check the dependency versions.</p>'+
     '<p>Install the package. Preserve the lockfile.</p><p>Never include this out-of-scope paragraph.</p></main>'});
  });
  const page=await context.newPage();await page.goto(source);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const first='Find the “Install” heading and quote the next two paragraphs';
  const second='summarize those paragraphs in two bullet points';
  const goal=first+' and after you finish that, '+second;
  await panel.evaluate(({first,second})=>{
   const state={plans:[] as unknown[],excerpts:[] as unknown[],remote:0,failure:'',releases:[] as (()=>void)[]};
   Object.assign(globalThis,{extractiveSummaryFixture:state});
   globalThis.fetch=async()=>{state.remote++;throw Error('Unexpected cloud inference')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const input=JSON.parse(raw);
     if(input.mode==='objectives'){
      state.plans.push(input);
      return JSON.stringify({decision:{version:1,objectives:[
       {id:'o1',capability:'summarize_page',dependsOn:[],source:first,args:{instruction:first}},
       {id:'o2',capability:'summarize_page',dependsOn:['o1'],source:second,args:{instruction:second}},
      ]}});
     }
     if(input.mode!=='extractive_summary')throw Error('Unexpected inference');
     state.excerpts.push(input);
     if(state.failure==='drift')await new Promise<void>(resolve=>state.releases.push(resolve));
     return state.failure==='hallucinate'?'{"points":[0,"Invented conclusion."]}':'{"points":[2,0]}';
    }})}});
  },{first,second});
  const tabs=context.pages().length;
  const run=async(value:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(value);
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const report=panel.locator('.task-outcome summary'),reply=panel.locator('.result-message');
  const snapshot=()=>panel.evaluate(()=>(globalThis as any).extractiveSummaryFixture);
  await run(first+'; then '+second);
  await expect(report).toContainText('completed (2/2 verified)');
  expect((await snapshot()).plans).toHaveLength(0);
  await run(goal);
  await expect(report).toContainText('completed (2/2 verified)');
  await expect(reply).toContainText('Extractive summary');
  await expect(reply).toContainText('- Prepare the workspace.');
  await expect(reply).toContainText('- Install the package.');
  await expect(reply).not.toContainText('out-of-scope paragraph');
  const calls=await snapshot();
  expect(calls.plans).toHaveLength(1);
  expect(calls.plans[0]).toEqual({mode:'objectives',version:1,goal,snapshot:{surface:'public',capabilities:['summarize_page','unsupported'],selectors:[]}});
  expect(calls.excerpts).toEqual(Array(2).fill({mode:'extractive_summary',count:2,
   sentences:['Prepare the workspace.','Check the dependency versions.','Install the package.','Preserve the lockfile.']}));
  await panel.evaluate(()=>(globalThis as any).extractiveSummaryFixture.failure='hallucinate');
  await run(goal);
  await expect(report).toContainText('partially completed (1/2 verified)');
  await expect(reply).not.toContainText('Invented conclusion.');
  await panel.evaluate(()=>(globalThis as any).extractiveSummaryFixture.failure='drift');
  await run(goal);
  await expect.poll(()=>panel.evaluate(()=>(globalThis as any).extractiveSummaryFixture.releases.length)).toBe(1);
  await page.locator('#first').evaluate(p=>{p.textContent='Replacement evidence was not previously quoted.'});
  await panel.evaluate(()=>(globalThis as any).extractiveSummaryFixture.releases.shift()());
  await expect(report).toContainText('partially completed (1/2 verified)');
  await expect(reply).not.toContainText('Extractive summary');
  await expect(page).toHaveURL(source);
  expect(navigations).toBe(1);
  expect(context.pages()).toHaveLength(tabs);
  expect((await snapshot()).remote).toBe(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
