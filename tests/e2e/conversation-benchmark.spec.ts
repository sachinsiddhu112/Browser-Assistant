import {test,expect,chromium,type BrowserContext,type Page,type Worker} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {installConversationFixture} from './conversation-fixture';
import type {ClientEvent,ToolCall,ToolResult} from '../../packages/shared/src/conversation';

import {exact,alternate} from './benchmark-commands';
import {startBenchmarkSites,today,reactPoints,prompt,mediaId} from './benchmark-site-fixture';
let fixture:Awaited<ReturnType<typeof startBenchmarkSites>>;
test.beforeAll(async()=>{fixture=await startBenchmarkSites()});
test.afterAll(async()=>fixture?.close());
type Peer=Awaited<ReturnType<typeof installConversationFixture>>;
async function submit(panel:Page,site:Page,text:string){
 await panel.getByRole('textbox',{name:'Message'}).fill(text);
 await site.bringToFront();await panel.evaluate(()=>document.querySelector<HTMLFormElement>('form.composer')?.requestSubmit());
}
const awaitPage=async(context:BrowserContext,url:string)=>{
 await expect.poll(()=>context.pages().some(p=>p.url()===url),{message:'Expected exact destination '+url,timeout:10000}).toBe(true);
 return context.pages().find(p=>p.url()===url)!;
};
async function openBenchmark(){
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-conversation-ba-')),extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension,...fixture.args]});
 const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
 const site=await context.newPage();await site.goto('https://example.com/start');
 const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
 const peer=await installConversationFixture(worker);
 await expect(panel.getByRole('status',{name:'Conversation status'})).toHaveText('Ready');
 return {context,worker,site,panel,peer,close:async()=>{await context.close();await rm(dir,{recursive:true,force:true})}};
}
function driver(panel:Page,site:Page,peer:Peer){
 let n=0,seq=0;let id='';
 return {
  turn:async(message:string,page=site)=>{
   await submit(panel,page,message);n++;
   await expect.poll(async()=>(await peer.events()).filter(e=>e.type==='turn').length,{timeout:10000}).toBe(n);
   const events=(await peer.events()).filter((e):e is Extract<ClientEvent,{type:'turn'}>=>e.type==='turn');
   expect(events[n-1].text).toBe(message);id=events[n-1].id;return events[n-1];
  },
  tool:async(name:ToolCall['name'],args:unknown,review=false,expected:ToolResult['status']='ok')=>{
   const call={id:'benchmark-'+(++seq),name,args};
   await peer.send({type:'tool',id,call});
   if(review){
    const reviewRegion=panel.getByRole('region',{name:'Browser action review'});
    await expect.poll(async()=>await reviewRegion.isVisible()||(await peer.events()).some(e=>e.type==='result'&&e.result.id===call.id),{timeout:15000}).toBe(true);
    if(await reviewRegion.isVisible()){
     expect(['undo_tab_change','draft_prompt','submit_prompt']).toContain(name);
     await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click());
    }
   }
   await expect.poll(async()=>(await peer.events()).some(e=>e.type==='result'&&e.result.id===call.id),{timeout:18000}).toBe(true);
   const result=(await peer.events()).filter((e):e is Extract<ClientEvent,{type:'result'}>=>e.type==='result').find(e=>e.result.id===call.id)!.result;
   expect(result.status,result.observation.text).toBe(expected);return result.observation.text;
  },
  done:async(text:string)=>{await peer.send({type:'done',id,text});await expect(panel.locator('.conversation-message.assistant .conversation-formatted').last()).toContainText(text,{useInnerText:true})}
 };
}
for(const alternateWording of [false,true])for(let i=0;i<exact.length;i++){
 const caseId='BA-'+String(i+1).padStart(2,'0');
 test(caseId+' conversational '+(alternateWording?'alternate wording':'original wording')+' plus follow-up',async({},testInfo)=>{
  const {context,worker,site,panel,peer,close}=await openBenchmark();
  try{
   const workflowStarted=performance.now();
   const d=driver(panel,site,peer),goal=(alternateWording?alternate:exact)[i];
   const initial=await worker.evaluate(async()=> (await chrome.tabs.query({})).length);
   const tabId=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.com/start'}))[0].id!);
   let added=0;
   if(i===5){
    await d.turn(goal);
    await d.tool('navigate',{url:'https://mail.google.com/mail/u/0/#inbox',newTab:true,background:true},true);added=1;
    const inbox=await awaitPage(context,'https://mail.google.com/mail/u/0/#inbox');
    const first=await d.tool('observe',{});expect(first).toContain('Alpha Labs');
    const mailbox=JSON.parse(first);const older=mailbox.elements.find((e:any)=>e.name==='Older');
    await d.tool('click',{ref:older.ref,snapshot:mailbox.snapshot});
    expect(await d.tool('observe',{})).toContain('Beta Corp');
    await d.done('Alpha Labs and Beta Corp application receipts.');
    await d.turn('Read 1 email in my inbox',inbox);
    expect(await d.tool('observe',{})).toContain('Beta Corp');
    await d.done('Beta Corp application receipt.');
    expect(await peer.connections()).toBe(1);
   }else{
    await d.turn(goal);
    if(i===0){
     await d.tool('tab_action',{operation:'open'},true);added=1;
     const tabs=await worker.evaluate(async()=>chrome.tabs.query({}));
     expect(tabs.filter(t=>t.active)).toHaveLength(1);
     expect(tabs.find(t=>t.active)?.id).not.toBe(tabId);
     await d.done('Created one blank tab.');
     await d.turn('Is the source tab still open?');
     expect(await d.tool('tabs',{})).toContain('example.com');
     await d.done('The original tab is still open.');
    }else if(i===1){
     await d.tool('navigate',{url:'https://github.com/'},true);
     await expect(site).toHaveURL('https://github.com/');
     await d.done('GitHub opened in the original tab.');
     await d.turn('Take me back to where I was.');
     await d.tool('return_to_previous',{},true);await expect(site).toHaveURL('https://example.com/start');await d.done('Returned to the starting page.');
    }else if(i===2){
     await worker.evaluate(async id=>{await chrome.tabs.setZoom(id,1.25);await chrome.tabs.update(id,{muted:false})},tabId);
     await d.tool('tab_action',{operation:'mute'},true);
     await d.tool('tab_action',{operation:'zoom_in'},true);
     expect(await worker.evaluate(async id=>[(await chrome.tabs.get(id)).mutedInfo?.muted,await chrome.tabs.getZoom(id)],tabId)).toEqual([true,1.5]);
     await d.done('Muted and zoomed once.');
     await d.turn('Undo both of the changes you just made.');
     await d.tool('undo_tab_change',{scope:'turn'},true);
     expect(await worker.evaluate(async id=>[(await chrome.tabs.get(id)).mutedInfo?.muted,await chrome.tabs.getZoom(id)],tabId)).toEqual([false,1.25]);await d.done('Original audio and zoom restored.');
    }else if(i===3){
     await d.tool('search',{provider:'google',query:'Agents-Kart',placement:'new'},true);added=1;
     const page=await awaitPage(context,'https://www.google.com/search?q=Agents-Kart');
     await d.done('Search opened in one new tab.');
     await d.turn('Show the first three results.',page);
     const evidence=JSON.parse(await d.tool('list_items',{count:3}));expect(evidence.items.map((x:any)=>x.position)).toEqual([1,2,3]);
     await d.done('Listed three observed results.');
    }else if(i===4){
     await d.tool('search',{provider:'youtube',query:'JavaScript event loop',placement:'new'},true);added=1;
     const evidence=JSON.parse(await d.tool('list_items',{count:1}));expect(evidence.items[0].url).toBe('https://www.youtube.com/watch?v='+mediaId);
     await d.tool('open_item',{collection:evidence.collection,position:1},true);
     const page=await awaitPage(context,'https://www.youtube.com/watch?v='+mediaId);
     expect(await d.tool('media',{operation:'play'},true)).toContain('Playback progress verified');
     await d.done('The first video is playing.');
     await d.turn('Pause it now.',page);await d.tool('media',{operation:'pause'},true);
     expect(await page.locator('video').evaluate((v:HTMLVideoElement)=>v.paused)).toBe(true);await d.done('Video paused.');
    }else if(i===6){
     await d.tool('navigate',{url:'https://chatgpt.com/',newTab:true,background:false},true);added=1;
     const page=await awaitPage(context,'https://chatgpt.com/');
     await d.tool('draft_prompt',{text:prompt},true);
     expect(await page.locator('#prompt-textarea').innerText()).toBe(prompt);
     await d.tool('submit_prompt',{},true);
     const proof=await d.tool('verify_response',{});expect(proof).toContain('fresh associated completed response verified');
     expect(await page.evaluate(()=> (window as any).sends)).toBe(1);
     expect((await page.locator('[data-message-author-role=assistant]').innerText()).length).toBeLessThan(280);
     await d.done('The requested response was generated.');
     await d.turn('Did it actually answer? Check without sending again.',page);await d.tool('verify_response',{});
     expect(await page.evaluate(()=> (window as any).sends)).toBe(1);await d.done('Verified the existing response without sending again.');
    }else if(i===7){
     await d.tool('search',{provider:'google',query:'NestJS documentation',placement:'new'},true);added=1;
     const evidence=JSON.parse(await d.tool('list_items',{count:3}));expect(evidence.items.map((x:any)=>x.position)).toEqual([1,2,3]);
     const search=await awaitPage(context,'https://www.google.com/search?q=NestJS%20documentation');
     await d.tool('open_item',{collection:evidence.collection,position:2},true);
     await expect(search).toHaveURL('https://example.org/second');await d.done('Listed three results and opened the exact second result.');
     await d.turn('Go back to that list.',search);await d.tool('return_to_previous',{},true);
     await expect(search).toHaveURL('https://www.google.com/search?q=NestJS%20documentation');await d.done('Returned to the results.');
    }else if(i===8){
     await d.tool('search',{provider:'google',query:'React official documentation',placement:'new'},true);added=1;
     const evidence=JSON.parse(await d.tool('list_items',{count:2}));expect(evidence.items[1].url).toContain('react.dev');
     await d.tool('open_item',{collection:evidence.collection,position:2},true);
     const page=await awaitPage(context,'https://react.dev/reference/react/useEffect');
     const proof=await d.tool('read_section',{heading:'useEffect'});
     for(const point of reactPoints)expect(proof).toContain(point);
     expect(proof).not.toContain('Irrelevant paragraph');
     await d.done(reactPoints.map((point,index)=>(index+1)+'. '+point).join('\n'));
     await d.turn('What does that section say about cleanup?',page);expect(await d.tool('read_section',{heading:'useEffect'})).toContain('Return optional cleanup.');
     await d.done('Return optional cleanup.');
    }else if(i===9){
     await d.tool('search',{provider:'github',query:'NestJS',placement:'new'},true);added=1;
     const proof=JSON.parse(await d.tool('repositories',{}));expect(proof.items.map((x:any)=>x.stars)).toEqual([12345,9600,2300]);expect(proof.items[0].description).toBe('Server-side framework.');
     await d.tool('open_item',{collection:proof.collection,position:1},true);
     const page=await awaitPage(context,'https://github.com/nestjs/nest');
     await d.done('Compared three repositories and opened nestjs/nest.');
     await d.turn('Return to the search results.',page);await d.tool('return_to_previous',{},true);
     await expect(page).toHaveURL('https://github.com/search?type=repositories&q=NestJS%20is%3Apublic');await d.done('Returned to the verified results.');
    }
   }
   expect(await worker.evaluate(async()=> (await chrome.tabs.query({})).length)).toBe(initial+added);
   if(i!==1)await expect(site).toHaveURL('https://example.com/start');
   const metric={caseId,wording:alternateWording?'alternate':'original',mode:'mocked_chromium',followup:true,tabsCreated:added,verifiedWorkflowMs:Math.round(performance.now()-workflowStarted)};
   console.log('CONTROLLED_BENCHMARK_SAMPLE '+JSON.stringify(metric));
   await testInfo.attach('benchmark-metadata',{body:JSON.stringify(metric),contentType:'application/json'});
  }finally{await close()}
 });
}

test('retained result identity survives reordering without substituting another item and generic catalog returns unique exact price',async()=>{
 const {context,site,panel,peer,close}=await openBenchmark();
 try{
  const d=driver(panel,site,peer);
  await d.turn('Search for NestJS documentation and show three results.');
  await d.tool('search',{provider:'google',query:'NestJS documentation',placement:'current'},true);
  const list=JSON.parse(await d.tool('list_items',{count:3}));await d.done('Three results observed.');
  await site.evaluate(()=>{const main=document.querySelector('main')!;main.append(main.firstElementChild!)});
  await d.turn('Open the second result you showed.');
  expect(await d.tool('open_item',{collection:list.collection,position:2})).toMatch(/destination/i);
  await d.done('The order changed; no item opened.');
  await expect(site).toHaveURL('https://example.org/second');await d.done('Opened the previously displayed second item.');
  await context.route('https://example.org/catalog',r=>r.fulfill({contentType:'text/html',body:'<main><ul><li><a href="/a">Alpha</a><span itemprop="price">USD 30.00</span></li><li><a href="/b">Beta</a><span itemprop="price">USD 10.00</span></li></ul></main>'}));
  await site.goto('https://example.org/catalog');
  await d.turn('Which product has the lowest visible price?');
  const rank=JSON.parse(await d.tool('rank_catalog',{metric:'lowest_price'}));expect(rank.items[0].title).toBe('Beta');expect(rank.value).toBe(1000);await d.done('Beta is the cheapest visible product.');
 }finally{await close()}
});

test('slow public navigation commits once and can return to the exact source',async()=>{
 const {context,site,panel,peer,close}=await openBenchmark();
 try{
  const initialCount=context.pages().length;
  const d=driver(panel,site,peer);
  await d.turn('Open the slow guide in this tab.');
  await d.tool('navigate',{url:'https://example.org/slow-navigation'},true);
  await expect(site).toHaveURL('https://example.org/slow-navigation');
  await expect(site.getByRole('heading',{name:'Slow verified destination'})).toBeVisible();
  await d.done('The slow guide was verified.');
  await d.turn('Go back to the previous page.');
  await d.tool('return_to_previous',{},true);
  await expect(site).toHaveURL('https://example.com/start');
  await d.done('Returned to the exact source.');
  expect(context.pages().length).toBe(initialCount);
 }finally{await close()}
});

test('interrupted read resumes through cloud with checkpoint and fresh browser evidence',async()=>{
 const {worker,site,panel,peer,close}=await openBenchmark();
 try{
  const d=driver(panel,site,peer);
  await d.turn('Observe this page and tell me its heading.');
  await d.tool('observe',{});
  // Disconnect after the verified read but before the provider's final answer.
  await worker.evaluate(()=> (globalThis as any).conversationFixture.socket.close());
  await expect(panel.getByRole('status',{name:'Conversation status'})).toContainText('Connection interrupted');
  await submit(panel,site,'Resume the interrupted read');
  await expect.poll(async()=> (await peer.events()).filter(e=>e.type==='turn').length).toBe(2);
  const resumed=(await peer.events()).filter((e):e is Extract<ClientEvent,{type:'turn'}>=>e.type==='turn')[1];
  expect(resumed.text).toBe('Observe this page and tell me its heading.');
  expect(resumed.context?.text).toContain('Local checkpoint evidence');
  await peer.send({type:'tool',id:resumed.id,call:{id:'fresh-observe',name:'observe',args:{}}});
  await expect.poll(async()=> (await peer.events()).some(e=>e.type==='result'&&e.result.id==='fresh-observe'&&e.result.status==='ok')).toBe(true);
  await peer.send({type:'done',id:resumed.id,text:'Verified heading after resuming.'});
  await expect(panel.getByRole('log')).toContainText('Verified heading after resuming.');
  expect(await peer.connections()).toBe(2);
  await expect(site).toHaveURL('https://example.com/start');
 }finally{await close()}
});

test('virtualized collection retains exact position and navigates only an observed adjacent catalog page',async()=>{
 const {context,site,panel,peer,close}=await openBenchmark();
 try{
  await context.route('https://example.org/virtual',r=>r.fulfill({contentType:'text/html',body:'<main><ol aria-label="Products" style="height:130px;overflow-y:auto;border:1px solid black">'+[1,2,3,4,5].map(i=>'<li aria-posinset="'+i+'" aria-setsize="5" style="height:70px"><a href="/product'+i+'">Product '+i+'</a></li>').join('')+'</ol></main>'}));
  await site.goto('https://example.org/virtual');
  const d=driver(panel,site,peer);await d.turn('Show the first four products in this list.');
  const list=JSON.parse(await d.tool('list_items',{count:4}));expect(list.items.map((x:any)=>x.position)).toEqual([1,2,3,4]);
  await d.done('Four ranked products observed.');
  await d.turn('Go to the first one from that list.');
  await d.tool('open_item',{collection:list.collection,position:1},true);
  await expect(site).toHaveURL('https://example.org/product1');await d.done('Opened the exact first product.');
  await context.route('https://example.org/paged**',r=>{const second=r.request().url().endsWith('/page/2');return r.fulfill({contentType:'text/html',body:'<main><ul aria-label="Products"><li><a href="/'+(second?'beta':'alpha')+'">'+(second?'Beta':'Alpha')+'</a></li></ul><nav aria-label="Pagination">'+(second?'<a rel="prev" href="/paged">Previous</a>':'<a rel="next" href="/paged/page/2">Next</a>')+'</nav></main>'})});
  await site.goto('https://example.org/paged');
  await d.turn('Go to the next catalog page.');
  expect(await d.tool('next_catalog_page',{},true)).toContain('Adjacent catalog page verified');
  await expect(site).toHaveURL('https://example.org/paged/page/2');await d.done('Adjacent page verified.');
 }finally{await close()}
});

test('allowed Gmail receipt opens exact thread and reads via cloud tool loop',async()=>{
 const {context,site,panel,peer,close}=await openBenchmark();
 try{
  const url='https://mail.google.com/mail/u/0/#inbox',thread=url+'/ambiguous0001';
  const body='<main><h2 class="hP">Application confirmation</h2><article data-message-id="m1"><time datetime="'+today()+'">Today</time><div class="a3s aiL"><p>Your job application to <strong>Gamma Works</strong> was successfully submitted.</p></div></article></main>';
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><table><tr class="zA zE"><td><a href="#inbox/ambiguous0001"><span class="bog">Application confirmation</span></a><span class="y2">Thank you for your application.</span><span class="xW"><time datetime="'+today()+'">Today</time></span></td></tr></table></main><script>document.querySelector("a").onclick=()=>setTimeout(()=>document.querySelector("main").outerHTML='+JSON.stringify(body)+',50)</script>'}));
  await site.goto(url);
  const d=driver(panel,site,peer);await d.turn('Review one ambiguous Gmail application confirmation');
  const observation=JSON.parse(await d.tool('observe',{}));
  const link=observation.elements.find((e:any)=>e.name==='Application confirmation');
  await d.tool('click',{ref:link.ref,snapshot:observation.snapshot});
  await expect(site).toHaveURL(thread);
  await expect.poll(async()=>site.locator('main').innerText()).toContain('Gamma Works');
  expect(await d.tool('observe',{})).toContain('Gamma Works');
  await d.done('Gamma Works application confirmation.');
  expect(await peer.connections()).toBe(1);
 }finally{await close()}
});

test('cloud connection failure never invokes an on-device model or dispatches a browser operation',async()=>{
 const {worker,site,panel,peer,close}=await openBenchmark();
 try{
  await worker.evaluate(()=>{
   Object.defineProperty(globalThis,'WebSocket',{configurable:true,value:class{constructor(){throw Error('Fixture cloud unavailable')}}});
   let step=0;
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=>'available',create:async()=>({prompt:async()=>JSON.stringify(step++===0?{type:'tool',call:{id:'local-mute',name:'tab_action',args:{operation:'mute'}}}:{type:'answer',text:'On-device mute verified.'}),destroy(){}})}});
  });
  await submit(panel,site,'Could you mute this tab?');
  await expect(panel.getByRole('log')).toContainText('Fixture cloud unavailable',{timeout:10000});
  await expect(panel.getByRole('region',{name:'Browser action review'})).not.toBeVisible();
  expect(await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.com/start'}))[0].mutedInfo?.muted)).toBe(false);
  expect(await peer.connections()).toBe(0);
 }finally{await close()}
});

test('redirected background X task continues through Notifications and Chat without another approval',async()=>{
 const {context,worker,site,panel,peer,close}=await openBenchmark();
 try{
  const foreground=await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://example.com/start'}))[0].id);
  const d=driver(panel,site,peer);
  await d.turn('Open X in a new background tab and go to notifications');
  await d.tool('navigate',{url:'https://x.com/',newTab:true,background:true});
  const background=await awaitPage(context,'https://x.com/home');
  const snapshot=JSON.parse((await d.tool('observe',{})).split('\nAccessibility tree')[0]);
  const notifications=snapshot.elements.find((e:any)=>e.name==='Notifications');
  await d.tool('click',{ref:notifications.ref,snapshot:snapshot.snapshot});
  await expect(background).toHaveURL('https://x.com/notifications');
  await d.done('Notifications opened.');
  await d.turn('Read top 5 notifications and tell me what they are about');
  expect(await d.tool('observe',{})).toContain('PRIVATE FIXTURE BODY');
  await d.done('The notifications are visible.');
  await d.turn('Open Chat in it');
  const second=JSON.parse((await d.tool('observe',{})).split('\nAccessibility tree')[0]);
  expect(second.body).toContain('PRIVATE FIXTURE BODY');
  const chat=second.elements.find((e:any)=>e.name==='Chat');
  await d.tool('click',{ref:chat.ref,snapshot:second.snapshot});
  await expect(background).toHaveURL('https://x.com/messages');
  expect(await worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].id)).toBe(foreground);
  await d.done('Chat opened.');
  await expect(panel.getByRole('region',{name:'Browser action review'})).not.toBeVisible();
 }finally{await close()}
});

test('verified latest channel upload uses the exact video identity and verifies playback',async()=>{
 const {context,site,panel,peer,close}=await openBenchmark();
 try{
  const d=driver(panel,site,peer);
  await d.turn('Open YouTube in a new tab and play the latest video from upGrad');
  await d.tool('navigate',{url:'https://www.youtube.com/@upgrad/videos',newTab:true});
  const proof=JSON.parse(await d.tool('youtube_latest',{channel:'upGrad'}));
  expect(proof.items[0].url).toBe('https://www.youtube.com/watch?v='+mediaId);
  await d.tool('open_item',{collection:proof.collection,position:1});
  const video=await awaitPage(context,'https://www.youtube.com/watch?v='+mediaId);
  expect(await d.tool('media',{operation:'play'})).toContain('Playback progress verified');
  await expect(video.locator('video')).toHaveJSProperty('paused',false);
  await d.done('Latest upGrad upload playing.');
 }finally{await close()}
});

test('opted-in private notification read sends the selected background screenshot to the cloud and honors website blocking',async()=>{
 const {context,worker,site,panel,peer,close}=await openBenchmark();
 try{
  const d=driver(panel,site,peer);
  await d.turn('Open X in a new background tab and go to notifications');
  await d.tool('navigate',{url:'https://x.com/',newTab:true,background:true});
  const background=await awaitPage(context,'https://x.com/home');
  const snapshot=JSON.parse(await d.tool('observe',{}));
  const notification=snapshot.elements.find((e:any)=>e.name==='Notifications');
  await d.tool('click',{ref:notification.ref,snapshot:snapshot.snapshot});
  await expect(background).toHaveURL('https://x.com/notifications');
  await d.done('Notifications opened.');
  // Synthetic content only. Ensure the actual Chrome viewport has a clear feed.
  await background.locator('main').evaluate(el=>{(el as HTMLElement).style.minHeight='300px';(el as HTMLElement).style.background='#09c'});
  await worker.evaluate(async()=>chrome.storage.local.set({'assistant.conversationPageContext':true,'assistant.conversationVisionContext':true}));
  const read=await d.turn('Tell me which notifications are unread');
  expect(read.mode).toBeUndefined();expect(read.context?.private).toBeUndefined();
  expect(read.context?.text).toContain('Fixture Alex liked your post');
  expect(read.context?.image).toBeUndefined();
  await d.tool('capture',{});
  const captured=(await peer.events()).filter(e=>e.type==='result').at(-1);
  expect(captured?.type==='result'&&captured.result.observation.image).toMatch(/^data:image\/jpeg;base64,/);
  const backgroundId=await worker.evaluate(async()=>(await chrome.tabs.query({url:'https://x.com/notifications'}))[0].id!);
  expect(await worker.evaluate(async id=>(await chrome.tabs.get(id)).active,backgroundId)).toBe(false);
  await expect(panel.getByRole('region',{name:'Browser action review'})).not.toBeVisible();
  await d.done('Fixture Alex is unread; Fixture Sam has unknown unread status.');
  await d.turn('Go to chats and tell me unread messages');
  const nav=JSON.parse(await d.tool('observe',{}));
  const chat=nav.elements.find((e:any)=>e.name==='Chat');
  await d.tool('click',{ref:chat.ref,snapshot:nav.snapshot});
  await expect(background).toHaveURL('https://x.com/messages');
  const chats=JSON.parse(await d.tool('observe',{}));
  const boardy=chats.elements.find((e:any)=>e.name==='Boardy');
  expect(boardy).toBeTruthy();
  await d.done('Boardy is visible in the conversation list.');
  await d.turn('Open Boardy chat thread and read the latest messages');
  const threadList=JSON.parse(await d.tool('observe',{}));
  const target=threadList.elements.find((e:any)=>e.name==='Boardy');
  await d.tool('click',{ref:target.ref,snapshot:threadList.snapshot});
  await expect(background).toHaveURL('https://x.com/messages/boardy');
  expect(await d.tool('observe',{})).toContain('Fixture Boardy message');
  await d.done('Fixture Boardy message is visible.');
  await worker.evaluate(async()=>chrome.storage.local.set({'assistant.blockedOrigins':['https://x.com/messages']}));
  const blocked=await d.turn('Read this chat');
  expect(blocked.context).toBeUndefined();
  await d.tool('observe',{},false,'error');
  await d.done('This chat path is blocked.');
 }finally{await close()}
});

test('generic catalog batch reads six item prices, features and add-ons in the source background tab workflow',async()=>{
 const {context,worker,site,panel,peer,close}=await openBenchmark();
 try{
  const d=driver(panel,site,peer);
  await d.turn('Open https://example.org/catalog in a new background tab and collect all agents pricing, features and add-ons');
  await d.tool('navigate',{url:'https://example.org/catalog',newTab:true,background:true});
  const source=await awaitPage(context,'https://example.org/catalog');
  const page=JSON.parse(await d.tool('read_page',{}));
  expect(page.links).toHaveLength(6);
  const batch=JSON.parse(await d.tool('inspect_links',{snapshot:page.snapshot,urls:page.links.map((l:any)=>l.url)}));
  expect(batch.pages).toHaveLength(6);
  for(let i=0;i<6;i++)expect(batch.pages[i]).toMatchObject({status:'ok',text:expect.stringContaining('Monthly price: $'+((i+1)*10))});
  expect(batch.pages.every((p:any)=>p.text.includes('Features')&&p.text.includes('Add-ons'))).toBe(true);
  await expect(source).toHaveURL('https://example.org/catalog');
  expect(await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.org/catalog/item-*'})).length)).toBe(0);
  await d.done('Collected six agent plans.');
 }finally{await close()}
});

test('fresh screenshot coordinates dispatch trusted native browser input and verify changed state',async()=>{
 const {context,worker,site,panel,peer,close}=await openBenchmark();
 try{
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.conversationVisionContext':true}));
  const d=driver(panel,site,peer);await d.turn('Open https://example.org/visual in a new background tab and open details');
  await d.tool('navigate',{url:'https://example.org/visual',newTab:true,background:true});
  const target=await awaitPage(context,'https://example.org/visual');
  const captured=await d.tool('capture',{});
  const projection=JSON.parse(captured.split('\nAccessibility tree')[0]);
  const button=projection.elements.find((e:any)=>e.name==='Open details');
  const x=Math.round(button.rect.x+button.rect.width/2),y=Math.round(button.rect.y+button.rect.height/2);
  await d.tool('pointer',{snapshot:projection.snapshot,x,y,purpose:'navigate'});
  await expect(target.locator('h1')).toHaveText('Details opened');
  expect(await target.evaluate(()=>Boolean((window as any).trusted))).toBe(true);
  await d.done('Details opened.');
 }finally{await close()}
});
