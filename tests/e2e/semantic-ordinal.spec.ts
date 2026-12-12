import {approveLink} from './review-destination';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('local semantic ordinal binds exactly one reviewed live rank and rejects model substitution and stale documents',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-semantic-ordinal-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const source='https://example.com/catalog';
  const opened:string[]=[];
  await context.route('https://example.com/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(/^\/guide-[1-4]$/.test(path))opened.push(path);
   return route.fulfill({contentType:'text/html; charset=utf-8',body:path==='/catalog'?
    '<main><h1>Manual index</h1><ul>'+['Alpha','Beta','Gamma','Delta'].map((name,index)=>
     '<li><a href="/guide-'+(index+1)+'">'+name+' guide</a></li>').join('')+'</ul></main>':
    '<main><h1>Guide destination</h1></main>'});
  });
  const page=await context.newPage();await page.goto(source);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const state={calls:[] as unknown[],remote:0,rank:4,delay:false,release:undefined as (()=>void)|undefined};
   Object.assign(globalThis,{ordinalModelFixture:state});
   globalThis.fetch=async()=>{state.remote++;throw Error('Unexpected cloud inference')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     state.calls.push(JSON.parse(raw));
     if(state.delay)await new Promise<void>(resolve=>{state.release=resolve});
     return JSON.stringify({
      version:1,relationship:'new_task',scope:'current_page',quantity:1,placement:'current',capability:'open_link',
      reference:{kind:'ordinal',position:state.rank},
      evidence:{action:'open',rank:'four',target:'link',scope:'from this tab'},
     });
    }})}});
  });
  const phrase='Could you open the link listed at position four from this tab?';
  const command=panel.getByRole('textbox',{name:'Command'});
  const run=async(value:string)=>{
   await command.fill(value);await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const readCalls=()=>panel.evaluate(()=>(globalThis as any).ordinalModelFixture.calls as unknown[]);
  // A fully understood deterministic command bypasses the model.
  await run('Open the second item in this tab');
  await approveLink(panel,'https://example.com/guide-2');
  await expect(page).toHaveURL('https://example.com/guide-2');
  await expect(panel.getByRole('status')).toContainText('Opened Beta guide');
  expect(await readCalls()).toEqual([]);
  await page.goto(source);
  // The verified model interpretation cannot skip review or substitute a title.
  await run(phrase);
  const review=panel.getByRole('region',{name:'Website access review'});
  await expect(review).toBeVisible();
  expect(opened).toEqual(['/guide-2']);
  await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page).toHaveURL('https://example.com/guide-4');
  await expect(panel.getByRole('status')).toContainText('Opened Delta guide');
  expect(await readCalls()).toEqual([{goal:phrase}]);
  expect(opened).toEqual(['/guide-2','/guide-4']);
  await page.goto(source);
  await panel.evaluate(()=>(globalThis as any).ordinalModelFixture.rank=3);
  await run(phrase);
  await expect(panel.getByText('Which item should I open?',{exact:false})).toBeVisible();
  expect(page.url()).toBe(source);
  expect(opened).toHaveLength(2);
  await panel.evaluate(()=>{
   const state=(globalThis as any).ordinalModelFixture;
   state.rank=4;state.delay=true;
  });
  await run(phrase);
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).ordinalModelFixture.release)).toBe('function');
  await page.reload();
  await panel.evaluate(()=>(globalThis as any).ordinalModelFixture.release());
  await expect(panel.getByText('The current page changed while interpreting the item request.',{exact:false})).toBeVisible();
  expect(page.url()).toBe(source);
  expect(opened).toHaveLength(2);
  await panel.evaluate(()=>(globalThis as any).ordinalModelFixture.delay=false);
  await run(phrase);
  await expect(review).toBeVisible();
  await review.getByRole('button',{name:'Cancel'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.getByText('The selected link was not approved.',{exact:false})).toBeVisible();
  expect(page.url()).toBe(source);
  expect(opened).toHaveLength(2);
  expect(await readCalls()).toEqual([{goal:phrase},{goal:phrase},{goal:phrase},{goal:phrase}]);
  expect(await panel.evaluate(()=>(globalThis as any).ordinalModelFixture.remote)).toBe(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
