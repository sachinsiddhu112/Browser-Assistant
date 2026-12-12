import {approveLink,approveSearch} from './review-destination';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

async function setup(tabFixture?: (path:string)=>string){
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-retained-source-read-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  if(tabFixture)await context.route('https://example.com/**',route=>route.fulfill({contentType:'text/html',
   body:tabFixture(new URL(route.request().url()).pathname)}));
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Retained source selection and these reads must stay local')};
  });
  const routeNewTabs=async(urls:string[])=>{
   await panel.evaluate(urls=>{
    const create=chrome.tabs.create.bind(chrome.tabs);
    const releases=new Map<string,()=>void>();
    Object.assign(globalThis,{fixtureTabReleases:releases});
    chrome.tabs.create=async options=>{
     const url=options.url;
     if(!url||!urls.includes(url))return create(options);
     const tab=await create({...options,url:'about:blank'});
     return new Promise(resolve=>releases.set(url,()=>resolve(tab)));
    };
   },urls);
   return async(page:typeof panel,url:string)=>{
    const ready=()=>panel.evaluate(url=>(globalThis as unknown as {fixtureTabReleases:Map<string,()=>void>}).fixtureTabReleases.has(url),url);
    await expect.poll(ready).toBe(true);
    await page.goto(url);
    await panel.evaluate(url=>{
     const releases=(globalThis as unknown as {fixtureTabReleases:Map<string,()=>void>}).fixtureTabReleases;
     releases.get(url)?.();
     releases.delete(url);
    },url);
   };
  };
  return {
   context,panel,routeNewTabs,
   result:panel.locator('.result-message'),outcome:panel.locator('.task-outcome summary'),
   open:async(path:string)=>{const page=await context.newPage();await page.goto('https://example.com'+path);return page},
   run:async(page:typeof panel,goal:string)=>{
    await panel.getByRole('textbox',{name:'Command'}).fill(goal);
    await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   },
   active:()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0]?.url),
   cleanup:async()=>{await context.close();await rm(dir,{recursive:true,force:true})},
  };
 }catch(error){await context.close();await rm(dir,{recursive:true,force:true});throw error}
}

test('a retained source publishes the exact page for a separate verified read, without reopening either document',async()=>{
 const s=await setup(path=>path==='/catalog'?
  '<main><h1>Catalog source indexes</h1><a href="/article">First article</a><a href="/guide">Second guide</a></main>':
  '<main><h1>Wrong source indexes</h1></main>');
 try{
  const catalog=await s.open('/catalog');
  const navs:string[]=[];
  catalog.on('framenavigated',frame=>{if(frame===catalog.mainFrame())navs.push(frame.url())});
  const opened=s.context.waitForEvent('page');
  await s.run(catalog,'Open the first item on this page in a new tab');
  await approveLink(s.panel,'https://example.com/article');
  const article=await opened;
  await expect(article).toHaveURL('https://example.com/article');
  await expect(s.result).toContainText('Opened First article');
  const other=await s.open('/other');
  const count=s.context.pages().length;
  await s.panel.evaluate(()=>{
   const update=chrome.tabs.update.bind(chrome.tabs);
   const counts={switched:0};
   Object.assign(globalThis,{retainedSwitches:counts});
   chrome.tabs.update=(async(tabId:number,props:chrome.tabs.UpdateProperties)=>{
    const value=await update(tabId,props);
    if(props.active&&!props.url){counts.switched++;throw Error('Activation response lost')}
    return value;
   }) as typeof chrome.tabs.update;
  });
  await s.run(article,'Return to the original source tab and find indexes on this page');
  await expect(s.result).toContainText('Catalog source indexes');
  await expect(s.result).not.toContainText('Wrong source indexes');
  await expect(s.outcome).toContainText('completed (2/2 verified)');
  await expect.poll(s.active).toBe('https://example.com/catalog');
  await expect(article).toHaveURL('https://example.com/article');
  await expect(other).toHaveURL('https://example.com/other');
  expect(s.context.pages()).toHaveLength(count);
  expect(navs).toEqual([]);
  expect(await s.panel.evaluate(()=>(globalThis as typeof globalThis&{retainedSwitches:{switched:number}}).retainedSwitches.switched)).toBe(1);

  await catalog.reload();
  await s.run(article,'Return to the page I came from and list the first two links');
  await expect(s.result).toContainText('I couldn’t verify the original page again.');
  await expect.poll(s.active).toBe('https://example.com/article');
  expect(await s.panel.evaluate(()=>(globalThis as typeof globalThis&{retainedSwitches:{switched:number}}).retainedSwitches.switched)).toBe(1);
 }finally{await s.cleanup()}
});

test('historical return-and-read uses the chosen document, and cancel or same-URL replacement cannot execute a stale choice',async()=>{
 const s=await setup(path=>{
  const name=path==='/alpha'?'Alpha':path==='/beta'?'Beta':'Unrelated';
  return '<title>'+name+' reference</title><main><h1>'+name+' reference</h1><p>'+name+' index details.</p><p>'+name+' retry details.</p><a href="/guide">'+name+' guide</a><a href="/tutorial">'+name+' tutorial</a></main>';
 });
 try{
  const [alpha,beta,current]=await Promise.all([s.open('/start'),s.open('/start'),s.open('/start')]);
  for(const [page,path] of [[alpha,'alpha'],[beta,'beta']] as const){
   await s.run(page,'Open https://example.com/'+path+' in this tab');
   const review=s.panel.getByRole('region',{name:'Website access review'});
   await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
   await expect(page).toHaveURL('https://example.com/'+path);
   await expect(s.result).toContainText('Opened the verified website');
  }
  const goal='Return to a previous website and list the first two links';
  const choices=s.panel.getByRole('region',{name:'Choose an earlier page'});
  const select=(name:RegExp)=>choices.getByRole('button',{name}).evaluate((button:HTMLButtonElement)=>button.click());
  await s.run(current,goal);
  await expect(choices.getByRole('button',{name:/Alpha reference/})).toBeEnabled();
  await expect(choices.getByRole('button',{name:/Beta reference/})).toBeEnabled();
  await select(/Cancel/);
  await expect(s.panel.getByText('No earlier page was chosen. No tab was switched.')).toBeVisible();
  await expect.poll(s.active).toBe('https://example.com/start');

  await s.run(current,goal);
  await select(/Alpha reference/);
  await expect(s.result).toContainText('Alpha guide');
  await expect(s.result).toContainText('Alpha tutorial');
  await expect(s.result).not.toContainText('Beta guide');
  await expect(s.outcome).toContainText('completed (2/2 verified)');
  await expect.poll(s.active).toBe('https://example.com/alpha');

  await s.run(current,goal);
  await expect(choices.getByRole('button',{name:/Beta reference/})).toBeEnabled();
  await beta.reload();
  await select(/Beta reference/);
  await expect(s.result).toContainText('No tab was switched');
  await expect.poll(s.active).toBe('https://example.com/start');
  await expect(alpha).toHaveURL('https://example.com/alpha');
  await expect(beta).toHaveURL('https://example.com/beta');

  await s.run(current,'Return to a previous website; then find index on this page; then find retry on this page');
  await expect(choices.getByRole('button',{name:/Alpha reference/})).toBeEnabled();
  await select(/Alpha reference/);
  await expect(s.result).toContainText('Alpha index details.');
  await expect(s.result).toContainText('Alpha retry details.');
  await expect(s.result).not.toContainText('Beta retry details.');
  await expect(s.outcome).toContainText('completed (3/3 verified)');
  await expect.poll(s.active).toBe('https://example.com/alpha');

  await s.run(current,goal);
  await expect(choices.getByRole('button',{name:/Alpha reference/})).toBeEnabled();
  await s.panel.reload();
  await expect(s.panel.getByText('The earlier-reference choice was interrupted.',{exact:false})).toBeVisible();
  await expect(choices).toHaveCount(0);
  await expect(current).toHaveURL('https://example.com/start');
 }finally{await s.cleanup()}
});

test('a retained document stays the setting target after a verified search in another tab',async()=>{
 const s=await setup(path=>path==='/catalog'?
  '<main><h1>Catalog</h1><a href="/article">First article</a><h2>Storage limits</h2><p>Accounts have ten slots.</p><p>Expired slots are reusable.</p></main>':
  '<main><h1>Article</h1></main>');
 try{
  const searchUrl='https://www.youtube.com/results?search_query=Storage%20limits%20tutorials';
  await s.context.route(searchUrl,route=>route.fulfill({contentType:'text/html',body:'<main>Tutorials</main>'}));
  const loadFixture=await s.routeNewTabs([searchUrl]);
  const catalog=await s.open('/catalog');
  const opening=s.context.waitForEvent('page');
  await s.run(catalog,'Open the first item on this page in a new tab');
  await approveLink(s.panel,'https://example.com/article');
  const article=await opening;
  await expect(article).toHaveURL('https://example.com/article');
  await expect(s.result).toContainText('Opened First article');

  await s.panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     if(JSON.parse(raw).instruction!=='Summarize the visible document')throw Error('Unexpected inference');
     return JSON.stringify({points:['Accounts have ten slots.','Expired slots are reusable.']});
    }})}});
  });
  const search=s.context.waitForEvent('page');
  await s.run(article,'Return to the original source tab, summarize the section about Storage limits in two points; then search YouTube for tutorials about that section in a new tab; then mute the original tab.');
  await approveSearch(s.panel,searchUrl);
  const destination=await search;
  await loadFixture(destination,searchUrl);
  await expect(destination).toHaveURL(searchUrl);
  await expect(s.outcome).toContainText('completed (4/4 verified)');
  await expect.poll(s.active).toBe(destination.url());
  const settings=await s.panel.evaluate(async urls=>{
   const tabs=await chrome.tabs.query({currentWindow:true});
   return urls.map(url=>tabs.find(tab=>tab.url===url)?.mutedInfo?.muted??false);
  },[catalog.url(),article.url(),destination.url()]);
  expect(settings).toEqual([true,false,false]);
 }finally{await s.cleanup()}
});

test('an explicitly requested earlier search binds across two related public page opens',async()=>{
 const s=await setup(path=>path==='/catalog'?
  '<main><h1>Catalog</h1><a href="/article">First article</a></main>':
  '<main><h1>Article</h1></main>');
 try{
  const sourceUrl='https://www.google.com/search?q=TypeScript';
  let searchRequests=0;
  await s.context.route('https://www.google.com/search?**',route=>{
   searchRequests++;
   return route.fulfill({contentType:'text/html',body:
    '<main><div id="search"><a href="https://example.com/catalog"><h3>Catalog</h3></a><a href="https://example.com/guide"><h3>Guide</h3></a></div></main>'});
  });
  const catalogUrl='https://example.com/catalog',articleUrl='https://example.com/article';
  const loadFixture=await s.routeNewTabs([catalogUrl,articleUrl]);
  const source=await s.context.newPage();await source.goto(sourceUrl);
  const catalogOpening=s.context.waitForEvent('page');
  await s.run(source,'Open first result on this page in a new tab');
  await approveLink(s.panel,catalogUrl);
  const catalog=await catalogOpening;
  await loadFixture(catalog,catalogUrl);
  await expect(catalog).toHaveURL(catalogUrl);
  await expect(s.result).toContainText('Opened');
  const articleOpening=s.context.waitForEvent('page');
  await s.run(catalog,'Open the first item on this page in a new tab');
  await approveLink(s.panel,articleUrl);
  const article=await articleOpening;
  await loadFixture(article,articleUrl);
  await expect(article).toHaveURL(articleUrl);
  await expect(s.result).toContainText('Opened First article');

  await s.run(article,'Return to the earlier Google results and open the second result');
  await approveLink(s.panel,'https://example.com/guide');
  await expect(source).toHaveURL('https://example.com/guide');
  await expect(s.outcome).toContainText('completed (2/2 verified)');
  await expect(article).toHaveURL('https://example.com/article');
  expect(searchRequests).toBe(1);
 }finally{await s.cleanup()}
});

for(const discard of ['navigated','closed'] as const)test('reopens an exact '+discard+' historical page by title after review',async()=>{
 const s=await setup(path=>path==='/handbook'?
  '<title>Storage handbook</title><main><h1>Storage handbook</h1><a href="/quota">Quota guide</a><a href="/retention">Retention guide</a></main>':
  '<main><h1>Unrelated page</h1></main>');
 try{
  const original=await s.open('/start');
  const url='https://example.com/handbook';
  const loadFixture=await s.routeNewTabs([url]);
  const review=s.panel.getByRole('region',{name:'Website access review'});
  const approve=()=>review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await s.run(original,'Open '+url+' in this tab');
  await approve();
  await expect(s.result).toContainText('Opened the verified website');
  if(discard==='closed')await original.close();
  else await original.goto('https://example.com/replaced');
  const active=await s.open('/current');
  await s.run(active,'Return to the Storage handbook page and list the first two links');
  await expect(review).toContainText('example.com');
  expect(await s.active()).toBe(active.url());
  const opening=s.context.waitForEvent('page',{timeout:10000});
  await approve();
  const restored=await opening;
  await loadFixture(restored,url);
  await expect(restored).toHaveURL(url);
  await expect(s.result).toContainText('Quota guide');
  await expect(s.result).toContainText('Retention guide');
  await expect(s.outcome).toContainText('completed (2/2 verified)');
  await expect(active).toHaveURL('https://example.com/current');
  if(discard==='navigated')await expect(original).toHaveURL('https://example.com/replaced');
 }finally{await s.cleanup()}
});


test('live public smoke reopens the verified Example Domain page after closing its tab',async()=>{
 test.skip(process.env.LIVE_PUBLIC_RESTORE!=='1','Runs separately from the controlled Chromium fixtures.');
 const s=await setup();
 try{
  const url='https://example.com/';
  const original=await s.context.newPage();
  await original.goto('https://example.org/',{waitUntil:'domcontentloaded'});
  const review=s.panel.getByRole('region',{name:'Website access review'});
  const approve=()=>review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await s.run(original,'Open '+url+' in this tab');
  await approve();
  await expect(s.result).toContainText('Opened the verified website');
  await expect(original).toHaveTitle('Example Domain');
  await expect(original.locator('body')).toContainText('documentation examples');
  await original.close();

  const current=await s.context.newPage();
  await current.goto('https://example.org/',{waitUntil:'domcontentloaded'});
  await s.run(current,'Return to '+url);
  await expect(review).toContainText('example.com');
  const opening=s.context.waitForEvent('page',{timeout:15000});
  await approve();
  const restored=await opening;
  await expect(restored).toHaveURL(url);
  await expect(restored).toHaveTitle('Example Domain');
  await expect(restored.locator('body')).toContainText('documentation examples');
  await expect(s.outcome).toContainText('completed (1/1 verified)');
  await expect(current).toHaveURL('https://example.org/');
 }finally{await s.cleanup()}
});
