import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('BA-41: retrying one approved destination does not replay an independent verified navigation',async()=>{
 const path=await mkdtemp(resolve(tmpdir(),'assistant-correction-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(path,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  const source=await context.newPage();
  const requests:string[]=[];
  await context.route('https://example.com/**',route=>{requests.push(route.request().url());return route.fulfill({contentType:'text/html',body:'<main><h1>Controlled fixture</h1></main>'})});
  await source.goto('https://example.com/start');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const g=globalThis as any,read=chrome.tabs.get.bind(chrome.tabs);
   chrome.tabs.get=async id=>{
    const tab=await read(id);
    if(g.pauseOnlySecond&&tab.url==='https://example.com/first'){
     g.pauseOnlySecond=false;
     return {...tab,status:'loading'};
    }
    return tab;
   };
   Object.defineProperty(g,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const {candidates}=JSON.parse(raw);
     return JSON.stringify({decision:{kind:'navigate',candidate:candidates[0].id}});
    }})
   }});
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Open https://example.com/first in this tab and then open https://example.com/second in this tab');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const approve=panel.getByRole('button',{name:'Open and continue'});
  await approve.evaluate((button:HTMLButtonElement)=>button.click());
  await expect(source).toHaveURL('https://example.com/first');
  await approve.evaluate((button:HTMLButtonElement)=>{
   (globalThis as any).pauseOnlySecond=true;button.click();
  });
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (1/2 verified)');
  await expect(source).toHaveURL('https://example.com/first');
  expect(requests).toEqual(['https://example.com/start','https://example.com/first']);
  await expect(panel.getByRole('button',{name:'Retry objective o2'})).toBeVisible();
  await panel.getByRole('textbox',{name:'Command'}).fill('Try the failed step again.');
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(source).toHaveURL('https://example.com/second');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (2/2 verified)');
  expect(requests).toEqual(['https://example.com/start','https://example.com/first','https://example.com/second']);
  await expect(panel.getByRole('button',{name:'Retry objective o2'})).toHaveCount(0);
  await expect.poll(()=>panel.evaluate(async()=>{
   const open=indexedDB.open('browser-assistant-context-v1');
   const db=await new Promise<IDBDatabase>((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)});
   try{
    const names=['turnTaskLinks','objectives','actionReceipts'] as const;
    const tx=db.transaction(names);
    const [links,objectives,receipts]=await Promise.all(names.map(key=>{
     const read=tx.objectStore(key).getAll();
     return new Promise<any[]>((resolve,reject)=>{read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error)});
    }));
    return {links:links.map(row=>row.relation).sort(),
     objectives:objectives.map(row=>[row.id.split(':').at(-1),row.revision,row.status]),
     receipts:receipts.map(row=>[row.objectiveId.split(':').at(-1),row.objectiveRevision,
      links.find(link=>link.turnId===row.executedInTurnId)?.relation])};
   }finally{db.close()}
  })).toEqual({links:['corrected','originated'],objectives:[['o1',1,'verified'],['o2',2,'verified']],
   receipts:[['o1',1,'originated'],['o2',2,'corrected']]});
 }finally{await context.close();await rm(path,{recursive:true,force:true})}
});
