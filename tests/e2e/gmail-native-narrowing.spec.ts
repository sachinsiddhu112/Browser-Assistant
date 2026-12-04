import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {gmailApplicationDateQuery,gmailApplicationNativeSearch} from '../../apps/extension/core/gmail-native-narrowing';
import {captureApplicationEvidence} from '../../apps/extension/core/private-mail';

const inbox='https://mail.google.com/mail/u/0/#inbox';
const day=()=>{
 const date=new Date();
 return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
};
const date=day(),query=gmailApplicationDateQuery(date,'inbox')!;
const searchRoute='#search/'+encodeURIComponent(query);
const widget='<a href="https://accounts.google.com/" aria-label="Google Account: Fixture (mail-fixture@example.test)">Account</a><form role="search"><input type="text" name="q" aria-label="Search mail">'+
 '<button type="submit" aria-label="Search mail">Search</button></form>';
const rendered=(id:string,title:string,href?:string)=>
 '<tr class="zA" data-thread-id="'+id+'"><td><span class="zF">Fixture sender</span>'+
 (href?'<a href="'+href+'">':'')+'<span class="bog">'+title+'</span>'+(href?'</a>':'')+
 '<span class="y2">PRIVATE-NARROWING-FIXTURE</span><time datetime="'+date+'">Today</time></td></tr>';
const list=(...rows:string[])=>'<table>'+rows.join('')+'</table>';
const initial=list(rendered('oldInboxA','Application received: Unrelated Inbox Corp'));
const resultList=list(rendered('searchRowA','Application received: Verified Preview Labs'),
 rendered('searchRowB','Your application confirmation',searchRoute+'/nativeThread01'));
const reply='<h2 class="hP">Your application confirmation</h2>'+
 '<article data-message-id="fixture-body"><time datetime="'+date+'">Today</time><div class="a3s aiL">'+
 '<p>Thank you for applying to Verified Body Studio.</p><p>PRIVATE-NARROWING-BODY</p></div></article>';
const fixture=(outcome:'success'|'stale'|'other_account')=>widget+'<main>'+initial+'</main><script>'+
 'window.submits=0; window.opens=0; const root=document.querySelector("main"),input=document.querySelector("input");'+
 'const route='+JSON.stringify(searchRoute)+',query='+JSON.stringify(query)+',mode='+JSON.stringify(outcome)+';'+
 'function render(){if(location.hash===route+"/nativeThread01"){root.innerHTML='+JSON.stringify(reply)+';return}'+
 'if(location.hash===route&&mode==="success")root.innerHTML='+JSON.stringify(resultList)+';}'+
 'document.querySelector("form").onsubmit=(event)=>{event.preventDefault();window.submits++;'+
 'if(input.value!==query)return; if(mode==="other_account"){history.replaceState(null,"","/mail/u/1/"+route);return;}'+
 'location.hash=route;if(mode==="success")setTimeout(render,500);};'+
 'document.addEventListener("click",(event)=>{const link=event.target.closest("a");if(!link)return;window.opens++;setTimeout(render,120)});'+
 'addEventListener("hashchange",e=>{if(e.oldURL.endsWith("/nativeThread01")&&location.hash===route)setTimeout(render,120)});'+
 '</script>';

test('isolated Gmail-native search rejects stale rows, account drift and replaced controls',async({browser})=>{
 const page=await browser.newPage();
 try{
  for(const mode of ['stale','cloned','other_account','same_slot_account','replaced'] as const){
   await page.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:fixture(mode==='other_account'?'other_account':mode==='replaced'?'success':'stale')}));
   await page.goto('about:blank');await page.goto(inbox);
   const invoke=(phase:Parameters<typeof gmailApplicationNativeSearch>[3])=>page.evaluate(async({script,args})=>{
    const entry=(0,eval)('('+script+')') as typeof gmailApplicationNativeSearch;
    return entry(...args);
   },{script:gmailApplicationNativeSearch.toString(),args:[inbox,query,'c9988856-8c24-42a9-8fd6-dcca65b03853',phase] as const});
   expect(await invoke('capture')).toBe('ready');
   if(mode==='replaced')await page.locator('input').evaluate(node=>node.replaceWith(node.cloneNode()));
   expect(await invoke('dispatch')).toBe(mode==='replaced'?'unavailable':'dispatched');
   if(mode==='same_slot_account')await page.getByRole('link',{name:/Google Account:/}).evaluate(node=>node.setAttribute('aria-label','Google Account: Other (other@example.test)'));
   if(mode==='cloned')await page.locator('main').evaluate(node=>{node.innerHTML=node.innerHTML});
   const expected=mode==='stale'||mode==='cloned'?'pending':'unavailable';
   expect(await invoke('verify')).toBe(expected);
   expect(await invoke('verify')).toBe(expected);
   expect(await page.evaluate(()=>Reflect.get(window,'submits'))).toBe(mode==='replaced'?0:1);
   await page.unrouteAll();
  }
 }finally{await page.close()}
});

test('verified date-filtered Gmail results bind a local receipt shortlist and reject unbound body access',async({browser})=>{
 const page=await browser.newPage();
 try{
  await page.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:fixture('success')}));
  await page.goto(inbox);
  const invoke=(phase:Parameters<typeof gmailApplicationNativeSearch>[3])=>page.evaluate(({script,args})=>{
   const entry=(0,eval)('('+script+')') as typeof gmailApplicationNativeSearch;
   return entry(...args);
  },{script:gmailApplicationNativeSearch.toString(),args:[inbox,query,'f159e625-56db-49aa-a484-fc38cb270ccd',phase] as const});
  expect(await invoke('capture')).toBe('ready');
  expect(await invoke('dispatch')).toBe('dispatched');
  expect(await invoke('verify')).toBe('pending');
  await expect.poll(()=>invoke('verify')).toBe('verified');
  expect(await invoke('account')).toBe('verified');
  const listUrl=page.url();
  const observe=(args:Parameters<typeof captureApplicationEvidence>)=>page.evaluate(({script,args})=>{
   const entry=(0,eval)('('+script+')') as typeof captureApplicationEvidence;
   return entry(...args);
  },{script:captureApplicationEvidence.toString(),args});
  expect(await observe([listUrl,date,null,false,null,{limit:1}])).toBeNull();
  const nextDay=new Date(date+'T00:00:00.000Z');nextDay.setUTCDate(nextDay.getUTCDate()+1);
  const wrongDate=nextDay.toISOString().slice(0,10);
  expect(await observe([listUrl,wrongDate,null,false,null,{limit:1},null,query])).toBeNull();
  const scan=await observe([listUrl,date,null,false,null,{limit:1},null,query]);
  expect(scan).toMatchObject({companies:['Verified Preview Labs'],scanned:2,ambiguous:1});
  expect(scan?.review?.kind).toBe('shortlist');
  if(scan?.review?.kind!=='shortlist')throw Error('Expected shortlist');
  const [approval]=scan.review.reviews;
  expect(await observe([listUrl,date,null,false,null,{limit:1,approved:{...approval,binding:'stale'}},null,query])).toBeNull();
  expect(await page.evaluate(()=>Reflect.get(window,'opens'))).toBe(0);
  expect(await observe([listUrl,date,null,false,null,{limit:1,approved:approval},null,query])).toMatchObject({review:{kind:'clicked'}});
  await expect(page.locator('.a3s')).toContainText('Verified Body Studio');
  expect(await invoke('account')).toBe('verified');
  expect(await observe([page.url(),date,null,true,approval.subject])).toBeNull();
  expect(await observe([page.url(),wrongDate,null,true,approval.subject,null,null,query])).toBeNull();
  expect(await observe([page.url(),date,null,true,approval.subject,null,null,query])).toMatchObject({companies:['Verified Body Studio']});
  expect(await page.evaluate(()=>Reflect.get(window,'opens'))).toBe(1);
  await page.goto(listUrl);
  await expect(page.locator('main')).toContainText('Verified Preview Labs');
  expect(await invoke('account')).toBe('verified');
  expect(await observe([listUrl,date,null,false,null,{limit:1},null,query])).toMatchObject({companies:['Verified Preview Labs']});
  await page.getByRole('link',{name:/Google Account:/}).evaluate(node=>node.setAttribute('aria-label','Google Account: Other (other@example.test)'));
  expect(await invoke('account')).toBe('unavailable');
 }finally{await page.close()}
});

test('Run task uses one approved Gmail date search and a separately approved exact search-result receipt',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-gmail-native-search-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:fixture('success')}));
  const mail=await context.newPage();await mail.goto(inbox);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{Reflect.set(globalThis,'providerCalls',0);globalThis.fetch=async()=>{
   Reflect.set(globalThis,'providerCalls',Reflect.get(globalThis,'providerCalls')+1);throw Error('Private Gmail data must stay local');
  }});
  const command=panel.getByRole('textbox',{name:'Command'});
  const search=panel.getByRole('region',{name:'Website search review'});
  const review=panel.getByRole('region',{name:'Gmail confirmation review'}),result=panel.locator('.result-message');
  const run=async()=>{
   await command.fill("Check today's Gmail job application confirmations and tell me which companies I applied to");
   await mail.bringToFront();await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   await expect(search).toContainText('Narrow Gmail application candidates by date');
  };
  await run();
  await expect(search).toContainText(query);
  expect(await mail.evaluate(()=>Reflect.get(window,'submits'))).toBe(0);
  await search.getByRole('button',{name:'Cancel'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(result).toContainText('Unrelated Inbox Corp');
  expect(await mail.evaluate(()=>Reflect.get(window,'submits'))).toBe(0);
  await run();
  await search.getByRole('button',{name:'Search this website once'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(result).toContainText('Gmail date filter narrowed candidates');
  await expect(result).toContainText('Verified Preview Labs');
  await expect(result).not.toContainText('Unrelated Inbox Corp');
  await expect(mail).toHaveURL(inbox.replace('#inbox',searchRoute));
  expect(await mail.evaluate(()=>Reflect.get(window,'submits'))).toBe(1);
  expect(await mail.evaluate(()=>Reflect.get(window,'opens'))).toBe(0);
  const scan=await panel.evaluate(async()=>{
   const {id}=await chrome.windows.getCurrent();
   const key='assistant.dispatch.attempts.'+id;
   return (await chrome.storage.session.get(key))[key]?.attempts;
  });
  expect(scan).toMatchObject([{operation:'mail_native_search',phase:'verified'}]);
  await panel.getByRole('button',{name:'Review ambiguous confirmations on this Gmail page'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(review).toContainText('Opening this message may mark it as read');
  expect(await mail.evaluate(()=>Reflect.get(window,'opens'))).toBe(0);
  await review.getByRole('button',{name:'Open this message'}).evaluate((el:HTMLButtonElement)=>el.click());
  await expect(result).toContainText('Verified Preview Labs, Verified Body Studio');
  expect(await mail.evaluate(()=>Reflect.get(window,'opens'))).toBe(1);
  await expect(mail).toHaveURL(inbox.replace('#inbox',searchRoute));
  const state=await panel.evaluate(async()=>{
   const {id}=await chrome.windows.getCurrent();
   const session=await chrome.storage.session.get(null);
   return {calls:Reflect.get(window,'providerCalls'),session,attempts:session['assistant.dispatch.attempts.'+id]?.attempts};
  });
  expect(state.calls).toBe(0);
  expect(state.attempts).toMatchObject([{operation:'mail_thread_open',phase:'verified'},{operation:'navigate',phase:'verified'}]);
  await expect(result).not.toContainText('return to the inbox could not be verified');
  expect(JSON.stringify(state.session)).not.toMatch(/after:|mail-fixture@example.test|nativeThread01|PRIVATE-NARROWING|Verified Body Studio|Verified Preview Labs/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
