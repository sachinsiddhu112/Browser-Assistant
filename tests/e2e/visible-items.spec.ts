import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('resolves regular page cards by title or position and verifies a reviewed YouTube video',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-visible-items-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/catalog',r=>r.fulfill({contentType:'text/html',body:`
   <nav><a href="/home">Home</a></nav><main>
   <a href="/alpha"><h2>Alpha guide</h2></a>
   <a href="https://example.org/beta"><h2>Beta guide</h2></a>
   <a hidden href="/private">Hidden item</a>
   <a href="https://paypal.com/checkout">Pay now</a></main>`}));
  await context.route('https://example.org/beta',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Beta destination</h1></main>'}));
  await context.route('https://www.youtube.com/**',r=>{
   const path=new URL(r.request().url()).pathname;
   const body=path==='/results'?`<main>
    <ytd-video-renderer><a id="video-title" href="/watch?v=abcdefghijk">First song</a></ytd-video-renderer>
    <ytd-video-renderer><a id="video-title" href="/watch?v=lmnopqrstuv">Second song</a></ytd-video-renderer>
    <ytd-video-renderer><a id="video-title" href="/watch?v=zyxwvutsrqp">Third song</a></ytd-video-renderer>
    <ytd-video-renderer hidden><a id="video-title" href="/watch?v=abcdefghij0">Invisible song</a></ytd-video-renderer></main>`:
    '<main><div id="movie_player"><video></video></div><script>const v=document.querySelector("video");Object.defineProperties(v,{readyState:{get:()=>3},paused:{get:()=>false},currentTime:{get:()=>performance.now()/1000}});</script></main>';
   return r.fulfill({contentType:'text/html',body});
  });
  const site=await context.newPage();
  await site.goto('https://example.com/catalog');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   chrome.permissions.request=async scope=>scope.origins?.join()==='https://example.org/*';
   globalThis.fetch=async(_input,init)=>{
    const body=JSON.parse(String(init?.body));
    if(body.mode==='intent'){
     const ctx=JSON.parse(body.workingChat), items=ctx.activePage?.visibleResults;
     if(!items?.length)throw Error('Missing current item catalog');
     if(body.goal.startsWith('Play')&&(!items[2]?.includes('Third song')||ctx.recent.at(-1).verified?.[0].action!=='search_results_opened'))
      throw Error('Missing visible video or verified search');
     return new Response('{"decision":{"intent":"guided"}}');
    }
    if(body.text.includes('Beta destination'))return new Response('{"decision":{"type":"finish","answer":"Opened Beta."}}');
    if(body.links.some((title:string)=>/Invisible|Hidden|Pay now/.test(title)))throw Error('Unexpected ineligible item');
    const play=body.goal.startsWith('Play');
    const index=body.links.indexOf(play?'Visible video 3: Third song':'Beta guide');
    if(index!==(play?2:1))throw Error('Wrong position or title');
    return new Response(JSON.stringify({decision:{type:play?'play_link':'open_link',link:index}}));
   };
  });
  const command=panel.getByRole('textbox',{name:'Command'});
  const run=async(value:string)=>{
   await command.fill(value);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const review=panel.getByRole('region',{name:'Link review'});
  const approve=(name:string)=>review.getByRole('button',{name}).evaluate((button:HTMLButtonElement)=>button.click());
  for(const phrase of ['Open Beta guide','Open the second item']){
   await run(phrase);
   await expect(review).toContainText('https://example.org/beta');
   await expect(site).toHaveURL('https://example.com/catalog');
   await approve('Open this link');
   await expect(site).toHaveURL('https://example.org/beta');
   await expect(panel.getByRole('status')).toContainText('Opened Beta.');
   await site.goto('https://example.com/catalog');
  }
  await run('Search YouTube for example music');
  await expect(panel.getByRole('status')).toContainText('YouTube search results opened');
  await run('Play the third one on YouTube');
  await expect(review).toContainText('Third song');
  await expect(site).toHaveURL('https://www.youtube.com/results?search_query=example%20music');
  await approve('Play this video');
  await expect(site).toHaveURL('https://www.youtube.com/watch?v=zyxwvutsrqp');
  await expect(panel.getByRole('status')).toContainText('Selected YouTube video is playing');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
