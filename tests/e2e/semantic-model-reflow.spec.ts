import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('on-device semantic segmentation binds two ordered reads without remote inference',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-semantic-model-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:
   '<main><h1>Example manual</h1><h2>Install</h2><p>Install the package.</p><h2>Validate</h2><p>Run the validation checks.</p></main>'}));
  const page=await context.newPage();await page.goto('https://example.com/manual');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const first='Summarize the page in two points',second='summarize the second section in one point';
  const goal=first+' and once you’re done with that, '+second+'.';
  await panel.evaluate(({first,second})=>{
   const state={planner:[] as unknown[],summary:[] as {count:number;excerpts:string[]}[],cloud:0,attemptEffect:false};
   Object.assign(globalThis,{semanticModelFixture:state});
   globalThis.fetch=async()=>{state.cloud++;throw new Error('No cloud inference expected')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const value=JSON.parse(raw);
     if(value.mode==='objectives'){
      state.planner.push(value);
      return JSON.stringify({decision:{version:1,objectives:[
       {id:'o1',capability:'summarize_page',dependsOn:[],source:first,args:{instruction:first}},
       state.attemptEffect?{id:'o2',capability:'navigate',dependsOn:['o1'],source:second,args:{destination:'section',placement:'new'}}:
        {id:'o2',capability:'summarize_page',dependsOn:['o1'],source:second,args:{instruction:second}},
      ]}});
     }
     if(value.instruction!=='Summarize the visible document')throw Error('Unknown model call');
     state.summary.push(value);
     return JSON.stringify({points:value.count===1?['Run the validation checks.']:['Install the package.','Run the validation checks.']});
    }})}});
  },{first,second});
  await panel.getByRole('textbox',{name:'Command'}).fill(goal);
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  const {planner,summary,cloud}=await panel.evaluate(()=>(globalThis as any).semanticModelFixture);
  expect(planner).toHaveLength(1);
  expect(JSON.stringify(planner)).not.toMatch(/Install the package|Run the validation checks|example\.com/);
  expect(summary).toHaveLength(2);
  expect(summary[1].excerpts).toEqual(['Run the validation checks.']);
  expect(cloud).toBe(0);
  expect(page.url()).toBe('https://example.com/manual');

  const tabs=context.pages().length;
  await panel.evaluate(()=>(globalThis as any).semanticModelFixture.attemptEffect=true);
  await panel.getByRole('textbox',{name:'Command'}).fill(first+' and as a final step, '+second+'.');
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('No unsupported action was run.');
  const blocked=await panel.evaluate(()=>(globalThis as any).semanticModelFixture);
  expect(blocked.planner).toHaveLength(2);
  expect(blocked.summary).toHaveLength(2);
  expect(blocked.cloud).toBe(0);
  expect(context.pages()).toHaveLength(tabs);
  expect(page.url()).toBe('https://example.com/manual');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
