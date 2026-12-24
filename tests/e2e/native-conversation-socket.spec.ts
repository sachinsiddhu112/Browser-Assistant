// Deliberately synthetic inference, real extension → native loopback WebSocket
// → production backend conversation engine → typed browser tool → verified UI.
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {installLiveProviderPeer} from './live-provider-peer';
test('production conversation socket round trip with synthetic provider and browser vision',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'browser-assistant-native-ws-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 let peer:Awaited<ReturnType<typeof installLiveProviderPeer>>|undefined;
 try{
  await context.route('https://example.com/socket-smoke',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Socket observation fixture</h1></main>'}));
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  // Capability only: do not trigger a model download on CI.
  const onDeviceAvailability=await worker.evaluate(async()=>{
   const model=(globalThis as any).LanguageModel;
   if(!model||typeof model.availability!=='function')return 'unavailable';
   try{const state=await model.availability();return ['available','downloadable','downloading','unavailable'].includes(state)?state:'unknown'}catch{return 'unknown'}
  });
  console.log('ON_DEVICE_MODEL_AVAILABILITY '+onDeviceAvailability);
  const site=await context.newPage();await site.goto('https://example.com/socket-smoke');
  peer=await installLiveProviderPeer(worker,{fixtureProvider:true});
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await expect(panel.getByRole('status',{name:'Conversation status'})).toHaveText('Ready');
  await panel.getByRole('textbox',{name:'Message'}).fill('Observe this test page and tell me its heading.');
  await site.bringToFront();await panel.evaluate(()=>document.querySelector<HTMLFormElement>('form.composer')?.requestSubmit());
  await expect(panel.getByRole('log')).toContainText('Verified native socket browser observation.',{timeout:25000});
  const events=await peer.events();
  expect(events.received.some(e=>e.type==='tool'&&e.call.name==='observe')).toBe(true);
  const result=events.sent.find(e=>e.type==='result');
  expect(result?.type==='result'&&result.result.status).toBe('ok');
  expect(result?.type==='result'&&result.result.observation.text).toContain('Socket observation fixture');
  const turn=events.sent.find(e=>e.type==='turn');
  expect(turn?.type==='turn'&&turn.context?.image?.startsWith('data:image/jpeg;base64,')).toBe(true);
 }finally{await context.close();await peer?.close();await rm(dir,{recursive:true,force:true})}
});
