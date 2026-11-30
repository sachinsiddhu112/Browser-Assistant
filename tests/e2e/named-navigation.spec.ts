import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('named navigation opens the right tab, reviews unknown sites and obeys blocked origins',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-named-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  // Attach Playwright to the background-created tab before its first network request.
  await worker.evaluate(()=>{
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(!options.url?.startsWith('https://mail.google.com/')&&!options.url?.startsWith('https://www.google.com/search?'))return create(options);
    const tab=await create({...options,url:'about:blank'});
    await new Promise(resolve=>setTimeout(resolve,500));
    return chrome.tabs.update(tab.id!,{url:options.url});
   };
  });
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original page</main>'}));
  await context.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main>Confirmed destination</main>'}));
  let mailVisits=0;
  await context.route('https://mail.google.com/**',r=>{mailVisits++;return r.fulfill({status:302,headers:{Location:'https://accounts.google.com/signin'}})});
  await context.route('https://accounts.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<main>Sign in fixture</main>'}));
  await context.route('https://www.google.com/search?**',r=>r.fulfill({contentType:'text/html',body:'<main><a href="https://example.org/"><h3>Forgeworks official site</h3></a><a href="https://example.com/other"><h3>Another possible site</h3></a></main>'}));
  const source=await context.newPage();await source.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('Website navigation should not require the planner')}});
  const run=async(command:string,active=source)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await active.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  const mailTab=context.waitForEvent('page');
  await run('Could you pull up Gmail in a new tab?');
  const mail=await mailTab;
  await expect(mail).toHaveURL('https://accounts.google.com/signin');
  await expect(panel.locator('.result-message')).toContainText('in a new tab');
  await expect(source).toHaveURL('https://example.com/');
  const total=context.pages().length;
  await run('Open the Forgeworks website in the same tab');
  const choice=panel.getByRole('region',{name:'Website choices'});
  await expect(choice).toBeVisible();
  await expect(source).toHaveURL('https://example.com/');
  await expect.poll(()=>context.pages().length).toBe(total);
  await source.bringToFront();
  await choice.getByRole('button',{name:/Forgeworks official site/}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(source).toHaveURL('https://example.org/');
  await expect(panel.locator('.result-message')).toContainText('in this tab');
  expect(context.pages()).toHaveLength(total);
  await worker.evaluate(()=>chrome.storage.local.set({'assistant.blockedOrigins':['https://mail.google.com']}));
  await run('Open Gmail in a new tab');
  await expect(panel.locator('.result-message')).toContainText('website is blocked');
  expect(mailVisits).toBe(1);
  expect(context.pages()).toHaveLength(total);
  await worker.evaluate(()=>chrome.storage.local.remove('assistant.blockedOrigins'));
  await context.unroute('https://mail.google.com/**');
  const subjects=Array.from({length:6},(_,i)=>'<tr class="zA"><td><span class="yP">Sender '+(i+1)+'</span><span class="bog">Subject '+(i+1)+'</span><span class="y2">Snippet '+(i+1)+'</span></td></tr>').join('');
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><table>'+subjects+'</table></main>'}));
  await run('Open Gmail in new tab and read first five mails');
  const review=panel.getByRole('region',{name:'Website access review'});
  await expect(review).toContainText('read first five mails');
  await expect(review).toContainText('stay on this device');
  await panel.evaluate(()=>{chrome.permissions.request=async()=>true});
  await source.bringToFront();
  await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(panel.locator('.result-message')).toContainText('Visible email previews (5 of 5 requested)');
  await expect(panel.locator('.result-message')).toContainText('Subject 5');
  await expect(panel.locator('.result-message')).not.toContainText('Subject 6');
  const storage=await worker.evaluate(()=>chrome.storage.session.get(null));
  expect(JSON.stringify(storage)).not.toContain('Subject 5');
  await expect(source).toHaveURL('https://example.org/');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
