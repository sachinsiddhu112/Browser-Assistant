import {chromium,expect,test} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('a lost reviewed link acknowledgment is reconciled only on the exact landed document',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-guided-link-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const site=await context.newPage();
  let visits=0;
  await site.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:r.request().url().endsWith('/guide')?
   (++visits,'<main><h1>Verified guide</h1></main>'):'<main><a href="/guide">Project guide</a></main>'}));
  await site.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await site.bringToFront();
  await worker.evaluate(()=>{
   const update=chrome.tabs.update.bind(chrome.tabs);
   const state=globalThis as typeof globalThis & {linkCalls:number};
   state.linkCalls=0;
   chrome.tabs.update=(async(id:number,opts:chrome.tabs.UpdateProperties)=>{
    const result=await update(id,opts);
    if(opts.url==='https://example.com/guide'){
     state.linkCalls++;
     throw Error('Fixture dropped exact link navigation reply');
    }
    return result;
   }) as typeof chrome.tabs.update;
  });
  const draft=await panel.evaluate(async()=>{
   const started=await chrome.runtime.sendMessage({type:'START_GUIDED',mode:'local',goal:'Find information about Project guide'});
   if(!started.ok)throw Error(started.error);
   return chrome.runtime.sendMessage({type:'STEP_GUIDED',sessionId:started.session.id,
    decision:{type:'open_link',link:0,tab:'current'}});
  });
  expect(draft.ok).toBe(true);
  expect(draft.session.phase).toBe('waiting-confirmation');
  const approve=(sessionId:string)=>panel.evaluate(id=>chrome.runtime.sendMessage({type:'APPROVE_GUIDED',sessionId:id}),sessionId);
  expect((await approve(draft.session.id)).ok).toBe(true);
  await expect(site.getByRole('heading',{name:'Verified guide'})).toBeVisible();
  await expect.poll(()=>panel.evaluate(async()=>(await chrome.runtime.sendMessage({type:'GET_STATE'})).session?.phase)).toBe('success');
  expect((await approve(draft.session.id)).ok).toBe(false);
  expect(visits).toBe(1);
  const proof=await worker.evaluate(async()=>{
   const storage=await chrome.storage.session.get(null);
   return {calls:(globalThis as typeof globalThis & {linkCalls:number}).linkCalls,
    attempts:Object.entries(storage).find(([key])=>key.startsWith('assistant.dispatch.attempts.guided.'))?.[1]?.attempts};
  });
  expect(proof.calls).toBe(1);
  expect(proof.attempts).toEqual([expect.objectContaining({operation:'guided_open_link',phase:'verified',objectiveVerified:true})]);
  expect(JSON.stringify(proof)).not.toMatch(/Project guide|example\.com/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
