import {test,expect,chromium,type Page} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash,createPublicKey} from 'node:crypto';
import {createServer} from 'node:https';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {installConversationFixture} from './conversation-fixture';
import type {ClientEvent,ToolCall} from '../../packages/shared/src/conversation';

const extension=resolve('apps/extension/.output/chrome-mv3-test');
async function submit(panel:Page,tab:Page,message:string){
 await panel.getByRole('textbox',{name:'Message'}).fill(message);
 await tab.bringToFront();
 await panel.evaluate(()=>document.querySelector<HTMLFormElement>('form.composer')?.requestSubmit());
}
async function launch(extraArgs:string[]=[]){
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-conversation-workflows-'));
 try{
  const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension,...extraArgs]});
  return {context,close:async()=>{await context.close();await rm(dir,{recursive:true,force:true})}};
 }catch(e){await rm(dir,{recursive:true,force:true});throw e}
}
// A Chrome extension's background tabs.create navigation can bypass
// Playwright routing until the new target is attached. A real loopback HTTPS
// server, mapped by Chrome for just this origin, covers the initial request.
async function contactFixture(){
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-form-tls-'));
 try{
  const key=resolve(dir,'key.pem'),cert=resolve(dir,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=example.org','-addext','subjectAltName=DNS:example.org','-days','1','-keyout',key,'-out',cert],{stdio:'ignore'});
  const certificate=await readFile(cert);
  const pin=createHash('sha256').update(createPublicKey(certificate).export({type:'spki',format:'der'})).digest('base64');
  let requests=0;
  const server=createServer({key:await readFile(key),cert:certificate},(req,res)=>{
   if(req.url!=='/application'){res.writeHead(404);res.end();return}
   requests++;
   res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
   res.end('<form method="post" onsubmit="window.submitted=true;return false"><label>First name <input autocomplete="given-name"></label><label>Email <input type="email" autocomplete="email"></label><button>Submit</button></form>');
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve())});
  const port=(server.address() as AddressInfo).port;
  return {args:['--host-resolver-rules=MAP example.org 127.0.0.1:'+port,'--no-proxy-server','--ignore-certificate-errors-spki-list='+pin],requests:()=>requests,close:async()=>{server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));await rm(dir,{recursive:true,force:true})}};
 }catch(e){await rm(dir,{recursive:true,force:true});throw e}
}
test('conversation reads permitted Gmail previews and follow-ups on the same cloud socket',async()=>{
 const {context,close}=await launch();
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><table><tr class="zA"><td class="yP">Fixture Sender</td><td class="bog">Private receipt</td><td class="y2">Private preview body</td></tr></table></main>'}));
  const site=await context.newPage();await site.goto('https://mail.google.com/mail/u/0/#inbox');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const peer=await installConversationFixture(worker);
  await expect(panel.getByRole('status',{name:'Conversation status'})).toHaveText('Ready');
  await submit(panel,site,'Read 1 email in my inbox');
  await expect.poll(async()=> (await peer.events()).filter(e=>e.type==='turn').length).toBe(1);
  const first=(await peer.events()).find((e):e is Extract<ClientEvent,{type:'turn'}>=>e.type==='turn')!;
  expect(first.context?.text).toContain('Private receipt');
  await peer.send({type:'done',id:first.id,text:'Private receipt'});
  await expect(panel.getByRole('log')).toContainText('Private receipt');
  await submit(panel,site,'Tell me more about those');
  await expect.poll(async()=> (await peer.events()).filter(e=>e.type==='turn').length).toBe(2);
  expect(await peer.connections()).toBe(1);
 }finally{await close()}
});
for(const replaced of [false,true]){
 test(replaced?'saved details reject a replaced form document in conversation':'saved contact details fill a reviewed background form without submitting or cloud disclosure',async()=>{
  const fixture=await contactFixture();
  let browser:Awaited<ReturnType<typeof launch>>|undefined;
  try{
   browser=await launch(fixture.args);
   const {context}=browser;
   const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
   const url='https://example.org/application';
   await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<h1>Foreground</h1>'}));
   await worker.evaluate(()=>chrome.storage.local.set({'assistant.contactProfile.v1':{firstName:'Casey',lastName:'',email:'casey@example.com',phone:''}}));
   const site=await context.newPage();await site.goto('https://example.com/');
   const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
   const peer=await installConversationFixture(worker);
   await expect(panel.getByRole('status',{name:'Conversation status'})).toHaveText('Ready');
   await submit(panel,site,'Open '+url+' in the background and fill the form using my saved details');
   await expect.poll(async()=> (await peer.events()).filter(e=>e.type==='turn').length).toBe(1);
   const turn=(await peer.events()).find((e):e is Extract<ClientEvent,{type:'turn'}>=>e.type==='turn')!;
   await peer.send({type:'tool',id:turn.id,call:{id:'open',name:'navigate',args:{url,newTab:true,background:true}}});
   await expect.poll(()=>fixture.requests(),{timeout:15000}).toBeGreaterThan(0);
   await expect.poll(async()=> (await peer.events()).some(e=>e.type==='result'&&e.result.id==='open'&&e.result.status==='ok')).toBe(true);
   const form=context.pages().find(page=>page.url()===url)!;
   await peer.send({type:'tool',id:turn.id,call:{id:'fill',name:'fill_saved_profile',args:{}}});
   await expect(panel.getByRole('heading',{name:'Fill saved contact details'})).toBeVisible({timeout:10000});
   await expect(form.getByLabel('First name')).toHaveValue('');
   if(replaced)await form.reload();
   await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click());
   await expect.poll(async()=> (await peer.events()).some(e=>e.type==='result'&&e.result.id==='fill')).toBe(true);
   const result=(await peer.events()).find((e):e is Extract<ClientEvent,{type:'result'}>=>e.type==='result'&&e.result.id==='fill')!.result;
   expect(result.status=== 'ok').toBe(!replaced);
   await expect(form.getByLabel('First name')).toHaveValue(replaced?'':'Casey');
   await expect(form.getByLabel('Email')).toHaveValue(replaced?'':'casey@example.com');
   expect(await form.evaluate(()=>Boolean((window as any).submitted))).toBe(false);
   expect(JSON.stringify(await peer.events())).not.toContain('casey@example.com');
   expect(await peer.connections()).toBe(1);
   expect(await worker.evaluate(async()=> (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.url)).toBe(site.url());
  }finally{try{await browser?.close()}finally{await fixture.close()}}
 });
}
test('public conversation reads sections, verifies zoom, undoes it and returns to a prior destination',async()=>{
 const {context,close}=await launch();
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<h1>Documentation</h1><h2>Installation</h2><p>Install the fixture package.</p><h2>Other section</h2><p>Unrelated content.</p>'}));
  await context.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<h1>Second page</h1>'}));
  const site=await context.newPage();await site.goto('https://example.com/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const peer=await installConversationFixture(worker);
  await expect(panel.getByRole('status',{name:'Conversation status'})).toHaveText('Ready');
  const turn=async(message:string,n:number)=>{
   await submit(panel,site,message);
   await expect.poll(async()=> (await peer.events()).filter(e=>e.type==='turn').length).toBe(n);
   return (await peer.events()).filter((e):e is Extract<ClientEvent,{type:'turn'}>=>e.type==='turn')[n-1].id;
  };
  const tool=async(id:string,call:ToolCall,review=false)=>{
   await peer.send({type:'tool',id,call});
   if(review){const region=panel.getByRole('region',{name:'Browser action review'});await expect.poll(async()=>await region.isVisible()||(await peer.events()).some(e=>e.type==='result'&&e.result.id===call.id)).toBe(true);if(await region.isVisible())await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click())}
   await expect.poll(async()=> (await peer.events()).some(e=>e.type==='result'&&e.result.id===call.id)).toBe(true);
   return (await peer.events()).filter((e):e is Extract<ClientEvent,{type:'result'}>=>e.type==='result').find(e=>e.result.id===call.id)!.result;
  };
  const done=async(id:string,text:string)=>{await peer.send({type:'done',id,text});await expect(panel.getByRole('log')).toContainText(text)};
  const a=await turn('Read installation and zoom in',1);
  const section=await tool(a,{id:'section',name:'read_section',args:{heading:'Installation'}});
  expect(section.status).toBe('ok');expect(section.observation.text).toContain('Install the fixture package');expect(section.observation.text).not.toContain('Unrelated content');
  expect((await tool(a,{id:'zoom',name:'tab_action',args:{operation:'zoom_in'}},true)).status).toBe('ok');
  await done(a,'Zoomed in.');
  const b=await turn('Undo that zoom',2);
  expect((await tool(b,{id:'undo',name:'undo_tab_change',args:{}},true)).status).toBe('ok');
  await done(b,'Zoom restored.');
  const c=await turn('Open the second page',3);
  expect((await tool(c,{id:'navigate',name:'navigate',args:{url:'https://example.org/'}},true)).status).toBe('ok');
  await expect(site).toHaveURL('https://example.org/');await done(c,'Opened second page.');
  const d=await turn('Go back',4);
  expect((await tool(d,{id:'return',name:'return_to_previous',args:{}},true)).status).toBe('ok');
  await expect(site).toHaveURL('https://example.com/');await done(d,'Returned.');
  expect(await peer.connections()).toBe(1);
 }finally{await close()}
});
