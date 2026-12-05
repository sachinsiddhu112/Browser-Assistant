import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('semantic reflow binds an exact live heading to a dependent quote without changing the browser',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-semantic-heading-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://example.com/manual';
  await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',
   body:'<main><h1>Manual</h1><h2 id="install">Install</h2><p>Prepare the workspace.</p><p>Install the package.</p>'+
   '<p>Do not quote this third paragraph.</p><h2>Verify</h2><p>Run the checks.</p></main>'}));
  const page=await context.newPage();await page.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const first='Find the heading titled “Install” on this page';
  const second='quote the next two paragraphs under that heading';
  const phrase=first+' and after you finish that, '+second+'.';
  await panel.evaluate(({first,second})=>{
   const state={calls:[] as unknown[],remote:0,displace:false,blockedModel:false,replacements:0};
   Object.assign(globalThis,{headingFlowFixture:state});
   globalThis.fetch=async()=>{state.remote++;throw Error('Unexpected cloud inference')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const proposal=JSON.parse(raw);
     state.calls.push(proposal);
     if(proposal.mode!=='objectives')throw Error('Unexpected model inference');
     return JSON.stringify({decision:{version:1,objectives:[
      {id:'o1',capability:'summarize_page',dependsOn:[],source:first,args:{instruction:first}},
      state.blockedModel?
       {id:'o2',capability:'navigate',dependsOn:['o1'],source:second,args:{destination:'heading',placement:'new'}}:
       {id:'o2',capability:'summarize_page',dependsOn:['o1'],source:second,args:{instruction:second}},
     ]}});
    }})}});
   const execute=chrome.scripting.executeScript.bind(chrome.scripting);
   chrome.scripting.executeScript=(async (details:chrome.scripting.ScriptInjection)=>{
    // Between the producer's heading proof and the dependent read, replace
    // the heading node while preserving its exact rendered string and URL.
    if(state.displace&&details.args?.[1]==='Install'&&details.args[4]===2&&details.args[5]===true){
     state.displace=false;state.replacements++;
     await execute({target:details.target,func:()=>{
      const heading=document.querySelector('#install');
      if(heading){heading.nextElementSibling!.textContent='New unrelated paragraph.';heading.replaceWith(heading.cloneNode(true))}
     }});
    }
    return execute(details);
   }) as typeof chrome.scripting.executeScript;
  },{first,second});
  const run=async(value:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(value);
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const initialTabs=context.pages().length;
  const outcome=panel.locator('.task-outcome summary');
  const message=panel.locator('.result-message');
  const state=()=>panel.evaluate(()=>(globalThis as any).headingFlowFixture);
  await run(first+'; then '+second);
  await expect(outcome).toContainText('completed (2/2 verified)');
  await expect(message).toContainText('Install the package.');
  expect((await state()).calls).toHaveLength(0);
  await run(phrase);
  await expect(outcome).toContainText('completed (2/2 verified)');
  await expect(message).toContainText('Found the exact rendered heading');
  await expect(message).toContainText('Prepare the workspace.');
  await expect(message).toContainText('Install the package.');
  await expect(message).not.toContainText('Do not quote this third');
  expect((await state()).calls).toEqual([{
   mode:'objectives',version:1,goal:phrase,snapshot:{surface:'public',capabilities:['summarize_page','unsupported'],selectors:[]},
  }]);
  await panel.evaluate(()=>(globalThis as any).headingFlowFixture.displace=true);
  await run(phrase);
  await expect(outcome).toContainText('partially completed (1/2 verified)');
  await expect(message).toContainText('under the same heading');
  await expect(message).not.toContainText('New unrelated paragraph.');
  expect((await state()).replacements).toBe(1);
  await panel.evaluate(()=>(globalThis as any).headingFlowFixture.blockedModel=true);
  await run(phrase);
  await expect(message).toContainText('No step ran.');
  expect(page.url()).toBe(url);
  expect(context.pages()).toHaveLength(initialTabs);
  expect((await state()).remote).toBe(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
