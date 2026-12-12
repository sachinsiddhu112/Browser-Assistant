import {approveSearch} from './review-destination';
import {measureCommand} from './command-metrics';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

const command='Open GitHub in a new tab, search for NestJS repositories, identify three repositories with the most stars among the results, compare their descriptions, and open the repository with the highest star count.';
for(const tied of [false,true])test('BA-10: compares rendered repository evidence '+(tied?'and stops for ties':'and opens the reviewed unique winner'),async({},testInfo)=>{
 const profile=await mkdtemp(resolve(tmpdir(),'assistant-github-benchmark-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const visits:string[]=[];
  const respond=(route:import('@playwright/test').Route,html:string)=>{
   visits.push(route.request().url());return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
  };
  await context.route(/^https?:\/\//,route=>route.abort());
  await context.route('https://example.com/start',r=>r.fulfill({contentType:'text/html',body:'<main>Original tab</main>'}));
  await context.route('https://github.com/',r=>respond(r,'<main>GitHub home fixture</main>'));
  await context.route('https://github.com/search?**',r=>respond(r,'<main><div data-testid="results-list">'+[
   ['acme/other','An alternative framework.','2,300'],['nestjs/nest','Framework for server-side applications.','12,345'],
   ['example/router','A route integration library.',tied?'12,345':'9,600'],['tests/fourth','A lower-ranked fixture.','25'],
  ].map(([name,description,stars])=>'<div data-testid="results-list-item"><a href="/'+name+'">'+name+'</a><p>'+
   description+'</p><a href="/'+name+'/stargazers">'+stars+'</a></div>').join('')+'</div></main>'));
  await context.route('https://github.com/nestjs/nest',r=>respond(r,'<main><h1>Verified winning repository</h1></main>'));
  const start=await context.newPage();await start.goto('https://example.com/start');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const fixture={planner:0,release:undefined as undefined|(()=>void),home:''};
   Object.assign(globalThis,{repoFixture:fixture});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async()=>{fixture.planner++;throw Error('Repository evidence must stay local.')};
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://github.com/')return create(options);
    const tab=await create({...options,url:'about:blank'});
    fixture.home=options.url;
    return new Promise(resolve=>{fixture.release=()=>resolve(tab)});
   };
  });
  const sample=measureCommand();
  await panel.getByRole('textbox',{name:'Command'}).fill(command);
  await start.bringToFront();
  const initialCount=context.pages().length,newTab=context.waitForEvent('page');
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const review=panel.getByRole('region',{name:'Website access review'});
  await expect(review).toContainText('https://github.com/');
  await review.getByRole('button',{name:'Open and continue'}).evaluate((b:HTMLButtonElement)=>b.click());
  const result=await newTab;
  await expect.poll(()=>panel.evaluate(()=>typeof (globalThis as any).repoFixture.release)).toBe('function');
  await result.goto(await panel.evaluate(()=>(globalThis as any).repoFixture.home));
  await panel.evaluate(()=>(globalThis as any).repoFixture.release());
  const expectedSearch='https://github.com/search?type=repositories&q=NestJS%20is%3Apublic';
  await approveSearch(panel,expectedSearch);
  await expect(result).toHaveURL(expectedSearch);
  if(tied){
   await expect(panel.locator('.task-outcome summary')).toContainText('partially completed (2/4 verified)');
   await expect(panel.locator('.result-message')).toContainText('No repository was opened.');
   await expect(review).toHaveCount(0);
  }else{
   await expect(review).toContainText('https://github.com/nestjs/nest');
   expect(visits).toEqual(['https://github.com/',expectedSearch]);
   await review.getByRole('button',{name:'Open and continue'}).evaluate((b:HTMLButtonElement)=>b.click());
   await expect(result).toHaveURL('https://github.com/nestjs/nest');
   await expect(panel.locator('.task-outcome summary')).toContainText('completed (4/4 verified)');
   const output=panel.locator('.result-message');
   await expect(output).toContainText('1. nestjs/nest (12345 stars): Framework for server-side applications.');
   await expect(output).toContainText('2. example/router (9600 stars): A route integration library.');
   await expect(output).toContainText('3. acme/other (2300 stars): An alternative framework.');
   await expect(output).not.toContainText('tests/fourth');
  }
  await expect(start).toHaveURL('https://example.com/start');
  expect(context.pages()).toHaveLength(initialCount+1);
  expect(visits).toEqual(['https://github.com/',expectedSearch,...(tied?[]:['https://github.com/nestjs/nest'])]);
  expect(await panel.evaluate(()=>(globalThis as any).repoFixture.planner)).toBe(0);
  if(!tied)await sample(testInfo,'BA-10','completed',{verifiedObjectives:4,tabsCreated:context.pages().length-initialCount,
   navigationsObserved:visits.length,cloudRequests:0,resultItems:3});
 }finally{await context.close();await rm(profile,{recursive:true,force:true})}
});

test('BA-29: compares the two observed public repositories without navigating',async()=>{
 const profile=await mkdtemp(resolve(tmpdir(),'assistant-repository-pair-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const url='https://github.com/search?type=repositories&q=framework%20is%3Apublic';
  let requests=0;
  await context.route('https://github.com/**',r=>{
   requests++;
   const card=(name:string,stars:string)=>'<div data-testid="results-list-item"><a href="/'+name+'">'+name+
    '</a><a href="/'+name+'/stargazers">'+stars+'</a></div>';
   return r.fulfill({contentType:'text/html',body:'<main><p>Unrelated score: 922337</p><div data-testid="results-list">'+
    card('acme/starter','31')+card('example/framework','275')+'</div></main>'});
  });
  const page=await context.newPage();await page.goto(url);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Repository comparison requires no inference')}});
  const count=context.pages().length;
  await panel.getByRole('textbox',{name:'Command'}).fill('Which of these two observed repositories has more stars?');
  await page.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('example/framework has more observed stars: 275 vs 31 for acme/starter');
  await expect(panel.locator('.task-outcome summary')).toContainText('completed (1/1 verified)');
  await expect(page).toHaveURL(url);
  expect(context.pages()).toHaveLength(count);
  expect(requests).toBe(1);
 }finally{await context.close();await rm(profile,{recursive:true,force:true})}
});
