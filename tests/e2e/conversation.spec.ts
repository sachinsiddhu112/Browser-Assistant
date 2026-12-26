import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('conversation captures a background tab, preserves task scope and reviews mutations',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-conversation-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',body:'<body style="background:#fa0"><h1>Foreground fixture</h1></body>'}));
  await context.route('https://example.org/**',route=>route.fulfill({contentType:'text/html',body:'<body style="background:#09c"><h1>Background fixture</h1><button id="change" onclick="document.querySelector(\'h1\').textContent=\'Changed fixture\'">Change heading</button></body>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const background=await context.newPage();await background.goto('https://example.org/');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await worker.evaluate(async()=>{
   await chrome.storage.local.set({'assistant.conversationPageContext':true,'assistant.conversationVisionContext':true});
   const background=(await chrome.tabs.query({url:'https://example.org/*'}))[0];
   const fixture={sent:[] as any[],socket:undefined as any,background:background.id};
   (globalThis as any).conversationFixture=fixture;
   class MockSocket{
    static OPEN=1;readyState=0;onopen?:()=>void;onmessage?:(event:{data:string})=>void;onclose?:()=>void;onerror?:()=>void;
    constructor(){fixture.socket=this;setTimeout(()=>{this.readyState=1;this.onopen?.()},0)}
    send(raw:string){
     const event=JSON.parse(raw);fixture.sent.push(event);
     if(event.type==='auth')this.receive({type:'ready',version:2});
     if(event.type==='ping')this.receive({type:'pong'});
    }
    receive(event:unknown){setTimeout(()=>this.onmessage?.({data:JSON.stringify(event)}),0)}
    close(){this.readyState=3;this.onclose?.()}
   }
   Object.defineProperty(globalThis,'WebSocket',{configurable:true,value:MockSocket});
  });
  await expect(panel.getByRole('status',{name:'Conversation status'})).toHaveText('Ready');
  await expect(panel.getByRole('textbox',{name:'Message'})).toBeVisible();
  await expect(panel.getByRole('button',{name:/Classic mode|Try conversational agent|Run task/i})).toHaveCount(0);
  await expect(panel.getByRole('textbox',{name:'Command',exact:true})).toHaveCount(0);
  // The previous one-shot background entry point must be inert even when
  // invoked by a trusted extension panel.
  const before=await worker.evaluate(async()=> (await chrome.tabs.query({})).length);
  const response=await panel.evaluate(async()=>{
   const window=await chrome.windows.getCurrent();
   try{return await chrome.runtime.sendMessage({type:'START',command:'Open a new tab',windowId:window.id})}catch{return null}
  });
  expect(response?.ok).not.toBe(true);
  expect(await worker.evaluate(async()=> (await chrome.tabs.query({})).length)).toBe(before);
  await panel.getByRole('textbox',{name:'Message'}).fill('Inspect the background fixture.');
  await source.bringToFront();await panel.evaluate(()=>document.querySelector('form.composer')?.requestSubmit());
  const events=()=>worker.evaluate(()=> (globalThis as any).conversationFixture.sent as any[]);
  await expect.poll(async()=> (await events()).some(event=>event.type==='turn')).toBe(true);
  const first=(await events()).find(event=>event.type==='turn');
  expect(first.context.text).toContain('Foreground fixture');
  expect(first.context.image).toBeUndefined();
  const backgroundId=await worker.evaluate(()=> (globalThis as any).conversationFixture.background);
  const send=(event:unknown)=>worker.evaluate(event=> (globalThis as any).conversationFixture.socket.receive(event),event);
  await send({type:'tool',id:first.id,call:{id:'select1',name:'select_tab',args:{tab:backgroundId}}});
  await expect.poll(async()=> (await events()).some(event=>event.result?.id==='select1')).toBe(true);
  const selected=(await events()).find(event=>event.result?.id==='select1').result;
  expect(selected.status).toBe('ok');expect(selected.observation.text).toContain('Background fixture');
  await send({type:'tool',id:first.id,call:{id:'capture1',name:'capture',args:{region:{x:0,y:0,width:200,height:200}}}});
  await expect.poll(async()=> (await events()).some(event=>event.result?.id==='capture1')).toBe(true);
  const capture=(await events()).find(event=>event.result?.id==='capture1').result;
  expect(typeof capture.observation.image,capture.observation.text.slice(-400)).toBe('string');
  expect(capture.observation.image).toMatch(/^data:image\/jpeg;base64,/);
  // Test actual pixels, not just the presence of base64. The bottom-right point
  // of the background crop should be cyan, rather than the foreground orange.
  const pixel=await panel.evaluate(async(image:string)=>{
   const bitmap=await createImageBitmap(await (await fetch(image)).blob());
   const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
   const ctx=canvas.getContext('2d')!;ctx.drawImage(bitmap,0,0);
   return Array.from(ctx.getImageData(bitmap.width-4,bitmap.height-4,1,1).data);
  },capture.observation.image);
  expect(pixel[2]).toBeGreaterThan(120);expect(pixel[0]).toBeLessThan(120);
  const snapshot=JSON.parse(capture.observation.text.split('\nAccessibility tree')[0]);
  const element=snapshot.elements.find((element:any)=>element.name==='Change heading');
  await send({type:'tool',id:first.id,call:{id:'click1',name:'click',args:{ref:element.ref,snapshot:snapshot.snapshot}}});
  await expect(panel.getByRole('region',{name:'Browser action review'})).toBeVisible();
  await panel.getByRole('button',{name:'Decline'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect.poll(async()=> (await events()).some(event=>event.result?.id==='click1'&&event.result.status==='blocked')).toBe(true);
  await expect(background.locator('h1')).toHaveText('Background fixture');
  await send({type:'delta',id:first.id,text:'The background '});
  await send({type:'delta',id:first.id,text:'fixture was inspected.'});
  await send({type:'done',id:first.id,text:'The background fixture was inspected.'});
  await expect(panel.getByRole('log')).toContainText('The background fixture was inspected.');
  await panel.getByRole('textbox',{name:'Message'}).fill('What is its heading?');
  await source.bringToFront();await panel.evaluate(()=>document.querySelector('form.composer')?.requestSubmit());
  await expect.poll(async()=> (await events()).filter(event=>event.type==='turn').length).toBe(2);
  const second=(await events()).filter(event=>event.type==='turn')[1];
  expect(second.context.text).toContain('Background fixture');
  expect(await worker.evaluate(async()=> (await chrome.tabs.get((globalThis as any).conversationFixture.background)).active)).toBe(false);
  await send({type:'done',id:second.id,text:'Background fixture.'});
  await expect(panel.getByRole('log')).toContainText('Background fixture.');
  // Account reads use the same cloud tool loop, without keyword routing.
  await panel.getByRole('textbox',{name:'Message'}).fill('Read my private email inbox');
  await panel.getByRole('button',{name:'Send',exact:true}).click();
  await expect.poll(async()=> (await events()).filter(event=>event.type==='turn').length).toBe(3);
  const third=(await events()).filter(event=>event.type==='turn')[2];
  await send({type:'done',id:third.id,text:'Select the relevant inbox tab.'});
  await expect(panel.getByRole('log')).toContainText('Select the relevant inbox tab.');
  await panel.getByRole('button',{name:'New chat',exact:true}).click();
  await expect(panel.getByRole('log')).not.toContainText('Background fixture was inspected.');
  await expect(panel.getByRole('status',{name:'Conversation status'})).toHaveText('Ready');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

// A real MV3 panel and runtime port, with a test-only disconnect injection at
// the port boundary. No provider or private-account calls are made.
test('idle panel keeps its port alive and reconnects without replaying a draft',async()=>{
 test.setTimeout(90_000);
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-panel-reconnect-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const panel=await context.newPage();
  await panel.addInitScript(()=>{
   if(location.protocol!=='chrome-extension:')return;
   const g=globalThis as any;
   const fixture={connections:0,heartbeats:0,turns:0,drop:()=>{}};
   g.portFixture=fixture;
   const native=chrome.runtime.connect.bind(chrome.runtime);
   chrome.runtime.connect=((...args:any[])=>{
    const port=(native as (...args:any[])=>chrome.runtime.Port)(...args);
    if(port.name!=='assistant.conversation.v1')return port;
    fixture.connections++;
    const post=port.postMessage.bind(port),listeners:Array<(port:chrome.runtime.Port)=>void>=[];
    const listen=port.onDisconnect.addListener.bind(port.onDisconnect);
    port.onDisconnect.addListener=listener=>{listeners.push(listener);listen(listener)};
    port.postMessage=event=>{
     if(event?.type==='keepalive')fixture.heartbeats++;
     if(event?.type==='turn')fixture.turns++;
     post(event);
    };
    // Disconnect the real port and simulate loss notification to its sender;
    // Chrome normally notifies only the other end of a voluntary disconnect.
    fixture.drop=()=>{port.disconnect();for(const listener of listeners)listener(port)};
    return port;
   }) as typeof chrome.runtime.connect;
  });
  const {installConversationFixture}=await import('./conversation-fixture');
  await installConversationFixture(worker,{answer:'Fixture response.'});
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.bringToFront();
  const status=panel.getByRole('status',{name:'Conversation status'});
  const message=panel.getByRole('textbox',{name:'Message'});
  const send=panel.getByRole('button',{name:'Send',exact:true});
  const stats=()=>panel.evaluate(()=>{const f=(globalThis as any).portFixture;return {connections:f.connections,heartbeats:f.heartbeats,turns:f.turns}});
  const drop=()=>panel.evaluate(()=>(globalThis as any).portFixture.drop());
  await expect(status).toHaveText('Ready');
  await panel.getByRole('button',{name:'Website access',exact:true}).click();
  await message.fill('Read my private email inbox');
  // The user can take longer than MV3's 30-second idle window to configure
  // permissions. Verify two real port messages and no dispatched turn.
  await expect.poll(async()=> (await stats()).heartbeats,{timeout:38_000}).toBeGreaterThanOrEqual(2);
  await expect(send).toBeEnabled();
  expect((await stats()).turns).toBe(0);
  await drop();
  await expect.poll(async()=> (await stats()).connections).toBe(2);
  await expect(status).toHaveText('Ready');
  await expect(message).toHaveValue('Read my private email inbox');
  await expect(send).toBeEnabled();
  expect((await stats()).turns).toBe(0);
  await send.click();
  await expect(panel.getByRole('log')).toContainText('Fixture response.');
  expect((await stats()).turns).toBe(1);
  await message.fill('What about those?');
  await drop();
  const reconnect=panel.getByRole('button',{name:'Reconnect',exact:true});
  await expect(reconnect).toBeVisible();
  await expect(send).toBeDisabled();
  await expect(message).toHaveValue('What about those?');
  await reconnect.click();
  await expect(status).toContainText('Conversation context interrupted');
  expect((await stats()).turns).toBe(1);
  await send.click();
  await expect(panel.getByRole('log')).toContainText('Fixture response.');
  await panel.getByRole('button',{name:'New chat',exact:true}).click();
  await expect(status).toHaveText('Ready');
  await message.fill('Read my private email inbox');
  await expect(send).toBeEnabled();
  await send.click();
  await expect(panel.getByRole('log')).toContainText('Fixture response.');
  expect((await stats()).turns).toBe(3);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
