import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

for(const scenario of ['lost acknowledgment','unverified activation','replacement before dispatch'] as const){
 test('trusted tab switch: '+scenario,async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'assistant-router-switch-'));
  const extension=resolve('apps/extension/.output/chrome-mv3-test');
  const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
   args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  try{
   const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
   const id=new URL(worker.url()).host;
   await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',body:'<h1>Tab fixture</h1>'}));
   const source=await context.newPage();
   await source.goto('https://example.com/source');
   const destination=await context.newPage();
   await destination.goto('https://example.com/destination');
   const panel=await context.newPage();
   await panel.goto('chrome-extension://'+id+'/sidepanel.html');
   await expect(panel.getByRole('heading',{name:'Browser Assistant'})).toBeVisible();
   await destination.bringToFront();
   await worker.evaluate(async scenario=>{
    const targets=await chrome.tabs.query({active:true});
    const source=(await chrome.tabs.query({windowId:targets[0].windowId})).find(tab=>tab.url==='https://example.com/source')!;
    const state=globalThis as typeof globalThis & {activationCalls:number;changed:boolean};
    state.activationCalls=0;
    state.changed=false;
    const update=chrome.tabs.update.bind(chrome.tabs);
    chrome.tabs.update=(async(id:number,options:chrome.tabs.UpdateProperties)=>{
     if(options.active)state.activationCalls++;
     if(options.active&&scenario==='unverified activation')throw new Error('Fixture lost activation outcome');
     const result=await update(id,options);
     if(options.active&&scenario==='lost acknowledgment')throw new Error('Fixture lost activation acknowledgment');
     return result;
    }) as typeof chrome.tabs.update;
    if(scenario==='replacement before dispatch'){
     const set=chrome.storage.session.set.bind(chrome.storage.session);
     chrome.storage.session.set=(async (items:Record<string,unknown>)=>{
      await set(items);
      if(state.changed||!Object.keys(items).some(key=>key.startsWith('assistant.dispatch.attempts.router.')))return;
      state.changed=true;
      await new Promise<void>((done,reject)=>{
       const observe=(id:number,change:chrome.tabs.TabChangeInfo)=>{
        if(id!==source.id||change.status!=='complete')return;
        chrome.tabs.onUpdated.removeListener(observe);done();
       };
       chrome.tabs.onUpdated.addListener(observe);
       chrome.tabs.reload(source.id!).catch(reject);
      });
     }) as typeof chrome.storage.session.set;
    }
   },scenario);
   const send=(type:string,extra:object={})=>panel.evaluate(async({type,extra})=>chrome.runtime.sendMessage({type,...extra}),{type,extra});
   const start=await send('START',{command:'Previous tab'});
   expect(start.ok).toBe(true);
   const stale=scenario==='replacement before dispatch';
   const verified=scenario==='lost acknowledgment';
   await expect.poll(async()=>(await send('GET_STATE')).session?.phase).toBe(verified?'success':'error');
   const info=await worker.evaluate(async()=>{
    const storage=await chrome.storage.session.get(null);
    const active=(await chrome.tabs.query({active:true})).find(tab=>tab.url?.startsWith('https://example.com/'));
    const {activationCalls,changed}=globalThis as typeof globalThis & {activationCalls:number;changed:boolean};
    return {activationCalls,changed,active:active?.url,receipts:Object.entries(storage)
      .filter(([key])=>key.startsWith('assistant.dispatch.attempts.router.')).map(([,value])=>value)};
   });
   expect(info).toMatchObject({activationCalls:stale?0:1,changed:stale,active:verified?'https://example.com/source':'https://example.com/destination'});
   expect(info.receipts).toContainEqual(expect.objectContaining({taskId:start.session.id,attempts:[
    expect.objectContaining({operation:'router_switch',phase:verified?'verified':stale?'not_dispatched':'uncertain'}),
   ]}));
  }finally{await context.close();await rm(dir,{recursive:true,force:true})}
 });
}
