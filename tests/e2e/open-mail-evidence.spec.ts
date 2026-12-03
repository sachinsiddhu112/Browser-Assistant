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
