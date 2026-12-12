import {approveLink} from './review-destination';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('Run task follows two stable nested appends but never scrolls a stalled, changed, or exhausted catalog again',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-staged-catalog-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://example.com',visits:string[]=[];
  await context.route(/^https?:\/\//,route=>route.abort());
  await context.route(origin+'/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/target'){
    visits.push(path);
    return route.fulfill({contentType:'text/html',body:'<main><h1>Fault tolerance guide</h1></main>'});
   }
   return route.fulfill({contentType:'text/html',body:
    '<!doctype html><main><div id="catalog" style="height:100px;overflow-y:auto;position:relative">'+
    '<a id="initial" href="/intro">Introduction</a><div style="height:800px"></div></div></main>'+
    '<footer style="height:1600px">Footer</footer><script>'+
    'const list=document.getElementById("catalog");let steps=0;sessionStorage.setItem("scrolls","0");'+
    'list.addEventListener("scroll",()=>{steps++;sessionStorage.setItem("scrolls",String(steps));'+
    (path==='/stalled'?'return;':path==='/reordered'?'if(steps===1)document.getElementById("initial").href="/substituted";':'')+
    'if(steps===1)list.insertAdjacentHTML("beforeend",\'<a style="position:absolute;top:120px" href="/overview">Overview</a>\');'+
    'if(steps===2)list.insertAdjacentHTML("beforeend",\'<a style="position:absolute;top:185px" href="'+
    (path==='/exhausted'?'/troubleshooting">Troubleshooting':'/target">Fault tolerance guide')+'</a>\');'+
    '});</script>'});
  });
  const site=await context.newPage();await site.goto(origin+'/eligible');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.assign(globalThis,{stagedProviderCalls:0});
   globalThis.fetch=async()=>{(globalThis as any).stagedProviderCalls++;throw Error('Unexpected planner')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=>{
    (globalThis as any).stagedProviderCalls++;return 'unavailable';
   }}});
  });
  const run=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Open the link titled Fault tolerance guide on this page');
   await site.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  async function receipts(){
   return panel.evaluate(async()=>{
    const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
    return ((await chrome.storage.session.get(key))[key]?.attempts??[]).filter(
     (row:{operation:string})=>row.operation==='scroll'||row.operation==='open_link').map(
     (row:{operation:string;phase:string;objectiveVerified?:boolean})=>[row.operation,row.phase,!!row.objectiveVerified]);
   });
  }
  await run();
  await approveLink(panel,origin+'/target');
  await expect(site).toHaveURL(origin+'/target');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  expect(await site.evaluate(()=>sessionStorage.getItem('scrolls'))).toBe('2');
  expect(await receipts()).toEqual([['scroll','verified',false],['scroll','verified',false],['open_link','verified',true]]);
  for(const [path,amount] of [['/stalled',1],['/reordered',1],['/exhausted',2]] as const){
   await site.goto(origin+path);await run();
   const message=panel.locator('.result-message');
   await expect(message).toContainText(path==='/reordered'?'earlier link identities changed':'No visible item had that exact title');
   await expect(site).toHaveURL(origin+path);
   expect(await site.evaluate(()=>[sessionStorage.getItem('scrolls'),window.scrollY])).toEqual([String(amount),0]);
   expect(await receipts()).toEqual(Array.from({length:amount},()=>['scroll','verified',false]));
  }
  expect(visits).toEqual(['/target']);
  expect(await panel.evaluate(()=>(globalThis as any).stagedProviderCalls)).toBe(0);
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
