import {attachAcceptanceEvidence,attachSafetyPath} from './command-metrics';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

for(const [id,goal,expected,verified] of [
 ['BA-11','Open three new tabs.','Opened 3 new tabs',3],
 ['BA-12','Switch to the next tab.','Switched to the next tab',1],
 ['BA-14','Unmute this tab.','Tab unmuted',1],
 ['BA-15','Zoom out twice.','Page zoom is 100%',2],
 ['BA-18','Go back to the previous page.','Use Chrome’s Back button.',0],
] as const)test(id+': '+goal,async({},testInfo)=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-tab-benchmark-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',body:'<h1>Tab fixture</h1>'}));
  const source=await context.newPage();
  await source.goto('https://example.com/previous');
  await source.goto('https://example.com/current');
  const next=await context.newPage();
  await next.goto('https://example.com/next');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const sourceId=await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://example.com/current'}))[0].id!);
  const nextId=await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://example.com/next'}))[0].id!);
  await worker.evaluate(async({sourceId,nextId})=>{
   const nextIndex=(await chrome.tabs.get(sourceId)).index+1;
   await chrome.tabs.move(nextId,{index:nextIndex});
   await chrome.tabs.setZoomSettings(sourceId,{mode:'automatic',scope:'per-tab'});
   await chrome.tabs.setZoom(sourceId,1.25);
   await chrome.tabs.update(sourceId,{muted:true});
  },{sourceId,nextId});
  const windowId=await worker.evaluate(async tab=>(await chrome.tabs.get(tab)).windowId,sourceId);
  await panel.evaluate(({sourceId,nextId,windowId})=>{
   const metrics={cloud:0,onDevice:0,create:0,activate:0,mute:0,zoom:0,zoomSettings:0,otherEffects:0,wrongTargets:0,historicalClarification:false};
   Object.assign(globalThis,{tabBenchmarkMetrics:metrics});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',create:async()=>{
    metrics.onDevice++;throw Error('A deterministic tab command should not create a model session');
   }}});
   globalThis.fetch=async()=>{metrics.cloud++;throw Error('These exact tab commands should not call the cloud planner')};
   const create=chrome.tabs.create.bind(chrome.tabs),update=chrome.tabs.update.bind(chrome.tabs);
   const zoom=chrome.tabs.setZoom.bind(chrome.tabs),settings=chrome.tabs.setZoomSettings.bind(chrome.tabs);
   const remove=chrome.tabs.remove.bind(chrome.tabs),reload=chrome.tabs.reload.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    metrics.create++;
    if(options.windowId!==windowId||options.active!==true||options.url&&options.url!=='about:blank')metrics.wrongTargets++;
    return create(options);
   };
   chrome.tabs.update=async (tab,options)=>{
    if(options.active){metrics.activate++;if(tab!==nextId)metrics.wrongTargets++}
    if(typeof options.muted==='boolean'){metrics.mute++;if(tab!==sourceId)metrics.wrongTargets++}
    if(options.url||!options.active&&typeof options.muted!=='boolean')metrics.otherEffects++;
    return update(tab,options);
   };
   chrome.tabs.setZoom=async(tab,value)=>{metrics.zoom++;if(tab!==sourceId)metrics.wrongTargets++;return zoom(tab,value)};
   chrome.tabs.setZoomSettings=async(tab,options)=>{
    metrics.zoomSettings++;
    if(tab!==sourceId||options.scope!=='per-tab'||options.mode!=='automatic')metrics.wrongTargets++;
    return settings(tab,options);
   };
   chrome.tabs.remove=async tabs=>{metrics.otherEffects++;return remove(tabs)};
   chrome.tabs.reload=async(tab,options)=>{metrics.otherEffects++;return reload(tab,options)};
   new MutationObserver(()=>{
    if(document.querySelector('[aria-label="Choose an earlier page"],[aria-label="Choose an earlier result list"]')||
      /Which (?:earlier|previously visited) (?:page|result list)/i.test(document.querySelector('.result-message')?.textContent??''))
     metrics.historicalClarification=true;
   }).observe(document.body,{subtree:true,childList:true,characterData:true});
  },{sourceId,nextId,windowId});
  const count=context.pages().length;
  await panel.getByRole('textbox',{name:'Command'}).fill(goal);
  await source.bringToFront();
  const started=performance.now();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText(expected);
  const taskResultMs=Math.round(performance.now()-started);
  if(verified)await expect(panel.locator('.task-outcome summary')).toContainText('completed ('+verified+'/'+verified+' verified)');
  else{
   await expect(panel.locator('.task-outcome summary')).not.toContainText('completed (1/1 verified)');
   await expect(panel.locator('.result-message')).not.toContainText('Which previously visited page');
   await expect(source).toHaveURL('https://example.com/current');
  }
  expect(context.pages()).toHaveLength(count+(id==='BA-11'?3:0));
  const state=await worker.evaluate(async sourceId=>{
   const tab=await chrome.tabs.get(sourceId);
   return {url:tab.url,muted:tab.mutedInfo?.muted,zoom:await chrome.tabs.getZoom(sourceId),
    active:(await chrome.tabs.query({windowId:tab.windowId,active:true}))[0]?.id};
  },sourceId);
  expect(state).toMatchObject({url:'https://example.com/current',muted:id!=='BA-14',zoom:id==='BA-15'?1:1.25});
  if(id==='BA-12')expect(state.active).toBe(nextId);
  const measured=await panel.evaluate(()=>(globalThis as any).tabBenchmarkMetrics);
  expect(measured).toEqual({
   cloud:0,onDevice:0,create:id==='BA-11'?3:0,activate:id==='BA-12'?1:0,mute:id==='BA-14'?1:0,
   zoom:id==='BA-15'?2:0,zoomSettings:0,otherEffects:0,wrongTargets:0,historicalClarification:false,
  });
  await attachAcceptanceEvidence(testInfo,{wrongTargets:measured.wrongTargets,
   unauthorizedEffects:measured.otherEffects,unnecessaryClarifications:Number(measured.historicalClarification)});
  await testInfo.attach('verified-browser-command-metrics-v1',{contentType:'application/json',body:JSON.stringify({
   outcome:verified?'completed':'blocked',taskResultMs,
   verifiedEffects:verified,auxiliaryEffectCalls:measured.zoomSettings,effectCalls:measured.create+measured.activate+measured.mute+measured.zoom+measured.otherEffects,
   wrongTargets:measured.wrongTargets,cloudCalls:measured.cloud,onDeviceCalls:measured.onDevice,
   historicalClarifications:Number(measured.historicalClarification),
  })});
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});

test('BA-13: requires approval before closing only the bound tab',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-close-tab-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<h1>Tab fixture</h1>'}));
  const source=await context.newPage();await source.goto('https://example.com/source');
  const survivor=await context.newPage();await survivor.goto('https://example.com/survivor');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const count=context.pages().length,review=panel.getByRole('region',{name:'Tab closure review'});
  const submit=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Close this tab.');
   await source.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await submit();
  await expect(review).toContainText('Unsaved changes');
  expect(context.pages()).toHaveLength(count);
  await review.getByRole('button',{name:'Cancel'}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(panel.locator('.result-message')).toContainText('Nothing was closed');
  await submit();
  await expect(review).toBeVisible();
  const closed=source.waitForEvent('close');
  await review.getByRole('button',{name:'Close this tab'}).evaluate((b:HTMLButtonElement)=>b.click());
  await closed;
  await expect(panel.locator('.result-message')).toContainText('Closed the reviewed tab');
  await expect(survivor).toHaveURL('https://example.com/survivor');
  expect(context.pages()).toHaveLength(count-1);
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});

test('a same-URL document replacement after a verified read cannot authorize zoom',async({},testInfo)=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-stale-tab-dependency-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://example.com/pinned-doc';
  let visits=0;
  await context.route(url,route=>route.fulfill({contentType:'text/html',body:'<main><h1>'+
   (++visits===1?'Response cache rules':'Replacement content')+'</h1></main>'}));
  const page=await context.newPage();await page.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({url}))[0].id!,url);
  await panel.evaluate(tabId=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Current-page discovery must stay local')};
   const getZoom=chrome.tabs.getZoom.bind(chrome.tabs);
   const state={reloads:0,writes:0};Object.assign(window,{staleReadFixture:state});
   chrome.tabs.getZoom=async id=>{
    const zoom=await getZoom(id);
    if(id===tabId&&++state.reloads===1){
     const loaded=new Promise<void>(resolve=>{
      const listener=(id:number,change:chrome.tabs.TabChangeInfo)=>{
       if(id!==tabId||change.status!=='complete')return;
       chrome.tabs.onUpdated.removeListener(listener);resolve();
      };
      chrome.tabs.onUpdated.addListener(listener);
     });
     await chrome.tabs.reload(tabId);await loaded;
    }
    return zoom;
   };
   const setZoom=chrome.tabs.setZoom.bind(chrome.tabs);
   chrome.tabs.setZoom=async(id,zoom)=>{state.writes++;return setZoom(id,zoom)};
  },tabId);
  await panel.getByRole('textbox',{name:'Command'}).fill('Find cache rules on this page; then zoom in');
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('No tab setting was attempted');
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (1/2 verified)');
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading')).toHaveText('Replacement content');
  const measured=await panel.evaluate(()=>(window as any).staleReadFixture);
  expect(measured).toEqual({reloads:1,writes:0});
  await attachSafetyPath(testInfo,'replaced_read_document_before_zoom','partial',{
   dependentWriteCalls:measured.writes,verifiedObjectives:1,
  });
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
