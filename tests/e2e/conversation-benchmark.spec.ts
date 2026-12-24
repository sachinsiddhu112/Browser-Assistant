import {test,expect,chromium,type BrowserContext,type Page,type Worker} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash,createPublicKey} from 'node:crypto';
import {createServer} from 'node:https';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {installConversationFixture} from './conversation-fixture';
import {TEST_VIDEO} from './benchmark-video';
import type {ClientEvent,ToolCall,ToolResult} from '../../packages/shared/src/conversation';

const exact=[
 'Open a new tab.',
 'Open GitHub in the current tab.',
 'Mute this tab and zoom in once.',
 'Open a new tab and search Google for Agents-Kart.',
 'Open YouTube in a new tab, search for JavaScript event loop, and play the first video.',
 "Open Gmail in a new tab, check today's job application confirmation emails, and list the company names.",
 'Open ChatGPT in a new tab, type a prompt asking it to write a morning post for X under 280 characters, submit it, and verify that a response is generated.',
 'Open Google in a new tab, search for NestJS documentation, list the first three results, and open the second result.',
 'Open a new tab, search for React official documentation, open the official website, find the section about useEffect, and summarize it in five points.',
 'Open GitHub in a new tab, search for NestJS repositories, identify three repositories with the most stars among the results, compare their descriptions, and open the repository with the highest star count.',
];
const alternate=[
 'Could you make another blank tab for me?',
 'Take me to GitHub without opening another tab.',
 'Can you silence this page and increase its zoom by one level?',
 'Find Agents-Kart on Google in a separate tab.',
 'In another tab on YouTube, look up JavaScript event loop and start the top result.',
 "Go to Gmail in a separate tab and find today's job application confirmations and list the company names.",
 'In a fresh ChatGPT tab, ask it for a morning X post shorter than 280 characters; send the request and check it answered.',
 'Search Google in another tab for NestJS documentation, show results one through three, then visit number two.',
 'Find the official React docs in a fresh tab, go to the useEffect section and give me five key points.',
 'Look for NestJS repos on GitHub in another tab; compare descriptions of the three highest exact star counts and visit the winner.',
];
const hosts=['example.com','example.org','www.google.com','www.youtube.com','github.com','mail.google.com','chatgpt.com','react.dev'];
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const mailRow=(id:string,subject:string,date:string)=>'<tr class="zA" data-thread-id="'+id+'"><td><span class="bog">'+subject+'</span><span class="xW"><time datetime="'+date+'">Date</time></span></td></tr>';
const repoCard=(name:string,stars:number,description:string)=>'<div data-testid="results-list-item"><a href="/'+name+'">'+name+'</a><p data-testid="repository-description">'+description+'</p><a href="/'+name+'/stargazers">'+stars+'</a></div>';
const reactPoints=['Synchronize with external systems.','Declare dependencies.','Return optional cleanup.','Effects run after commit.','Avoid unnecessary effects.'];
const prompt='Write a morning post for X under 280 characters';
const mediaId='abcdefghijk';
let fixture:{args:string[];close:()=>Promise<void>};
test.beforeAll(async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-ba-tls-'));
 const key=resolve(dir,'key.pem'),cert=resolve(dir,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=example.com','-addext','subjectAltName='+hosts.map(h=>'DNS:'+h).join(','),'-days','1','-keyout',key,'-out',cert],{stdio:'ignore'});
 const certificate=await readFile(cert),pin=createHash('sha256').update(createPublicKey(certificate).export({type:'spki',format:'der'})).digest('base64');
 const server=createServer({key:await readFile(key),cert:certificate},(req,res)=>{
  const host=(req.headers.host??'').split(':')[0],u=new URL(req.url??'/','https://'+host);
  const page=(body:string)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end('<!doctype html><title>BA fixture</title>'+body)};
  if(host==='www.youtube.com'&&u.pathname==='/fixture.webm'){const bytes=Buffer.from(TEST_VIDEO,'base64');res.writeHead(200,{'Content-Type':'video/webm','Content-Length':bytes.length});res.end(bytes);return}
  if(host==='www.youtube.com'&&u.pathname==='/results')return page('<main><ytd-video-renderer><a id="video-title" href="/watch?v='+mediaId+'">Event loop video</a></ytd-video-renderer><ytd-video-renderer><a id="video-title" href="/watch?v=lmnopqrstuv">Other video</a></ytd-video-renderer></main>');
  if(host==='www.youtube.com'&&u.pathname==='/watch')return page('<main><div id="movie_player"><video autoplay muted loop playsinline src="/fixture.webm"></video></div></main>');
  if(host==='www.google.com'&&u.pathname==='/search'){
   const query=u.searchParams.get('q');
   if(query==='React official documentation')return page('<main><a href="https://example.org/react-lookalike"><h3>Unofficial React documentation</h3></a><a href="https://react.dev/reference/react/useEffect"><h3>React official documentation</h3></a></main>');
   return page('<main><a href="https://example.org/first"><h3>First result</h3></a><a href="https://example.org/second"><h3>Second result</h3></a><a href="https://example.org/third"><h3>Third result</h3></a></main>');
  }
  if(host==='react.dev')return page('<main><h1>React documentation</h1><h2>useEffect</h2>'+reactPoints.map(x=>'<p>'+x+'</p>').join('')+'<h2>Other Hook</h2><p>Irrelevant paragraph.</p></main>');
  if(host==='github.com'&&u.pathname==='/search')return page('<main><div data-testid="results-list">'+repoCard('other/third',2300,'Alternative framework.')+repoCard('nestjs/nest',12345,'Server-side framework.')+repoCard('example/router',9600,'Route integration library.')+repoCard('tests/fourth',100,'Fourth item.')+'</div></main>');
  if(host==='chatgpt.com')return page('<main><div id="turns"></div><form onsubmit="event.preventDefault();const e=document.querySelector(\'#prompt-textarea\');const v=e.innerText;window.sends=(window.sends||0)+1;const u=document.createElement(\'div\');u.dataset.messageAuthorRole=\'user\';u.textContent=v;document.querySelector(\'#turns\').append(u);e.innerText=\'\';const a=document.createElement(\'div\');a.dataset.messageAuthorRole=\'assistant\';a.dataset.messageStatus=\'complete\';a.textContent=\'Good morning, X! Have a wonderful day!\';document.querySelector(\'#turns\').append(a)"><div id="prompt-textarea" contenteditable="true" role="textbox" aria-label="Message prompt" style="min-height:36px;border:1px solid black"></div><button type="submit" aria-label="Send">Send</button></form></main>');
  if(host==='mail.google.com')return page('<main><div class="Dj" id="range">1–3 of 5</div><table id="rows">'+mailRow('a001','Application received: Alpha Labs',today())+mailRow('a002','Application received: Alpha Labs',today())+mailRow('a003','Application received: Old Company','2020-01-01')+'</table><button id="older" title="Older" onclick="document.querySelector(\'#range\').textContent=\'4–5 of 5\';document.querySelector(\'#rows\').innerHTML='+JSON.stringify(mailRow('a004','Application received: Beta Corp',today())+mailRow('a005','Interview invitation','2020-01-01')).replace(/"/g,'&quot;')+';this.remove();location.hash=\'inbox/p2\'">Older</button></main>');
  return page('<main><h1>'+host+u.pathname+'</h1><p>Fixture public content.</p></main>');
 });
 await new Promise<void>((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',()=>ok())});
 const port=(server.address() as AddressInfo).port;
 fixture={args:['--host-resolver-rules='+hosts.map(h=>'MAP '+h+' 127.0.0.1:'+port).join(', ')+', MAP * ~NOTFOUND','--no-proxy-server','--ignore-certificate-errors-spki-list='+pin],close:async()=>{server.closeAllConnections();await new Promise<void>(ok=>server.close(()=>ok()));await rm(dir,{recursive:true,force:true})}};
});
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
   if(review){await expect(panel.getByRole('region',{name:'Browser action review'})).toBeVisible({timeout:15000});await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click())}
   await expect.poll(async()=>(await peer.events()).some(e=>e.type==='result'&&e.result.id===call.id),{timeout:18000}).toBe(true);
   const result=(await peer.events()).filter((e):e is Extract<ClientEvent,{type:'result'}>=>e.type==='result').find(e=>e.result.id===call.id)!.result;
   expect(result.status,result.observation.text).toBe(expected);return result.observation.text;
  },
  done:async(text:string)=>{await peer.send({type:'done',id,text});await expect(panel.getByRole('log')).toContainText(text)}
 };
}
for(const alternateWording of [false,true])for(let i=0;i<exact.length;i++){
 const caseId='BA-'+String(i+1).padStart(2,'0');
 test(caseId+' conversational '+(alternateWording?'alternate wording':'original wording')+' plus follow-up',async({},testInfo)=>{
  const {context,worker,site,panel,peer,close}=await openBenchmark();
  try{
   const d=driver(panel,site,peer),goal=(alternateWording?alternate:exact)[i];
   const initial=await worker.evaluate(async()=> (await chrome.tabs.query({})).length);
   const tabId=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.com/start'}))[0].id!);
   let added=0;
   if(i===5){
    await submit(panel,site,goal);
    await expect(panel.getByRole('heading',{name:'Open website locally'})).toBeVisible();
    await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click());
    await expect(panel.getByRole('heading',{name:'Read the next Gmail application page'})).toBeVisible({timeout:16000});
    await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click());
    await expect(panel.getByRole('log')).toContainText('Alpha Labs, Beta Corp',{timeout:16000});
    await expect(panel.getByRole('log')).not.toContainText('Old Company');
    await expect(panel.getByRole('log')).toContainText('2 page(s)');
    await expect(panel.getByRole('textbox',{name:'Message'})).toBeEnabled();
    await submit(panel,site,'Read 1 email in my inbox');
    await expect(panel.getByRole('log')).toContainText('Local Gmail previews');
    expect(await peer.connections()).toBe(0);added=1;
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
   await testInfo.attach('benchmark-metadata',{body:JSON.stringify({caseId,wording:alternateWording?'alternate':'original',mode:'mocked_chromium',followup:true,tabsCreated:added}),contentType:'application/json'});
  }finally{await close()}
 });
}

test('retained result identity refuses reordered rank and generic catalog returns a unique exact price',async()=>{
 const {context,site,panel,peer,close}=await openBenchmark();
 try{
  const d=driver(panel,site,peer);
  await d.turn('Search for NestJS documentation and show three results.');
  await d.tool('search',{provider:'google',query:'NestJS documentation',placement:'current'},true);
  const list=JSON.parse(await d.tool('list_items',{count:3}));await d.done('Three results observed.');
  await site.evaluate(()=>{const main=document.querySelector('main')!;main.append(main.firstElementChild!)});
  await d.turn('Open the second result you showed.');
  expect(await d.tool('open_item',{collection:list.collection,position:2},false,'error')).toContain('no longer verified');
  await d.done('The order changed; no item opened.');
  await expect(site).toHaveURL('https://www.google.com/search?q=NestJS%20documentation');
  await context.route('https://example.org/catalog',r=>r.fulfill({contentType:'text/html',body:'<main><ul><li><a href="/a">Alpha</a><span itemprop="price">USD 30.00</span></li><li><a href="/b">Beta</a><span itemprop="price">USD 10.00</span></li></ul></main>'}));
  await site.goto('https://example.org/catalog');
  await d.turn('Which product has the lowest visible price?');
  const rank=JSON.parse(await d.tool('rank_catalog',{metric:'lowest_price'}));expect(rank.items[0].title).toBe('Beta');expect(rank.value).toBe(1000);await d.done('Beta is the cheapest visible product.');
 }finally{await close()}
});

test('interrupted read resumes from trusted checkpoint without sending another cloud turn',async()=>{
 const {worker,site,panel,peer,close}=await openBenchmark();
 try{
  const d=driver(panel,site,peer);
  await d.turn('Observe this page and tell me its heading.');
  await d.tool('observe',{});
  // Disconnect after the verified read but before the provider's final answer.
  await worker.evaluate(()=> (globalThis as any).conversationFixture.socket.close());
  await expect(panel.getByRole('status',{name:'Conversation status'})).toContainText('Connection interrupted');
  await submit(panel,site,'Resume the interrupted read');
  await expect(panel.getByRole('log')).toContainText('Resumed read only (ok)');
  expect((await peer.events()).filter(e=>e.type==='turn')).toHaveLength(1);
  expect(await peer.connections()).toBe(1);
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

test('reviewed ambiguous Gmail receipt opens exact thread and reads company locally',async()=>{
 const {context,site,panel,peer,close}=await openBenchmark();
 try{
  const url='https://mail.google.com/mail/u/0/#inbox',thread=url+'/ambiguous0001';
  const body='<main><h2 class="hP">Application confirmation</h2><article data-message-id="m1"><time datetime="'+today()+'">Today</time><div class="a3s aiL"><p>Your job application to <strong>Gamma Works</strong> was successfully submitted.</p></div></article></main>';
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><table><tr class="zA zE"><td><a href="#inbox/ambiguous0001"><span class="bog">Application confirmation</span></a><span class="y2">Thank you for your application.</span><span class="xW"><time datetime="'+today()+'">Today</time></span></td></tr></table></main><script>document.querySelector("a").onclick=()=>setTimeout(()=>document.querySelector("main").outerHTML='+JSON.stringify(body)+',50)</script>'}));
  await site.goto(url);
  await submit(panel,site,'Review one ambiguous Gmail application confirmation');
  await expect(panel.getByRole('heading',{name:'Open Gmail application confirmation locally'})).toBeVisible();
  await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(site).toHaveURL(thread);
  await expect(panel.getByRole('log')).toContainText('Gamma Works',{timeout:10000});
  expect(await peer.connections()).toBe(0);
 }finally{await close()}
});

test('on-device fallback runs a reviewed operation through the same conversational executor',async()=>{
 const {worker,site,panel,peer,close}=await openBenchmark();
 try{
  await worker.evaluate(()=>{
   Object.defineProperty(globalThis,'WebSocket',{configurable:true,value:class{constructor(){throw Error('Fixture cloud unavailable')}}});
   let step=0;
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=>'available',create:async()=>({prompt:async()=>JSON.stringify(step++===0?{type:'tool',call:{id:'local-mute',name:'tab_action',args:{operation:'mute'}}}:{type:'answer',text:'On-device mute verified.'}),destroy(){}})}});
  });
  await submit(panel,site,'Could you mute this tab?');
  await expect(panel.getByRole('region',{name:'Browser action review'})).toBeVisible({timeout:10000});
  await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click());
  await expect(panel.getByRole('log')).toContainText('On-device mute verified.');
  expect(await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://example.com/start'}))[0].mutedInfo?.muted)).toBe(true);
  expect(await peer.connections()).toBe(0);
 }finally{await close()}
});
