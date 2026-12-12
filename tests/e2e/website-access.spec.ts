import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

async function stubAgent(panel:import('@playwright/test').Page){
 await panel.evaluate(()=>{
  const g=globalThis as any;
  g.agentPrompts=0;
  Object.defineProperty(g,'LanguageModel',{configurable:true,value:{
   availability:async()=> 'available',
   create:async()=>({destroy(){},prompt:async(raw:string)=>{
    g.agentPrompts++;
    const {goal,observation,candidates}=JSON.parse(raw);
    if(goal.startsWith('Open ')){
     if(candidates.length)return JSON.stringify({decision:{kind:'navigate',candidate:candidates[0].id}});
     return JSON.stringify({decision:{kind:'resolve',name:'YouTube',placement:'new'}});
    }
    if(goal==='Go back')return JSON.stringify({decision:{kind:'tab',operation:'back'}});
    if(goal==='Mute this tab')return JSON.stringify({decision:{kind:'tab',operation:'mute'}});
    if(!observation.text?.length)throw Error('Expected permitted visible text');
    return JSON.stringify({decision:{kind:'finish',status:'done',message:'Observed '+observation.text[0]}});
   }}),
  }});
 });
}

test('broad access is optional and revocable; checkout content does not reach the planner',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-website-access-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:
   r.request().url().endsWith('/portal')?'<main><h1>Private checkout fixture</h1><input autocomplete="cc-number" value="4111111111111111"></main>':'<main><h1>Public page</h1></main>'}));
  const site=await context.newPage();await site.goto('https://example.com/portal');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  // Reload once with permission APIs wrapped at document start. The Chrome
  // dialog itself is not being automated: these are UI intent assertions.
  await panel.addInitScript(()=>{
   const g=globalThis as any;
   g.accessFixture={broad:false,requests:[],removals:[],cloud:0};
   chrome.permissions.contains=async()=>g.accessFixture.broad;
   chrome.permissions.request=async scope=>{g.accessFixture.requests.push(scope);g.accessFixture.broad=true;return true};
   chrome.permissions.remove=async scope=>{g.accessFixture.removals.push(scope);g.accessFixture.broad=false;return true};
   g.fetch=async()=>{g.accessFixture.cloud++;throw Error('Private content must never reach the planner')};
  });
  await panel.reload();
  const state=()=>panel.evaluate(()=>(globalThis as any).accessFixture);
  await panel.setViewportSize({width:280,height:800});
  await panel.getByRole('button',{name:'Open configuration'}).click();
  const row=panel.getByRole('group',{name:'Assistant settings'});
  const access=row.getByRole('button',{name:'Website access'});
  const saved=row.getByRole('button',{name:'Saved details'});
  const tools=row.getByRole('button',{name:'More tools'});
  const panels=panel.locator('.tool-section:visible');
  await expect(panels).toHaveCount(0);
  await expect(row.getByRole('button')).toHaveCount(3);
  const positions=await row.getByRole('button').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().top));
  expect(positions).toHaveLength(3);
  expect(new Set(positions).size).toBe(1);
  const result=panel.locator('.result-message');
  await expect(result).toBeVisible();
  expect(await result.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(14);
  await saved.click();
  await expect(saved).toHaveAttribute('aria-expanded','true');
  await expect(panel.getByRole('region',{name:'Saved details'})).toBeVisible();
  await tools.click();
  await expect(saved).toHaveAttribute('aria-expanded','false');
  await expect(panels).toHaveCount(1);
  await expect(panel.getByRole('button',{name:'Show assistant on page'})).toBeVisible();
  await tools.click();
  await expect(panels).toHaveCount(0);
  await access.click();
  await expect(access).toHaveAttribute('aria-expanded','true');
  await expect(panels).toHaveCount(1);
  await expect(panel.getByRole('heading',{name:'Choose how Browser Assistant can access websites'})).toBeVisible();
  await expect(panel.getByText('Per-site access',{exact:true})).toBeVisible();
  await expect(panel.getByText(/Chrome’s all-sites grant does not exclude those pages/)).toBeVisible();
  expect((await state()).requests).toEqual([]);
  await panel.getByRole('button',{name:'Allow all HTTPS sites'}).click();
  await expect(panel.getByRole('heading',{name:'Choose how Browser Assistant can access websites'})).toHaveCount(0);
  await expect(panel.getByText('All HTTPS sites',{exact:true})).toBeVisible();
  expect((await state()).requests).toEqual([{origins:['https://*/*']}]);
  await stubAgent(panel);
  const submit=async(input:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(input);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector<HTMLFormElement>('form.composer')?.requestSubmit());
  };
  await submit('Summarize this page');
  await expect(panel.getByRole('alert')).toContainText('does not read or operate payment');
  expect((await state()).cloud).toBe(0);
  expect(await panel.evaluate(()=>(globalThis as any).agentPrompts)).toBe(0);
  await site.goto('https://example.com/shop/checkout');
  await submit('Inspect page');
  await expect(panel.getByRole('alert')).toContainText('does not read or operate payment');
  await site.goto('https://example.com/public');
  await submit('Inspect page');
  await expect(panel.locator('.result-message')).toContainText('Observed');
  await panel.getByRole('button',{name:'Turn off all-sites access'}).click();
  await expect(panel.getByText('Per-site access',{exact:true})).toBeVisible();
  expect((await state()).removals).toEqual([{origins:['https://*/*']}]);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('blocked origins override broad site access and prevent local and guided operations',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-origin-blocks-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><h1>Allowed source</h1><a href="https://example.org/secret">Blocked destination</a></main>'}));
  let blockedVisits=0;
  await context.route('https://example.org/**',r=>{blockedVisits++;return r.fulfill({contentType:'text/html',body:'<main><h1>Blocked page</h1></main>'})});
  const source=await context.newPage();
  await source.goto('https://example.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.addInitScript(()=>{chrome.permissions.contains=async()=>true});
  await panel.reload();
  await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'Website access',exact:true}).click();
  const settings=panel.getByRole('region',{name:'Blocked websites'});
  const status=settings.getByRole('status',{name:'Blocked website status'});
  const add=async (url:string)=>{
   await settings.getByRole('textbox',{name:'Website address'}).fill(url);
   await settings.getByRole('button',{name:'Block website'}).click();
   await expect(status).toContainText('is blocked.');
  };
  await expect(panel.getByText('All HTTPS sites',{exact:true})).toBeVisible();
  await add('https://EXAMPLE.ORG/secret?ignore=path');
  await expect(settings.getByText('https://example.org',{exact:true})).toBeVisible();
  await add('www.youtube.com');
  const mock=()=>stubAgent(panel);
  await mock();
  const run=async(command:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(command);
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector<HTMLFormElement>('form.composer')?.requestSubmit());
  };
  await run('Open https://example.org/secret');
  await expect(panel.getByRole('alert')).toContainText('website is blocked');
  expect(blockedVisits).toBe(0);
  await run('Open the link to my payment settings.');
  await expect(panel.locator('.result-message')).toContainText('does not read or operate payment');
  await expect(source).toHaveURL('https://example.com/');
  expect(blockedVisits).toBe(0);

  await run('Open YouTube in a new tab');
  await expect(panel.getByRole('alert')).toContainText('website is blocked');
  expect(context.pages().every(p=>!p.url().startsWith('https://www.youtube.com'))).toBe(true);
  await run('Go back');
  await expect(panel.locator('.result-message')).toContainText('Use Chrome’s Back button');
  await source.goto('https://example.org/manual'); // The user can still navigate manually.
  await panel.evaluate(()=>{globalThis.fetch=async()=>{throw Error('A blocked page must not be sent to the planner')}});
  await run('Summarize this page');
  await expect(panel.getByRole('alert')).toContainText('website is blocked');
  await run('Mute this tab');
  await expect(panel.getByRole('alert')).toContainText('website is blocked');
  await panel.reload();
  await mock();
  await panel.getByRole('button',{name:'Open configuration'}).click();
  await panel.getByRole('button',{name:'Website access',exact:true}).click();
  await settings.getByRole('button',{name:'Remove https://example.org from blocked websites'}).click();
  await expect(status).toContainText('removed');
  await run('Inspect page');
  await expect(panel.locator('.result-message')).toContainText('Observed');
  expect(blockedVisits).toBe(1);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
