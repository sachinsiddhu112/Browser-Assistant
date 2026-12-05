import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

for(const scenario of ['settings acknowledgment lost','settings effect unverified','already tab scoped'] as const){
 test('trusted zoom: '+scenario,async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'assistant-router-zoom-'));
  const extension=resolve('apps/extension/.output/chrome-mv3-test');
  const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
   args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  try{
   const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
   const id=new URL(worker.url()).host;
   await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',body:'<h1>Zoom fixture</h1>'}));
   const page=await context.newPage();
   await page.goto('https://example.com/zoom');
   const sibling=await context.newPage();
   await sibling.goto('https://example.com/sibling');
   const panel=await context.newPage();
   await panel.goto('chrome-extension://'+id+'/sidepanel.html');
   await expect(panel.getByRole('heading',{name:'Browser Assistant'})).toBeVisible();
   await page.bringToFront();
   await worker.evaluate(async scenario=>{
    const source=(await chrome.tabs.query({active:true})).find(tab=>tab.url==='https://example.com/zoom')!;
    const state=globalThis as typeof globalThis & {attempted:string[]};
    state.attempted=[];
    const configure=chrome.tabs.setZoomSettings.bind(chrome.tabs),zoom=chrome.tabs.setZoom.bind(chrome.tabs);
    await configure(source.id!,{mode:'automatic',scope:scenario==='already tab scoped'?'per-tab':'per-origin'});
    chrome.tabs.setZoomSettings=(async(tabId:number,settings:chrome.tabs.ZoomSettings)=>{
     state.attempted.push('settings');
     if(scenario==='settings acknowledgment lost')await configure(tabId,settings);
     throw new Error('Fixture hid the settings acknowledgment');
    }) as typeof chrome.tabs.setZoomSettings;
    chrome.tabs.setZoom=(async(tabId:number,factor:number)=>{
     state.attempted.push('zoom');
     await zoom(tabId,factor);
    }) as typeof chrome.tabs.setZoom;
   },scenario);
   const send=(type:string,extra:object={})=>panel.evaluate(async({type,extra})=>chrome.runtime.sendMessage({type,...extra}),{type,extra});
   const result=await send('START',{command:'Zoom in'});
   expect(result.ok).toBe(true);
   const unverified=scenario==='settings effect unverified';
   await expect.poll(async()=>(await send('GET_STATE')).session?.phase).toBe(unverified?'error':'success');
   const outcome=await worker.evaluate(async taskId=>{
    const tabs=await chrome.tabs.query({});
    const source=tabs.find(tab=>tab.url==='https://example.com/zoom')!,sibling=tabs.find(tab=>tab.url==='https://example.com/sibling')!;
    const storage=await chrome.storage.session.get('assistant.dispatch.attempts.router.'+source.windowId);
    const receipt=Object.values(storage)[0];
    return {targetZoom:await chrome.tabs.getZoom(source.id!),siblingZoom:await chrome.tabs.getZoom(sibling.id!),
     attempted:(globalThis as typeof globalThis & {attempted:string[]}).attempted,
     attempts:receipt.taskId===taskId?receipt.attempts.map(({operation,phase}:{operation:string;phase:string})=>[operation,phase]):null};
   },result.session.id);
   expect(outcome.siblingZoom).toBe(1);
   expect(outcome.targetZoom).toBeCloseTo(unverified?1:1.1,3);
   expect(outcome.attempted).toEqual(unverified?['settings']:scenario==='already tab scoped'?['zoom']:['settings','zoom']);
   expect(outcome.attempts).toEqual(unverified?[['router_zoom_settings','uncertain']]:
    scenario==='already tab scoped'?[['router_zoom','verified']]:[['router_zoom_settings','verified'],['router_zoom','verified']]);
  }finally{await context.close();await rm(dir,{recursive:true,force:true})}
 });
}

for(const scenario of ['lost reply after setup','unverified setup'] as const)test('Run task journals zoom setup separately: '+scenario,async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-unified-zoom-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',body:'<main><h1>Zoom fixture</h1></main>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(async scenario=>{
   const tab=(await chrome.tabs.query({url:'https://example.com/'}))[0],id=tab.id!;
   const settings=chrome.tabs.setZoomSettings.bind(chrome.tabs),factor=chrome.tabs.setZoom.bind(chrome.tabs);
   await settings(id,{mode:'automatic',scope:'per-origin'});
   const timeline:string[]=[];
   Object.assign(globalThis,{zoomTimeline:timeline});
   const verify=async(operation:string)=>{
    const key='assistant.dispatch.attempts.'+tab.windowId;
    const row=(await chrome.storage.session.get(key))[key].attempts.at(-1);
    timeline.push(operation+':'+row.operation+':'+row.phase);
   };
   chrome.tabs.setZoomSettings=async(tabId,options)=>{
    await verify('settings');
    if(scenario==='lost reply after setup')await settings(tabId,options);
    throw Error('Lost zoom setup response');
   };
   chrome.tabs.setZoom=async(tabId,value)=>{
    await verify('factor');
    await factor(tabId,value);
   };
  },scenario);
  await panel.getByRole('textbox',{name:'Command'}).fill('Zoom in once on this tab.');
  await source.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const summary=panel.locator('.task-outcome summary');
  await expect(summary).toContainText(scenario==='unverified setup'?'uncertain (0/1 verified)':'completed (1/1 verified)');
  const evidence=await panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return {timeline:(globalThis as any).zoomTimeline,rows:(await chrome.storage.session.get(key))[key].attempts};
  });
  expect(evidence.timeline).toEqual(scenario==='unverified setup'?['settings:tab_zoom_settings:dispatching']:
   ['settings:tab_zoom_settings:dispatching','factor:tab:dispatching']);
  expect(evidence.rows[0]).toMatchObject({operation:'tab_zoom_settings',phase:scenario==='unverified setup'?'uncertain':'verified'});
  expect(evidence.rows[0].objectiveVerified).toBeUndefined();
  if(scenario!=='unverified setup')expect(evidence.rows[1]).toMatchObject({operation:'tab',phase:'verified',objectiveVerified:true});
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
