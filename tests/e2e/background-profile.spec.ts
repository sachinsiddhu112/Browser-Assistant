import {expect,test,chromium} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

for(const reload of [false,true]){
 test(reload?'background form approval rejects a replaced document':'approved background form fills without switching tabs or submitting',async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'assistant-background-profile-'));
  const extension=resolve('apps/extension/.output/chrome-mv3-test');
  const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
   args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  try{
   const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
   const origin='https://example.org',url=origin+'/application';
   const source=await context.newPage();
   await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<title>Unrelated tab</title>'}));
   await context.route(url,r=>r.fulfill({contentType:'text/html',body:
    '<form method="post" onsubmit="window.submitted=true;return false"><label>First name <input autocomplete="given-name"></label><label>Email <input type="email" autocomplete="email"></label><button>Submit</button></form>'}));
   await source.goto('https://example.com/');
   await worker.evaluate(()=>chrome.storage.local.set({'assistant.contactProfile.v1':{firstName:'Casey',lastName:'',email:'casey@example.com',phone:''}}));
   const panel=await context.newPage();
   await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
   await panel.getByRole('textbox',{name:'Command'}).fill('Open '+url+' in the background and fill the form using my saved details');
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector<HTMLFormElement>('form.composer')?.requestSubmit());
   await expect(panel.getByRole('heading',{name:'Open this form in a background tab?'})).toBeVisible();
   await panel.getByRole('button',{name:'Open and continue'}).click();
   const draft=panel.getByRole('region',{name:'Form draft'});
   await expect(draft.getByRole('textbox',{name:'First name'})).toHaveValue('Casey');
   const form=context.pages().find(page=>page.url()===url)!;
   const active=()=>worker.evaluate(async()=>(await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.url);
   expect(await active()).toBe(source.url());
   await expect(form.getByLabel('First name')).toHaveValue('');
   if(reload)await form.reload();
   await draft.getByRole('button',{name:'Fill these fields'}).click();
   await expect(draft).toBeHidden();
   await expect(form.getByLabel('First name')).toHaveValue(reload?'':'Casey');
   await expect(form.getByLabel('Email')).toHaveValue(reload?'':'casey@example.com');
   expect(await active()).toBe(source.url());
   expect(await form.evaluate(()=>Boolean((window as Window&{submitted?:boolean}).submitted))).toBe(false);
   if(!reload)await expect(panel.locator('.result-message')).toContainText('Filled 2 reviewed fields');
  }finally{await context.close();await rm(dir,{recursive:true,force:true})}
 });
}
