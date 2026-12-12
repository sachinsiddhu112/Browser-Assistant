import {approveLink} from './review-destination';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('returns to the retained ordinary public source tab and selects the requested item without reloading the catalog',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-public-catalog-return-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>{
   const path=new URL(r.request().url()).pathname;
   return r.fulfill({contentType:'text/html',body:path==='/catalog'?
    '<main><a href="/first">First article</a><a href="/second">Second article</a><a href="/third">Third article</a></main>':'<main>Article reached</main>'});
  });
  const source=await context.newPage();
  const sourceNavigations:string[]=[];
  source.on('framenavigated',frame=>{if(frame===source.mainFrame())sourceNavigations.push(frame.url())});
  await source.goto('https://example.com/catalog');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Unexpected planner request')};
  });
  const run=async(active:typeof source,goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await active.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const newTab=context.waitForEvent('page');
  await run(source,'Open the first item on this page in a new tab');
  await approveLink(panel,'https://example.com/first');
  const item=await newTab;
  await expect(item).toHaveURL('https://example.com/first');
  await expect(panel.locator('.result-message')).toContainText('Opened First article');
  await run(item,'Return to the previous page and open the second item');
  await approveLink(panel,'https://example.com/second');
  await expect(source).toHaveURL('https://example.com/second');
  await expect(panel.locator('.result-message')).toContainText('Opened Second article');
  await expect(item).toHaveURL('https://example.com/first');
  // Count committed document navigations on the original tab, not requests:
  // asset requests and a popup's first request do not belong to this check.
  expect(sourceNavigations).toEqual(['https://example.com/catalog','https://example.com/second']);
  await source.goto('https://example.com/catalog');
  const another=context.waitForEvent('page');
  await run(source,'Open the first item on this page in a new tab');
  await approveLink(panel,'https://example.com/first');
  const laterItem=await another;
  await expect(laterItem).toHaveURL('https://example.com/first');
  await expect(panel.locator('.result-message')).toContainText('Opened First article');
  await source.reload();
  const openedCount=context.pages().length;
  await run(laterItem,'Return to the previous page and open the third item');
  await expect(panel.locator('.result-message')).toContainText('I couldn’t verify the original page again.');
  await expect(panel.locator('.result-message')).toContainText('No item was opened.');
  await expect(source).toHaveURL('https://example.com/catalog');
  await expect(laterItem).toHaveURL('https://example.com/first');
  expect(context.pages()).toHaveLength(openedCount);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('competing historical pages require an explicit selection before activation',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-ambiguous-page-return-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',route=>{
   const path=new URL(route.request().url()).pathname;
   const title=path==='/alpha'?'Alpha reference':path==='/beta'?'Beta reference':'History fixture';
   return route.fulfill({contentType:'text/html',body:'<title>'+title+'</title><main><h1>'+title+'</h1></main>'});
  });
  const alpha=await context.newPage(),beta=await context.newPage(),source=await context.newPage();
  for(const page of [alpha,beta,source])await page.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Historical page choice must stay local')};
  });
  const run=async(page:typeof source,goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  for(const [page,path] of [[alpha,'alpha'],[beta,'beta']] as const){
   await run(page,'Open https://example.com/'+path+' in this tab');
   const site=panel.getByRole('region',{name:'Website access review'});
   await expect(site).toContainText('https://example.com/'+path);
   await site.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
   await expect(page).toHaveURL('https://example.com/'+path);
   await expect(panel.locator('.result-message')).toContainText('Opened the verified website');
  }
  const active=()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0]?.url);
  await run(source,'Return to a previous website');
  const choices=panel.getByRole('region',{name:'Choose an earlier page'});
  await expect(choices.getByRole('button',{name:/Alpha reference/})).toBeEnabled();
  await expect(choices.getByRole('button',{name:/Beta reference/})).toBeEnabled();
  await expect.poll(active).toBe('https://example.com/start');
  await choices.getByRole('button',{name:/Alpha reference/}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect.poll(active).toBe('https://example.com/alpha');
  await expect(beta).toHaveURL('https://example.com/beta');
  await expect(source).toHaveURL('https://example.com/start');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

for(const changed of [false,true])test('reviewed same-tab catalog return '+(changed?'stops when the original ranking changed':'opens the verified third item'),async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-same-tab-catalog-return-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  let catalogRequests=0;
  await context.route('https://example.com/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path!=='/catalog')return route.fulfill({contentType:'text/html',body:'<main>Article reached</main>'});
   catalogRequests++;
   const links=changed&&catalogRequests>1?['Second','First','Third']:['First','Second','Third'];
   return route.fulfill({contentType:'text/html',body:'<main>'+links.map(title=>'<a href="/'+title.toLowerCase()+'">'+title+' article</a>').join('')+'</main>'});
  });
  const source=await context.newPage();
  const committed:string[]=[];
  source.on('framenavigated',frame=>{if(frame===source.mainFrame())committed.push(new URL(frame.url()).pathname)});
  await source.goto('https://example.com/catalog');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{throw Error('Same-tab provenance must stay local')};
  });
  const startingPageCount=context.pages().length;
  const submit=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await source.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await submit('Open the first item on this page in this tab');
  await approveLink(panel,'https://example.com/first');
  await expect(source).toHaveURL('https://example.com/first');
  await expect(panel.locator('.result-message')).toContainText('Opened First article');
  const stored=await worker.evaluate(async()=>{
   const entries=await chrome.storage.session.get(null);
   return Object.entries(entries).find(([key])=>key.startsWith('assistant.navigation.provenance.'))?.[1];
  });
  expect(stored).toEqual([expect.objectContaining({
   sourceDocumentId:expect.any(String),destinationDocumentId:expect.any(String),
   receipt:{operation:'open_link',placement:'current',rank:1,itemKey:expect.stringMatching(/^[a-f0-9]{64}$/),objectiveRevision:1},
  })]);
  expect(JSON.stringify(stored)).not.toContain('https://example.com/first');
  await submit('No, go back and open the third result');
  const review=panel.getByRole('region',{name:'Website access review'});
  await expect(review).toContainText('https://example.com/catalog');
  await expect(source).toHaveURL('https://example.com/first');
  expect(catalogRequests).toBe(1);
  await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  if(changed){
   await expect(panel.locator('.result-message')).toContainText('The original item order could not be verified');
   await expect(source).toHaveURL('https://example.com/catalog');
   expect(committed).toEqual(['/catalog','/first','/catalog']);
  }else{
   await approveLink(panel,'https://example.com/third');
   await expect(source).toHaveURL('https://example.com/third');
   await expect(panel.locator('.result-message')).toContainText('Opened Third article');
   expect(committed).toEqual(['/catalog','/first','/catalog','/third']);
  }
  expect(catalogRequests).toBe(2);
  expect(context.pages()).toHaveLength(startingPageCount);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
