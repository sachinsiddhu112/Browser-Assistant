import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('an explicitly requested already open Gmail body is checked locally without opening another message',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-single-mail-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const mail=await context.newPage();
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const today=await panel.evaluate(()=>{
   Object.assign(globalThis,{mailRequests:0});
   globalThis.fetch=async()=>{(globalThis as any).mailRequests++;throw Error('A private message must not be sent to a planner')};
   const date=new Date();
   return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  });
  let inboxLoads=0;
  await context.route('https://mail.google.com/**',r=>{
   inboxLoads++;
   return r.fulfill({contentType:'text/html',body:`<main><h2 class="hP">Your application confirmation</h2>
    <article data-message-id="msg-1"><time datetime="${today}">Today</time><div class="a3s aiL">
     <p>Thank you for applying to Example Labs for the developer role.</p>
     <p>UNRELATED-SENSITIVE-FIXTURE</p>
     <blockquote class="gmail_quote"><p>Thank you for applying to Quoted Corp for the role.</p></blockquote>
    </div></article></main>`});
  });
  const url='https://mail.google.com/mail/u/0/#inbox/threadFixture01';
  await mail.goto(url);
  await panel.getByRole('textbox',{name:'Command'}).fill('Check this Gmail message for an application confirmation');
  await mail.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('confirms receipt by Example Labs');
  await expect(panel.locator('.result-message')).not.toContainText('Quoted Corp');
  await expect(panel.locator('.result-message')).not.toContainText('UNRELATED-SENSITIVE-FIXTURE');
  await expect(mail).toHaveURL(url);
  expect(inboxLoads).toBe(1);
  const state=await panel.evaluate(async()=>({calls:(globalThis as any).mailRequests,session:await chrome.storage.session.get(null)}));
  expect(state.calls).toBe(0);
  expect(JSON.stringify(state.session)).not.toMatch(/Example Labs|Quoted Corp|UNRELATED-SENSITIVE-FIXTURE/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('reviewed unread Gmail flow cancels safely, rejects a changed row, and opens the approved message once',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-unread-mail-review-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const mail=await context.newPage();
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const today=await panel.evaluate(()=>{
   Object.assign(globalThis,{unreadProviderCalls:0});
   globalThis.fetch=async()=>{(globalThis as any).unreadProviderCalls++;throw Error('Unexpected cloud request')};
   const date=new Date();
   return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  });
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:`<main>
   <table><tr class="zA zE"><td><a id="unread" href="#inbox/threadFixture01"><span class="bog">Application received</span></a></td></tr></table>
  </main><script>
   window.opens=0;
   document.querySelector('#unread').addEventListener('click',event=>{event.preventDefault();location.hash='#inbox/threadFixture01';
    window.opens++;
    const main=document.querySelector('main');
    main.innerHTML='<h2 class="hP">Earlier receipt</h2><article data-message-id="stale-fixture"><time datetime="${today}">Today</time><div class="a3s aiL"><p>Thank you for applying to Stale Corp for the developer role.</p></div></article>';
    setTimeout(()=>{main.innerHTML='<h2 class="hP">Application confirmation changed</h2><article data-message-id="message-fixture"><time datetime="${today}">Today</time><div class="a3s aiL"><p>Thank you for applying to Example Labs for the developer role.</p></div></article>'},450);
   });
  </script>`}));
  const inbox='https://mail.google.com/mail/u/0/#inbox';
  await mail.goto(inbox);
  const review=panel.getByRole('region',{name:'Unread Gmail message review'});
  const run=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Review one unread Gmail application confirmation');
   await mail.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(review).toContainText('Opening this message may mark it as read');
  };
  const approve=()=>review.getByRole('button',{name:'Open this message'}).evaluate((el:HTMLButtonElement)=>el.click());
  const result=panel.locator('.result-message');
  await run();
  expect(await mail.evaluate(()=>(window as any).opens)).toBe(0);
  await review.getByRole('button',{name:'Cancel'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(result).toContainText('was not opened');
  await expect(mail).toHaveURL(inbox);
  await run();
  await mail.locator('.bog').evaluate(node=>{node.textContent='Application confirmation changed'});
  await approve();
  await expect(result).toContainText('No message was opened');
  expect(await mail.evaluate(()=>(window as any).opens)).toBe(0);
  await run();await approve();
  await expect(result).toContainText('confirms receipt by Example Labs');
  await expect(result).not.toContainText('Stale Corp');
  await expect(mail).toHaveURL(inbox+'/threadFixture01');
  expect(await mail.evaluate(()=>(window as any).opens)).toBe(1);
  const logged=await panel.evaluate(async()=>{
   const {id}=await chrome.windows.getCurrent();
   const key='assistant.dispatch.attempts.'+id;
   return {attempts:(await chrome.storage.session.get(key))[key]?.attempts,calls:(globalThis as any).unreadProviderCalls};
  });
  expect(logged.calls).toBe(0);
  expect(logged.attempts).toMatchObject([{operation:'mail_thread_open',phase:'verified'}]);
  expect(JSON.stringify(logged)).not.toMatch(/threadFixture01|Example Labs|Stale Corp|Application confirmation changed/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
