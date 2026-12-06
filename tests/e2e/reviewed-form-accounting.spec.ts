import {chromium,expect,test} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('approved saved details cannot claim a verified fill after the site reverts a previously entered field',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-form-accounting-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const site=await context.newPage();
  await site.route('https://example.com/form',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><main><form method="post">
   <label>Full name <input id="name" autocomplete="name"></label>
   <label>Email address <input id="email" type="email" autocomplete="email"></label>
   <button type="submit">Submit application</button></form></main>
   <script>
    const nameInput=document.getElementById('name'),emailInput=document.getElementById('email');
    let inputs=0;document.querySelector('form').addEventListener('input',()=>document.body.dataset.inputs=String(++inputs));
    emailInput.addEventListener('input',()=>{nameInput.value=''});
    document.querySelector('form').addEventListener('submit',(e)=>{e.preventDefault();document.body.dataset.submitted='yes'});
   </script>`}));
  await site.goto('https://example.com/form');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await site.bringToFront();
  const draft=await panel.evaluate(async()=>{
   const saved=await chrome.runtime.sendMessage({type:'SAVE_PROFILE',profile:{firstName:'Fixture',lastName:'Applicant',email:'fixture@example.org',phone:''}});
   if(!saved.ok)throw Error(saved.error);
   return chrome.runtime.sendMessage({type:'DRAFT_PROFILE'});
  });
  expect(draft.ok).toBe(true);
  expect(draft.session.phase).toBe('waiting-confirmation');
  await expect(site.getByLabel('Full name')).toHaveValue('');
  await expect(site.getByLabel('Email address')).toHaveValue('');
  const approve=(id:string)=>panel.evaluate(sessionId=>chrome.runtime.sendMessage({type:'APPROVE_GUIDED',sessionId}),id);
  const response=await approve(draft.session.id);
  expect(response.ok).toBe(true);
  expect(response.session.phase).toBe('error');
  expect(response.session.message).toContain('Nothing was replayed.');
  expect((await approve(draft.session.id)).ok).toBe(false);
  await expect(site.getByLabel('Full name')).toHaveValue('');
  await expect(site.getByLabel('Email address')).toHaveValue('fixture@example.org');
  await expect(site.locator('body')).toHaveAttribute('data-inputs','2');
  expect(await site.locator('body').getAttribute('data-submitted')).toBeNull();
  const attempts=await panel.evaluate(async()=>{
   const all=await chrome.storage.session.get(null);
   return Object.entries(all).find(([key])=>key.startsWith('assistant.dispatch.attempts.guided.'))?.[1];
  });
  expect(attempts.attempts).toEqual([expect.objectContaining({operation:'guided_profile_fill',phase:'uncertain'})]);
  expect(JSON.stringify(attempts)).not.toMatch(/example\.|Fixture Applicant|https/);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('verified profile count excludes stale, replaced or reverted fields and does not emit input',async({page})=>{
 const {inspectProfileForm}=await import('../../apps/extension/core/profile');
 const url='https://example.com/profile-fixture';
 await page.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:`<!doctype html><form action="/profile-fixture" method="post">
  <label>Full name <input id="name"></label>
  <label>Email address <input id="email" type="email"></label></form>`}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.profileProbe=('+inspectProfileForm.toString()+')'});
 const evidence=await page.evaluate(url=>{
  const probe=(globalThis as typeof globalThis & {profileProbe:typeof inspectProfileForm}).profileProbe;
  const review=probe();
  if(review.kind!=='profile-fields')throw Error('Expected fields');
  const approved=review.fields.map(({slot,...row})=>({...row,slot,value:slot==='email'?'casey@example.org':'Casey Fixture'}));
  let inputs=0;document.addEventListener('input',()=>inputs++);
  const name=document.querySelector<HTMLInputElement>('#name')!;
  const email=document.querySelector<HTMLInputElement>('#email')!;
  const revertName=()=>{name.value=''};
  email.addEventListener('input',revertName);
  const reverted=probe(approved,'write',url);
  const revertedProof=probe(approved,'verify',url);
  email.removeEventListener('input',revertName);email.value='';
  const intact=probe(approved,'write',url);
  const intactProof=probe(approved,'verify',url);
  const replacement=name.cloneNode(true) as HTMLInputElement;
  replacement.value=name.value;name.replaceWith(replacement);
  const replacedProof=probe(approved,'verify',url);
  const previousRouteProof=probe(approved,'verify','https://example.com/old');
  return {reverted,revertedProof,intact,intactProof,replacedProof,previousRouteProof,inputs};
 },url);
 expect(evidence).toEqual({
  reverted:{kind:'profile-filled',count:2},revertedProof:{kind:'profile-verified',count:1},
  intact:{kind:'profile-filled',count:2},intactProof:{kind:'profile-verified',count:2},
  replacedProof:{kind:'profile-verified',count:1},previousRouteProof:{kind:'profile-verified',count:0},inputs:4,
 });
 expect(JSON.stringify(evidence)).not.toMatch(/casey@example|Casey Fixture/);
});

test('a changed action on the same live form cannot reuse a reviewed generic field identity',async({page})=>{
 const {readGuidedViewport}=await import('../../apps/extension/core/guided-page');
 const url='https://example.com/guided-fixture';
 await page.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:
  '<!doctype html><form action="/draft" method="post"><label>Nickname <input></label></form>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.guidedProbe=('+readGuidedViewport.toString()+')'});
 const result=await page.evaluate(url=>{
  const probe=(globalThis as typeof globalThis & {guidedProbe:typeof readGuidedViewport}).guidedProbe;
  const form=document.querySelector('form')!;
  const field=document.querySelector('input')!;
  const review=probe();
  if(review.kind!=='snapshot'||review.fields.length!==1)throw Error('Expected one reviewed field');
  const items=review.fields.map(row=>({...row,value:'Fixture nickname'}));
  let inputs=0;field.addEventListener('input',()=>inputs++);
  form.action='/changed-destination';
  let rejected=false;
  try{probe({type:'fill',items,expectedHref:url})}catch{rejected=true}
  const unchanged=field.value==='';
  // A new explicitly reviewed field may proceed, but a later method change
  // still invalidates delivery proof for that previously verified target.
  const next=probe();
  if(next.kind!=='snapshot')throw Error('Expected new review');
  const newItems=next.fields.map(row=>({...row,value:'Fixture nickname'}));
  const result=probe({type:'fill',items:newItems,expectedHref:url});
  const intact=probe({type:'verify_fill',items:newItems,expectedHref:url});
  form.method='get';
  const stale=probe({type:'verify_fill',items:newItems,expectedHref:url});
  return {rejected,unchanged,inputs,result,intact,stale};
 },url);
 expect(result).toEqual({
  rejected:true,unchanged:true,inputs:1,result:{kind:'filled',count:1},
  intact:{kind:'fill-verified',count:1},stale:{kind:'fill-verified',count:0},
 });
});
