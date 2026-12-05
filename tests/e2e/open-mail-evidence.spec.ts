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

test('a bounded unread Gmail shortlist seeks separate approval and never opens a declined message',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-mail-shortlist-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const inbox='https://mail.google.com/mail/u/0/#inbox';
  const date=new Date(),today=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:
   '<!doctype html><main></main><script>'+
   'const keys=["threadFixture01","threadFixture02","threadFixture03"], companies=["Example Labs","Sample Corp","Other Systems"];'+
   'const label=n=>"Application confirmation "+(n+1),main=document.querySelector("main");'+
   'function render(){const n=keys.indexOf(location.hash.split("/")[1]);'+
   'if(n>=0){main.innerHTML=\'<h2 class="hP">\'+label(n)+\'</h2><article data-message-id="receipt"><time datetime="'+today+'">Today</time><div class="a3s aiL"><p>Thank you for applying to \'+companies[n]+\' for the developer role.</p></div></article>\';return}'+
   'main.innerHTML="<table>"+keys.map((key,n)=>sessionStorage.getItem(key)?"":\'<tr class="zA zE"><td><a href="#inbox/\'+key+\'" data-key="\'+key+\'"><span class="bog">\'+label(n)+\'</span></a></td></tr>\').join("")+"</table>";'+
   'for(const a of main.querySelectorAll("[data-key]"))a.addEventListener("click",()=>sessionStorage.setItem(a.dataset.key,"opened"));}'+
   'addEventListener("hashchange",render);render();</script>'}));
  const mail=await context.newPage();await mail.goto(inbox);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.assign(globalThis,{batchModelCalls:0});
   globalThis.fetch=async()=>{(globalThis as any).batchModelCalls++;throw Error('Gmail stays local')};
  });
  const review=panel.getByRole('region',{name:'Unread Gmail message review'}),result=panel.locator('.result-message');
  const approvals=()=>mail.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('threadFixture')).sort());
  await panel.getByRole('textbox',{name:'Command'}).fill('Review two unread Gmail application confirmations');
  await mail.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(review).toContainText('Application confirmation 1');
  expect(await approvals()).toEqual([]);
  await review.getByRole('button',{name:'Open this message'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(review).toContainText('Application confirmation 2');
  await expect(mail).toHaveURL(inbox);
  expect(await approvals()).toEqual(['threadFixture01']);
  await review.getByRole('button',{name:'Cancel'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(result).toContainText('Opened 1 of 2');
  await expect(result).toContainText('Confirmed receipt by Example Labs');
  expect(await approvals()).toEqual(['threadFixture01']);
  expect(await panel.evaluate(()=>(globalThis as any).batchModelCalls)).toBe(0);
  const attempts=await panel.evaluate(async()=>{
   const key='assistant.dispatch.attempts.'+(await chrome.windows.getCurrent()).id;
   return (await chrome.storage.session.get(key))[key]?.attempts;
  });
  expect(attempts).toMatchObject([{operation:'mail_thread_open',phase:'verified'},{operation:'navigate',phase:'verified'}]);
  expect(JSON.stringify(attempts)).not.toMatch(/threadFixture01|Example Labs|Application confirmation/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('ambiguous Gmail previews lead only to separately reviewed local body evidence',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-gmail-ambiguous-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const inbox='https://mail.google.com/mail/u/0/#inbox';
  const date=new Date(),today=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  await context.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
   <main><table>
    <tr class="zA zE"><td><a id="receipt" href="#inbox/ambiguousThread01"><span class="bog">A portal sent a receipt</span></a>
    <span class="y2">We received your application. PRIVATE-PREVIEW-FIXTURE</span><time datetime="${today}">Today</time></td></tr>
    <tr class="zA zE"><td><a href="#inbox/completeThread001"><span class="bog">Application received: Verified Corp</span></a>
    <time datetime="${today}">Today</time></td></tr>
    <tr class="zA zE"><td><span class="bog">Application received: Disputed Corp</span>
    <span class="y2">Thank you for applying to Rival Corp.</span>
    <span class="xW" aria-label="Today, 9:00 AM">9:00 AM</span></td></tr>
   </table></main>
   <script>
    window.opens=0;
    document.querySelector('#receipt').addEventListener('click',event=>{
     event.preventDefault();
     window.opens++;location.hash='#inbox/ambiguousThread01';
     document.querySelector('main').innerHTML='<h2 class="hP">A portal sent a receipt</h2>'+
      '<article data-message-id="receipt"><time datetime="${today}">Today</time><div class="a3s aiL">'+
      '<p>Thank you for applying to Example Labs for the developer role.</p><p>PRIVATE-BODY-FIXTURE</p></div></article>';
    });
   </script>`}));
  const mail=await context.newPage();await mail.goto(inbox);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{Object.assign(globalThis,{mailRequests:0});
   globalThis.fetch=async()=>{(globalThis as any).mailRequests++;throw Error('Private evidence must stay local')};
  });
  await panel.getByRole('textbox',{name:'Command'}).fill("Check today's Gmail job application confirmations and tell me which companies I applied to");
  await mail.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('Verified Corp');
  await expect(panel.locator('.result-message')).toContainText('Message bodies were not inspected');
  await expect(panel.locator('.result-message')).toContainText('Conflicting preview evidence: 0 date, 1 employer.');
  await expect(panel.locator('.result-message')).not.toContainText('Disputed Corp');
  expect(await mail.evaluate(()=>(window as any).opens)).toBe(0);
  await panel.getByRole('button',{name:'Review ambiguous confirmations on this Gmail page'}).evaluate((el:HTMLButtonElement)=>el.click());
  const review=panel.getByRole('region',{name:'Gmail confirmation review'});
  await expect(review).toContainText('A portal sent a receipt');
  await expect(review).toContainText('may mark it as read');
  await expect(review).not.toContainText('Private');
  expect(await mail.evaluate(()=>(window as any).opens)).toBe(0);
  await review.getByRole('button',{name:'Open this message'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(panel.locator('.result-message')).toContainText('Verified Corp, Example Labs');
  await expect(panel.locator('.result-message')).toContainText('The original scan checked 3 previews across 1 page.');
  await expect(panel.locator('.result-message')).toContainText('1 possible confirmation body was not opened.');
  await expect(mail).toHaveURL(inbox+'/ambiguousThread01');
  expect(await mail.evaluate(()=>(window as any).opens)).toBe(1);
  const state=await panel.evaluate(async()=>({calls:(globalThis as any).mailRequests,session:await chrome.storage.session.get(null)}));
  expect(state.calls).toBe(0);
  expect(JSON.stringify(state.session)).not.toMatch(/Example Labs|PRIVATE-|ambiguousThread01|A portal sent a receipt/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('Run task can approve frozen receipt candidates across exact Gmail page routes',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-gmail-pages-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const inbox='https://mail.google.com/mail/u/0/#inbox',page2=inbox+'/p2';
  const date=new Date(),today=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  await context.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html>
   <main></main><script>
    const main=document.querySelector('main'),keys=['threadPage001','threadPage002'],subjects=['First portal receipt','Second portal receipt'];
    const date='<time datetime="${today}">Today</time>';
    const receipt=(i)=>'<tr class="zA zE"><td><a class="receipt" href="#inbox/'+keys[i]+'"><span class="bog">'+subjects[i]+'</span></a>'+
     '<span class="y2">We received your application. PRIVATE-PREVIEW</span>'+date+'</td></tr>';
    function render(){
     const suffix=location.hash.split('/')[1],i=keys.indexOf(suffix);
     if(i>=0){
      main.innerHTML='<h2 class="hP">'+subjects[i]+'</h2><article data-message-id="fixture">'+date+
       '<div class="a3s aiL"><section><h3>Application details</h3><p>Employer: '+['First Labs','Second Labs'][i]+
       '</p><p>Application status: Received</p></section></div></article>';
      return;
     }
     const second=suffix==='p2';
     main.innerHTML='<div class="Dj">'+(second?'3-3 of 3':'1-2 of 3')+'</div><table>'+receipt(second?1:0)+
      (second?'':'<tr class="zA"><td><span class="bog">Application received: Preview Corp</span>'+date+'</td></tr>')+
      '</table>'+(second?'':'<button id="older" aria-label="Older">Older</button>');
     main.querySelector('#older')?.addEventListener('click',()=>{location.hash='#inbox/p2'});
     main.querySelector('.receipt').addEventListener('click',()=>{sessionStorage.opened=(sessionStorage.opened??'')+(second?'2':'1')});
    }
    addEventListener('hashchange',render);render();
   </script>`}));
  const mail=await context.newPage();await mail.goto(inbox);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{Object.assign(globalThis,{mailRequests:0});
   globalThis.fetch=async()=>{(globalThis as any).mailRequests++;throw Error('Private evidence must stay local')};
  });
  const result=panel.locator('.result-message');
  const opened=()=>mail.evaluate(()=>sessionStorage.opened??'');
  await panel.getByRole('textbox',{name:'Command'}).fill("Check today's Gmail job application confirmations and tell me which companies I applied to");
  await mail.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(result).toContainText('2 pages');
  await expect(mail).toHaveURL(page2);
  expect(await opened()).toBe('');
  await panel.getByRole('button',{name:'Review ambiguous confirmations from scanned Gmail pages'}).evaluate((el:HTMLButtonElement)=>el.click());
  const review=panel.getByRole('region',{name:'Gmail confirmation review'});
  await expect(review).toContainText('First portal receipt');
  await expect(mail).toHaveURL(inbox);
  expect(await opened()).toBe('');
  await review.getByRole('button',{name:'Open this message'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(review).toContainText('Second portal receipt');
  await expect(mail).toHaveURL(page2);
  expect(await opened()).toBe('1');
  await review.getByRole('button',{name:'Cancel'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(result).toContainText('Preview Corp, First Labs');
  await expect(result).toContainText('The next message was not opened.');
  expect(await opened()).toBe('1');
  const privateState=await panel.evaluate(async()=>({requests:(globalThis as any).mailRequests,session:await chrome.storage.session.get(null)}));
  expect(privateState.requests).toBe(0);
  expect(JSON.stringify(privateState.session)).not.toMatch(/PRIVATE-PREVIEW|First Labs|Second Labs|threadPage001|First portal receipt/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('Run task verifies only expanded Gmail thread evidence without unfolding or opening anything',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-visible-thread-mail-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const mail=await context.newPage(),panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const today=await panel.evaluate(()=>{
   Object.assign(globalThis,{mailRequests:0});
   globalThis.fetch=async()=>{(globalThis as any).mailRequests++;throw Error('Private messages must stay local')};
   const date=new Date();
   return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  });
  const message=(id:string,company:string,attrs='',definition=false)=>
   '<article data-message-id="'+id+'" '+attrs+'><time datetime="'+today+'">Today</time><div class="a3s aiL">'+
   (definition?'<section><h3>Submission summary</h3><dl><dt>Hiring organization</dt><dd>'+company+
    '</dd><dt>Submission status</dt><dd>Received</dd></dl></section>':'<p>Thank you for applying to '+company+'.</p>')+
   '<p>PRIVATE-THREAD-TEXT</p></div></article>';
  let loads=0;
  await context.route('https://mail.google.com/**',r=>{loads++;return r.fulfill({contentType:'text/html',body:
   '<main><h2 class="hP">Receipt thread</h2>'+
   message('rendered1','Amber Labs')+ message('rendered2','Quiet Works','',true)+message('collapsed1','Hidden Corp','hidden')+
   '<button aria-expanded="false" onclick="document.querySelector(\'[data-message-id=collapsed1]\').hidden=false">Expand older messages</button></main>'});});
  const url='https://mail.google.com/mail/u/0/#all/visibleThread999';
  await mail.goto(url);
  await panel.getByRole('textbox',{name:'Command'}).fill("Check visible messages in this Gmail thread for today's application confirmations");
  await mail.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const result=panel.locator('.result-message');
  await expect(result).toContainText('Checked 2 already expanded Gmail message bodies');
  await expect(result).toContainText('Amber Labs, Quiet Works');
  await expect(result).toContainText('Collapsed or unloaded messages were not inspected');
  await expect(result).not.toContainText(/Hidden Corp|PRIVATE-THREAD-TEXT/);
  await expect(mail.locator('[data-message-id="collapsed1"]')).toBeHidden();
  await expect(mail).toHaveURL(url);
  expect(loads).toBe(1);
  const state=await panel.evaluate(async()=>({calls:(globalThis as any).mailRequests,session:await chrome.storage.session.get(null)}));
  expect(state.calls).toBe(0);
  expect(JSON.stringify(state.session)).not.toMatch(/Amber Labs|Quiet Works|visibleThread999|PRIVATE-THREAD-TEXT/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('daily Gmail summary reviews same-subject ATS candidates without trusting a stale matching subject',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-duplicate-receipt-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const mail=await context.newPage(),panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const today=await panel.evaluate(()=>{
   Object.assign(globalThis,{mailRequests:0});
   globalThis.fetch=async()=>{(globalThis as any).mailRequests++;throw Error('Mailbox evidence cannot be sent to a provider')};
   const date=new Date();
   return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  });
  const url='https://mail.google.com/mail/u/0/#inbox';
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:
   '<main></main><script>'+
   'const today='+JSON.stringify(today)+',keys=["atsReceipt101","atsReceipt102"],senders=["Acme Hiring","Rival Hiring"],main=document.querySelector("main");'+
   'const stamp=\'<time datetime="\'+today+\'">Today</time>\';'+
   'function list(){main.innerHTML=\'<table>\'+keys.map((k,i)=>\'<tr class="zA zE"><td><span class="zF">\'+senders[i]+\'</span>\'+ '+
   '\'<a href="#inbox/\'+k+\'"><span class="bog">We received your application</span></a><span class="y2">Thank you for your application.</span>\'+stamp+\'</td></tr>\').join("")+\'</table>\';'+
   'main.querySelectorAll("a").forEach(a=>a.onclick=event=>{event.preventDefault();const i=keys.indexOf(a.hash.split("/").at(-1));'+
   'localStorage.setItem("opens",JSON.stringify([...JSON.parse(localStorage.getItem("opens")||"[]"),i]));location.hash=a.hash;'+
   'body(1,"Wrong Stale Company");setTimeout(()=>{if(location.hash===a.hash)body(i,i===0?"Example Labs":"Rival Corp")},420);});}'+
   'function body(i,employer){main.innerHTML=\'<h2 class="hP">We received your application</h2><article data-message-id="actual-\'+i+\'">\'+stamp+'+
   '\'<span class="gD">\'+senders[i]+\'</span><div class="a3s aiL"><p>Thank you for applying to \'+employer+\'.</p></div></article>\';}'+
   'list();window.addEventListener("hashchange",()=>{if(location.hash==="#inbox")list()});</script>'}));
  await mail.goto(url);
  await panel.getByRole('textbox',{name:'Command'}).fill("Check today's Gmail job application confirmations and tell me which companies I applied to");
  await mail.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const result=panel.locator('.result-message');
  await expect(result).toContainText('2 possible confirmations lacked verified evidence');
  await panel.getByRole('button',{name:'Review ambiguous confirmations on this Gmail page'}).evaluate((el:HTMLButtonElement)=>el.click());
  const review=panel.getByRole('region',{name:'Gmail confirmation review'});
  await expect(review).toContainText('From Acme Hiring');
  expect(await mail.evaluate(()=>localStorage.getItem('opens'))).toBeNull();
  await review.getByRole('button',{name:'Open this message'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(review).toContainText('From Rival Hiring');
  expect(await mail.evaluate(()=>localStorage.getItem('opens'))).toBe('[0]');
  await review.getByRole('button',{name:'Cancel'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(result).toContainText('Example Labs');
  await expect(result).not.toContainText(/Wrong Stale Company|Rival Corp/);
  await expect(result).toContainText('1 possible confirmation body was not opened');
  await expect(mail).toHaveURL(url);
  expect(await mail.evaluate(()=>localStorage.getItem('opens'))).toBe('[0]');
  const state=await panel.evaluate(async()=>({calls:(globalThis as any).mailRequests,session:await chrome.storage.session.get(null)}));
  expect(state.calls).toBe(0);
  expect(JSON.stringify(state.session)).not.toMatch(/Example Labs|atsReceipt10|Rival Hiring|Wrong Stale Company/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('on-device Gmail extraction accepts witnessed evidence and rejects fabricated names',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-mail-semantic-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const today=await panel.evaluate(()=>{
   const fixture={mode:'valid',local:0,remote:0};
   Object.assign(globalThis,{mailSemanticFixture:fixture});
   globalThis.fetch=async()=>{fixture.remote++;throw Error('Unexpected network request')};
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=>fixture.mode==='unavailable'?'unavailable':'available',
    create:async()=>({destroy(){},prompt:async(payload:string)=>{
     fixture.local++;
     if(JSON.parse(payload).excerpts.length!==2)throw Error('Expected bounded evidence');
     return JSON.stringify({classification:'application_received',employer:fixture.mode==='valid'?'Cedar Systems':'Invented Corp',
      employerRef:1,confirmationRef:0});
    }}),
   }});
   const date=new Date();
   return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  });
  const url='https://mail.google.com/mail/u/0/#inbox/threadFixture01';
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:
   `<main><h2 class="hP">Candidate portal receipt</h2><article data-message-id="message-one">
   <time datetime="${today}">Today</time><div class="a3s aiL">
   <p>We acknowledge receipt of your job application.</p><p>Hiring organisation: Cedar Systems.</p>
   <p>IRRELEVANT-SYNTHETIC-TEXT</p></div></article></main>`}));
  const mail=await context.newPage();await mail.goto(url);
  const result=panel.locator('.result-message');
  for(const mode of ['valid','invalid','unavailable']){
   await panel.evaluate(mode=>{(globalThis as any).mailSemanticFixture.mode=mode},mode);
   await panel.getByRole('textbox',{name:'Command'}).fill('Check this Gmail message for an application confirmation');
   await mail.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(result).toContainText(mode==='valid'?'confirms receipt by Cedar Systems':'did not provide a verified employer');
   await expect(mail).toHaveURL(url);
  }
  const state=await panel.evaluate(async()=>({calls:(globalThis as any).mailSemanticFixture,session:await chrome.storage.session.get(null)}));
  expect(state.calls).toMatchObject({local:2,remote:0});
  expect(JSON.stringify(state.session)).not.toMatch(/Cedar Systems|Invented Corp|IRRELEVANT-SYNTHETIC-TEXT/);
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
