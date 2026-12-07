import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('the unmodified build shows only the sign-in screen until an account is verified',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'assistant-account-gate-'));
 const extension=resolve('apps/extension/.output/chrome-mv3');
 const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const origin='https://browser-assistant-api-production.up.railway.app';
  let usageUnavailable=true;
  await context.route(origin+'/accounts/usage',route=>usageUnavailable?route.fulfill({status:503}):
   route.fulfill({json:{remaining:99,resetsAt:'2030-01-01T00:00:00Z'}}));
  await context.route(origin+'/accounts/session',route=>route.fulfill({status:204}));
  const panel=await context.newPage();
  const url='chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html';
  await panel.goto(url);
  const signIn=panel.getByRole('button',{name:'Continue with Google'});
  const command=panel.getByRole('textbox',{name:'Command'});
  await expect(panel.getByRole('heading',{name:'Browser Assistant'})).toBeVisible();
  await expect(signIn).toBeVisible();
  await expect(panel.getByRole('button')).toHaveCount(1);
  await expect(command).toHaveCount(0);
  await worker.evaluate(()=>chrome.storage.session.set({'assistant.account.session':'a'.repeat(43)}));
  await panel.reload();
  await expect(panel.getByRole('alert')).toHaveText('Could not verify your session. Try again.');
  await expect(signIn).toHaveCount(0);
  await expect(command).toHaveCount(0);
  usageUnavailable=false;
  await panel.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(command).toBeVisible();
  await expect(signIn).toHaveCount(0);
  await expect(panel.getByText('99 of 100 cloud requests left.',{exact:false})).toBeVisible();
  await panel.getByRole('button',{name:'Sign out',exact:true}).click();
  await expect(signIn).toBeVisible();
  await expect(command).toHaveCount(0);
 }finally{await context.close();await rm(directory,{recursive:true,force:true})}
});
