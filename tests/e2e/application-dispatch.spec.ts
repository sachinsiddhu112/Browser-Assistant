import {stubAgentPlan} from './agent-fixtures';
import {expect,test,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

for(const scenario of ['replaced search','lost posting allocation','replaced form before draft'] as const){
 test('Run task application: '+scenario,async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'assistant-application-dispatch-'));
  const extension=resolve('apps/extension/.output/chrome-mv3-test');
  const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
   args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  try{
   const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
   await context.route('https://www.google.com/search?*',r=>r.fulfill({contentType:'text/html',body:
    '<main><a href="https://example.com/careers/backend"><h3>Acme Backend Engineer posting</h3></a></main>'}));
   await context.route('https://example.com/**',r=>r.fulfill({contentType:'text/html',body:r.request().url().endsWith('/careers/backend')?
    '<main><h1>Backend Engineer</h1><p>Acme · Noida</p><form><label>Full name <input autocomplete="name"></label><label>Email address <input autocomplete="email"></label></form></main>':
    '<main><h1>Start page</h1></main>'}));
   const source=await context.newPage();await source.goto('https://example.com/');
   const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
   await panel.evaluate(async scenario=>{
    const send=chrome.runtime.sendMessage.bind(chrome.runtime);
    await send({type:'SAVE_PROFILE',profile:{firstName:'Fixture',lastName:'Applicant',email:'fixture@example.org',phone:''}});
    const create=chrome.tabs.create.bind(chrome.tabs);
    const state=globalThis as typeof globalThis & {allocations:number;fault:boolean;draftMessages:number};
    state.allocations=0;state.fault=false;state.draftMessages=0;
    chrome.permissions.request=async()=>true;
    chrome.tabs.create=(async(options:chrome.tabs.CreateProperties)=>{
     if(options.url?.includes('/research-staging.html'))state.allocations++;
     const tab=await create(options);
     if(options.url?.includes('/research-staging.html')&&state.fault&&scenario==='lost posting allocation')
      throw Error('Fixture lost the posting tab acknowledgment');
     return tab;
    }) as typeof chrome.tabs.create;
    chrome.runtime.sendMessage=(async (message:{type?:string;expectedTab?:{id:number;documentId?:string}})=>{
     if(message.type==='DRAFT_PROFILE'){
      state.draftMessages++;
      if(scenario==='replaced form before draft'&&message.expectedTab){
       if(!message.expectedTab.documentId)throw Error('Profile handoff omitted its verified document');
       const tabId=message.expectedTab.id;
       await new Promise<void>((resolve,reject)=>{
        const loaded=(changedId:number,info:chrome.tabs.TabChangeInfo)=>{
         if(changedId!==tabId||info.status!=='complete')return;
         chrome.tabs.onUpdated.removeListener(loaded);resolve();
        };
        chrome.tabs.onUpdated.addListener(loaded);
        chrome.tabs.reload(tabId).catch(reject);
       });
      }
     }
     return send(message);
    }) as typeof chrome.runtime.sendMessage;
   },scenario);
   const goal='Apply for the Backend Engineer role at Acme in Noida using my saved profile';
   await stubAgentPlan(panel,{[goal]:[{kind:'application_lookup'}]});
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await source.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   const job=panel.getByRole('region',{name:'Job application'});
   const choice=job.getByRole('button',{name:/Acme Backend Engineer posting/});
   await expect(choice).toBeVisible();
   if(scenario==='replaced search'){
    const search=context.pages().find(page=>page.url().startsWith('https://www.google.com/search?'))!;
    await search.reload();
   }
   await panel.evaluate(()=>{(globalThis as typeof globalThis & {fault:boolean}).fault=true});
   await choice.click();
   await expect(panel.getByRole('alert')).toContainText(
    scenario==='replaced search'?'The original search document changed':
    scenario==='lost posting allocation'?'No action was replayed':'The approved form document changed',
   );
   await expect(panel.getByRole('region',{name:'Form draft'})).toHaveCount(0);
   if(scenario==='lost posting allocation')await expect(choice).toHaveCount(0);
   if(scenario==='replaced form before draft'){
    const form=context.pages().find(page=>page.url().endsWith('/careers/backend'))!;
    await expect(form.getByLabel('Full name')).toHaveValue('');
   }
   const result=await panel.evaluate(async()=>{
    const {allocations,draftMessages}=globalThis as typeof globalThis & {allocations:number;draftMessages:number};
    const storage=await chrome.storage.session.get(null);
    const lane=Object.entries(storage).find(([key])=>key.startsWith('assistant.dispatch.attempts.application.'))?.[1];
    return {allocations,draftMessages,attempts:lane.attempts.map(({operation,phase}:{operation:string;phase:string})=>[operation,phase]),privateRow:JSON.stringify(lane)};
   });
   expect(result.allocations).toBe(scenario==='replaced search'?1:2);
   expect(result.draftMessages).toBe(scenario==='replaced form before draft'?1:0);
   expect(result.attempts).toEqual([
    ['application_tab_create','verified'],['application_navigate','verified'],
    ['application_tab_create',scenario==='replaced search'?'not_dispatched':scenario==='lost posting allocation'?'uncertain':'verified'],
    ...(scenario==='replaced form before draft'?[['application_navigate','verified']]:[]),
   ]);
   expect(result.privateRow).not.toMatch(/example\.|Acme|research-staging|https|Fixture Applicant/);
  }finally{await context.close();await rm(dir,{recursive:true,force:true})}
 });
}
