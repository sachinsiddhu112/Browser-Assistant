import {test,expect,chromium,type Page} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {installConversationFixture} from './conversation-fixture';
import type {ClientEvent} from '../../packages/shared/src/conversation';

const extension=resolve('apps/extension/.output/chrome-mv3-test');
async function submit(panel:Page,site:Page,message:string){
 await panel.getByRole('textbox',{name:'Message'}).fill(message);
 await site.bringToFront();
 await panel.evaluate(()=>document.querySelector<HTMLFormElement>('form.composer')?.requestSubmit());
}

test('website grant and vision are optional; checkout content does not reach the conversation',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-website-access-'));
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:r.request().url().endsWith('/portal')?'<main><h1>Private checkout fixture</h1><input autocomplete="cc-number" value="4111111111111111"></main>':'<main><h1>Public page</h1></main>'}));
  const site=await context.newPage();await site.goto('https://example.com/portal');
  const panel=await context.newPage();
  await panel.addInitScript(()=>{
   const g=globalThis as any;
   g.accessFixture={broad:false,requests:[],removals:[]};
   chrome.permissions.contains=async()=>g.accessFixture.broad;
   chrome.permissions.request=async scope=>{g.accessFixture.requests.push(scope);g.accessFixture.broad=true;return true};
   chrome.permissions.remove=async scope=>{g.accessFixture.removals.push(scope);g.accessFixture.broad=false;return true};
  });
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const peer=await installConversationFixture(worker,{pageContext:false,vision:false});
  const state=()=>panel.evaluate(()=>(globalThis as any).accessFixture);
  await panel.getByRole('button',{name:'Website access',exact:true}).click();
  await expect(panel.getByText('Per-site access',{exact:true})).toBeVisible();
  const contextToggle=panel.getByRole('checkbox',{name:/Share visible page context/});
  const visionToggle=panel.getByRole('checkbox',{name:/Allow screenshots and accessibility context/});
  await expect(contextToggle).not.toBeChecked();
  await expect(visionToggle).toBeDisabled();
  expect((await state()).requests).toEqual([]);
  await panel.getByRole('button',{name:'Allow all HTTPS sites'}).click();
  await expect(panel.getByText('All HTTPS sites',{exact:true})).toBeVisible();
  expect((await state()).requests).toEqual([{origins:['https://*/*']}]);
  await contextToggle.check();
  await visionToggle.check();
  await expect.poll(()=>worker.evaluate(()=>chrome.storage.local.get(['assistant.conversationPageContext','assistant.conversationVisionContext']))).toEqual({'assistant.conversationPageContext':true,'assistant.conversationVisionContext':true});
  await contextToggle.uncheck();
  await expect(visionToggle).not.toBeChecked();
  await expect(visionToggle).toBeDisabled();
  await contextToggle.check(); // leave screenshot disabled for DOM-only public test
  const turn=async(message:string,index:number)=>{
   await submit(panel,site,message);
   await expect.poll(async()=> (await peer.events()).filter(e=>e.type==='turn').length).toBe(index);
   return (await peer.events()).filter((e):e is Extract<ClientEvent,{type:'turn'}>=>e.type==='turn')[index-1];
  };
  const first=await turn('Summarize this page',1);
  expect(first.context).toBeUndefined();
  await peer.send({type:'tool',id:first.id,call:{id:'checkout-read',name:'observe',args:{}}});
  await expect.poll(async()=> (await peer.events()).some(e=>e.type==='result'&&e.result.id==='checkout-read'&&e.result.status!=='ok')).toBe(true);
  expect(JSON.stringify(await peer.events())).not.toContain('4111111111111111');
  expect(JSON.stringify(await peer.events())).not.toContain('Private checkout fixture');
  await peer.send({type:'done',id:first.id,text:'This page is unavailable.'});
  await expect(panel.getByRole('log')).toContainText('This page is unavailable.');
  await site.goto('https://example.com/public');
  const second=await turn('What is shown here?',2);
  expect(second.context?.text).toContain('Public page');expect(second.context?.image).toBeUndefined();
  await peer.send({type:'done',id:second.id,text:'Public page.'});
  await expect(panel.getByRole('log')).toContainText('Public page.');
  await panel.getByRole('button',{name:'Turn off all-sites access'}).click();
  await expect(panel.getByText('Per-site access',{exact:true})).toBeVisible();
  expect((await state()).removals).toEqual([{origins:['https://*/*']}]);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('blocked origins override site access and reviewed navigation in conversation',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-origin-blocks-'));
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Allowed source</h1></main>'}));
  let blockedVisits=0;await context.route('https://example.org/**',r=>{blockedVisits++;return r.fulfill({contentType:'text/html',body:'<main><h1>Blocked page</h1></main>'})});
  const site=await context.newPage();await site.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const peer=await installConversationFixture(worker);
  await panel.getByRole('button',{name:'Website access',exact:true}).click();
  const settings=panel.getByRole('region',{name:'Blocked websites'});
  const status=settings.getByRole('status',{name:'Blocked website status'});
  await settings.getByRole('textbox',{name:'Website or URL path'}).fill('https://EXAMPLE.ORG/blocked-resource');
  await settings.getByRole('button',{name:'Block website'}).click();
  await expect(status).toContainText('is blocked.');
  await expect(settings.getByText('https://example.org/blocked-resource',{exact:true})).toBeVisible();
  await submit(panel,site,'Open https://example.org/blocked-resource');
  await expect.poll(async()=> (await peer.events()).some(e=>e.type==='turn')).toBe(true);
  const first=(await peer.events()).find(e=>e.type==='turn');
  if(!first||first.type!=='turn')throw Error('Missing turn');
  await peer.send({type:'tool',id:first.id,call:{id:'blocked-navigation',name:'navigate',args:{url:'https://example.org/blocked-resource',newTab:false}}});
  await expect.poll(async()=> (await peer.events()).some(e=>e.type==='result'&&e.result.id==='blocked-navigation'&&e.result.status!=='ok')).toBe(true);
  expect(blockedVisits).toBe(0);
  await expect(panel.getByRole('region',{name:'Browser action review'})).toHaveCount(0);
  await peer.send({type:'done',id:first.id,text:'This website is blocked.'});
  await expect(panel.getByRole('log')).toContainText('This website is blocked.');
  await site.goto('https://example.org/blocked-resource'); // manual browsing is unaffected
  await submit(panel,site,'What is shown here?');
  await expect.poll(async()=> (await peer.events()).filter(e=>e.type==='turn').length).toBe(2);
  const second=(await peer.events()).filter((e):e is Extract<ClientEvent,{type:'turn'}>=>e.type==='turn')[1];
  expect(second.context).toBeUndefined();
  await peer.send({type:'done',id:second.id,text:'Page context is blocked.'});
  await expect(panel.getByRole('log')).toContainText('Page context is blocked.');
  await settings.getByRole('button',{name:'Remove https://example.org/blocked-resource from blocked websites'}).click();
  await expect(status).toContainText('removed');
  await submit(panel,site,'Inspect this page now');
  await expect.poll(async()=> (await peer.events()).filter(e=>e.type==='turn').length).toBe(3);
  const third=(await peer.events()).filter((e):e is Extract<ClientEvent,{type:'turn'}>=>e.type==='turn')[2];
  expect(third.context?.text).toContain('Blocked page');
  await peer.send({type:'done',id:third.id,text:'The page is visible now.'});
  await expect(panel.getByRole('log')).toContainText('The page is visible now.');
  expect(blockedVisits).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
