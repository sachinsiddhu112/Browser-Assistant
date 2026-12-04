import {measureCommand} from './command-metrics';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('the extension stops after the verified tab count and checks dated Gmail receipts without inference',async({},testInfo)=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-intent-reliability-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const source=await context.newPage();
  await source.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original page</main>'}));
  await source.goto('https://example.org/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const dates=await panel.evaluate(()=>{
   const fixture={cloudCalls:0,mailCreates:0};
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://mail.google.com/')return create(options);
    fixture.mailCreates++;
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>Object.assign(window,{releaseMailbox:()=>resolve(tab)}));
   };
   Object.assign(window,{intentFixture:fixture});
   globalThis.fetch=async()=>{fixture.cloudCalls++;throw Error('No cloud inference is expected in this fixture')};
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   const day=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
   const now=new Date(),yesterday=new Date(now);
   yesterday.setDate(now.getDate()-1);
   return {today:day(now),yesterday:day(yesterday)};
  });
  const run=async(goal:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const baseline=context.pages().length;
  const originalTabs=await worker.evaluate(async()=>(await chrome.tabs.query({currentWindow:true})).map(tab=>tab.id));
  const blankMetrics=measureCommand();
  const openedBlank=context.waitForEvent('page');
  await run('Open a new tab.');
  const blank=await openedBlank;
  await expect(panel.locator('.result-message')).toContainText('Opened a blank new tab');
  expect(context.pages()).toHaveLength(baseline+1);
  expect(blank).not.toBe(source);
  await expect(source).toHaveURL('https://example.org/');
  const activeBlank=await worker.evaluate(async()=>(await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id);
  expect(activeBlank).toBeDefined();
  expect(originalTabs).not.toContain(activeBlank);
  await blankMetrics(testInfo,'BA-01','completed',{tabsCreated:context.pages().length-baseline,
   cloudRequests:await panel.evaluate(()=>(window as any).intentFixture.cloudCalls)});
  await run('Open three new tabs');
  await expect(panel.locator('.result-message')).toContainText('Opened 3 new tabs');
  expect(context.pages()).toHaveLength(baseline+4);

  const openMailbox=async(goal:string,html:string)=>{
   await panel.evaluate(()=>{delete (window as any).releaseMailbox});
   const opened=context.waitForEvent('page');
   await run(goal);
   const review=panel.getByRole('button',{name:'Open and continue'});
   const signal=await Promise.race([opened.then(()=>false),review.waitFor({state:'visible'}).then(()=>true)]);
   if(signal)await review.evaluate((button:HTMLButtonElement)=>button.click());
   const mail=await opened;
   await expect.poll(()=>panel.evaluate(()=>typeof (window as any).releaseMailbox)).toBe('function');
   await mail.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:html}));
   await mail.goto('https://mail.google.com/mail/u/0/#inbox');
   await panel.evaluate(()=>(window as any).releaseMailbox());
   return mail;
  };
  await openMailbox('Open Gmail in new tab','<main aria-label="Inbox">Gmail fixture</main>');
  await expect(panel.locator('.result-message')).toContainText('Opened the verified website in a new tab');
  const row=(subject:string,date:string)=>'<tr class="zA"><td><span class="bog">'+subject+'</span><time datetime="'+date+'">Date</time></td></tr>';
  const gmailTask="Open Gmail in a new tab, check today's job application confirmation emails, and list the company names.";
  const gmailMetrics=measureCommand(),mailTabsBefore=context.pages().length;
  const mail=await openMailbox(gmailTask,
   '<main aria-label="Inbox"><table>'+row('Thanks for applying to Acme',dates.today)+row('Application received: Acme',dates.today)+
   row('Thank you for applying to Zenith',dates.today)+row('Thanks for applying to YesterdayCo',dates.yesterday)+
   row('Interview for Acme',dates.today)+row('Job alert: ExampleCo',dates.today)+row('Application received: QuitCo, not selected',dates.today)+row('Application received',dates.today)+
   '</table><button aria-label="Older">Older</button></main><script>'+
   'document.querySelector("button").addEventListener("click",()=>{'+
   'document.querySelector("table").innerHTML='+JSON.stringify('<tbody>'+row('Application received: Northwind',dates.today)+'</tbody>')+';'+
   'document.querySelector("button").replaceWith(Object.assign(document.createElement("button"),{ariaLabel:"Older",textContent:"Older"}));'+
   '},{once:true});</script>');
  await expect(mail).toHaveURL('https://mail.google.com/mail/u/0/#inbox');
  const result=panel.locator('.result-message');
  await expect(result).toContainText('Employers named in those confirmations: Acme, Zenith, Northwind');
  await expect(result).toContainText('9 rendered email rows across 2 pages');
  await expect(result).toContainText('excluded 1 rejection, 1 recruiting or follow-up, and 1 other or unrecognized previews');
  await expect(result).toContainText('weren’t checked');
  await expect(result).not.toContainText('YesterdayCo');
  await expect(result).not.toContainText('ExampleCo');
  await expect(result).not.toContainText('QuitCo');
  await expect(source).toHaveURL('https://example.org/');
  expect(context.pages()).toHaveLength(baseline+6);
  await expect(result).toContainText('Email dates do not verify when you submitted');
  const attempts=await panel.evaluate(async()=>{
   const {id}=await chrome.windows.getCurrent();
   const key='assistant.dispatch.attempts.'+id;
   return (await chrome.storage.session.get(key))[key]?.attempts??[];
  });
  expect(attempts.filter((row:{operation:string})=>row.operation==='mail_page_advance')).toMatchObject([
   {phase:'verified'},{phase:'uncertain'},
  ]);
  expect(JSON.stringify(attempts)).not.toMatch(/Acme|Zenith|Northwind|YesterdayCo/);
  await expect(result).toContainText('page change could not be verified and was not repeated');
  await gmailMetrics(testInfo,'BA-06','uncertain',{tabsCreated:context.pages().length-mailTabsBefore,
   readPages:2,readRows:9,resultItems:3,cloudRequests:await panel.evaluate(()=>(window as any).intentFixture.cloudCalls)});
  await openMailbox(gmailTask,'<main aria-label="Inbox"></main><script>'+
   'setTimeout(()=>document.querySelector("main").innerHTML='+JSON.stringify('<table>'+row('Application received: DelayedCo',dates.today)+'</table>')+',850);</script>');
  await expect(result).toContainText('Employers named in those confirmations: DelayedCo');
  await expect(result).toContainText('1 rendered email rows across 1 page');
  const empty=await openMailbox('Check Gmail and tell me which companies I applied to today.',
   '<main aria-label="Inbox"><p role="status">Your inbox is empty.</p></main>');
  await expect(result).toContainText('0 rendered email rows across 1 page');
  await expect(result).toContainText('No company could be verified from those rows');
  const count=context.pages().length;
  await empty.locator('main').evaluate(el=>el.innerHTML='<table><tr class="zA"><td><span class="bog">Application received: ReusedCo</span><time datetime="'+
   [new Date().getFullYear(),String(new Date().getMonth()+1).padStart(2,'0'),String(new Date().getDate()).padStart(2,'0')].join('-')+'">date</time></td></tr>'+
   '<tr class="zA"><td>Unavailable preview</td></tr></table>');
  await panel.getByRole('textbox',{name:'Command'}).fill('Check my emails and tell me which companies I applied to today.');
  await empty.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(result).toContainText('Employers named in those confirmations: ReusedCo');
  await expect(result).toContainText('1 rendered message row had no readable subject');
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed');
  expect(context.pages()).toHaveLength(count);
  await openMailbox(gmailTask,'<main aria-label="Inbox"></main>');
  await expect(result).toContainText('No rendered Gmail message list could be verified');
  await expect(panel.locator('.task-outcome summary')).toContainText('partially completed');
  expect(await panel.evaluate(()=>(window as any).intentFixture)).toEqual({cloudCalls:0,mailCreates:5});
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});

test('BA-06 completes a bounded Gmail report when adjacent dated rows arrive after the toolbar',async({},testInfo)=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-gmail-delayed-page-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const source=await context.newPage();
  await source.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original tab</main>'}));
  await source.goto('https://example.org/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const dates=await panel.evaluate(()=>{
   const fixture={cloudCalls:0,mailCreates:0,modelCalls:0};
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://mail.google.com/')return create(options);
    fixture.mailCreates++;
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>Object.assign(window,{releaseDelayedMailbox:()=>resolve(tab)}));
   };
   Object.assign(window,{delayedMailFixture:fixture});
   globalThis.fetch=async()=>{fixture.cloudCalls++;throw Error('Gmail must stay local')};
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{availability:async()=> 'available',
    create:async()=>{fixture.modelCalls++;throw Error('This task does not need inference')}}});
   const day=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
   const now=new Date(),yesterday=new Date(now);yesterday.setDate(now.getDate()-1);
   return {today:day(now),yesterday:day(yesterday)};
  });
  const row=(subject:string,date:string)=>'<tr class="zA zE"><td><span class="bog">'+subject+'</span><time datetime="'+date+'">Date</time></td></tr>';
  const first=row('Application received: Acme',dates.today)+row('Thanks for applying to YesterdayCo',dates.yesterday);
  const second=row('Thanks for applying to Acme',dates.today)+row('Application received: Northwind',dates.today);
  const measure=measureCommand('delayed_gmail_pagination'),before=context.pages().length;
  const inbox='https://mail.google.com/mail/u/0/#inbox',opened=context.waitForEvent('page');
  await panel.getByRole('textbox',{name:'Command'}).fill("Open Gmail in a new tab, check today's job application confirmation emails, and list the company names.");
  await source.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const review=panel.getByRole('button',{name:'Open and continue'});
  if(await Promise.race([opened.then(()=>false),review.waitFor({state:'visible'}).then(()=>true)]))await review.evaluate((el:HTMLButtonElement)=>el.click());
  const mail=await opened;
  await expect.poll(()=>panel.evaluate(()=>typeof (window as any).releaseDelayedMailbox)).toBe('function');
  await mail.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:`<!doctype html><main aria-label="Inbox"><div class="Dj">1-2 of 4</div>
   <table>${first}</table><button type="button" aria-label="Older">Older</button></main><script>
   window.olderClicks=0;window.threadOpens=0;
   document.querySelector('table').addEventListener('click',()=>{window.threadOpens++});
   document.querySelector('button').addEventListener('click',()=>{
    window.olderClicks++;document.querySelector('.Dj').textContent='3-4 of 4';
    setTimeout(()=>{
     document.querySelector('table').innerHTML=${JSON.stringify(second)};
     document.querySelector('button').disabled=true;
    },2200);
   });
   </script>`}));
  await mail.goto(inbox);
  await panel.evaluate(()=>(window as any).releaseDelayedMailbox());
  const result=panel.locator('.result-message');
  await expect(result).toContainText('Employers named in those confirmations: Acme, Northwind');
  await expect(result).toContainText('4 rendered email rows across 2 pages');
  await expect(result).toContainText('Email dates do not verify when you submitted');
  await expect(result).toContainText('Applications without a receipt in these rows were not checked.');
  await expect(result).not.toContainText('YesterdayCo');
  await expect(panel.locator('.task-outcome summary')).toContainText(/(?:completed|verified)/i);
  await expect(panel.locator('.task-outcome summary')).not.toContainText(/partially|uncertain/i);
  await expect(mail).toHaveURL(inbox);
  expect(await mail.evaluate(()=>[(window as any).olderClicks,(window as any).threadOpens])).toEqual([1,0]);
  await expect(source).toHaveURL('https://example.org/');
  const observations=await panel.evaluate(async()=>{
   const {id}=await chrome.windows.getCurrent();
   const key='assistant.dispatch.attempts.'+id;
   return {fixture:(window as any).delayedMailFixture,attempts:(await chrome.storage.session.get(key))[key]?.attempts??[]};
  });
  expect(observations.fixture).toEqual({cloudCalls:0,mailCreates:1,modelCalls:0});
  expect(observations.attempts.filter((event:{operation:string})=>event.operation==='mail_page_advance')).toMatchObject([{phase:'verified'}]);
  expect(JSON.stringify(observations.attempts)).not.toMatch(/Acme|Northwind|YesterdayCo/);
  await measure(testInfo,'BA-06','completed',{tabsCreated:context.pages().length-before,readPages:2,readRows:4,resultItems:2,cloudRequests:0});
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
