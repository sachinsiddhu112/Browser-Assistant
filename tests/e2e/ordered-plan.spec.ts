import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

const extension=resolve('apps/extension/.output/chrome-mv3-test');
const args=['--disable-extensions-except='+extension,'--load-extension='+extension];

test('the ordered model plans every command and Chrome executes the verified sequence',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-ordered-'));
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const site=await context.newPage();
  await site.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original page</main>'}));
  await site.goto('https://example.org/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');

  await panel.evaluate(()=>{
   const state={goals:[] as string[]};
   (window as any).orderedFixture=state;
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async({initialPrompts}:{initialPrompts:{content:string}[]})=>{
     if(!initialPrompts[0]?.content.includes('Plan the newest user command'))throw Error('Wrong model phase');
     return {destroy:()=>{},prompt:async(raw:string)=>{
      const {goal}=JSON.parse(raw);state.goals.push(goal);
      if(goal==='Could you go a little larger, quiet this tab, then put me in an empty tab?')
       return JSON.stringify({steps:['zoom_in','mute','new_tab'].map(action=>({action,value:null,tab:'default'})),question:null,resume:false});
      if(goal==='Zoom in')return '{"steps":[{"action":"zoom_in","value":null,"tab":"default"}],"question":null,"resume":false}';
      return '{"steps":[],"question":"Which website?","resume":false}';
     }};
    },
   }});
   globalThis.fetch=async()=>{throw Error('Cloud must not be used when the local planner responds')};
  });
  const run=async(text:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(text);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('Zoom in');
  await expect(panel.locator('.result-message')).toContainText('110%');
  const opened=context.waitForEvent('page');
  await run('Could you go a little larger, quiet this tab, then put me in an empty tab?');
  await opened;
  await expect(panel.locator('.result-message')).toContainText('Opened a blank new tab');
  const original=await worker.evaluate(async()=>{
   const tab=(await chrome.tabs.query({url:'https://example.org/*'}))[0];
   return {muted:tab.mutedInfo?.muted,zoom:await chrome.tabs.getZoom(tab.id!)};
  });
  expect(original).toEqual({muted:true,zoom:1.25});
  expect(await panel.evaluate(()=>(window as any).orderedFixture.goals)).toEqual(['Zoom in','Could you go a little larger, quiet this tab, then put me in an empty tab?']);
  await run('Open that site');
  await expect(panel.locator('.result-message')).toHaveText('Which website?');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('dictated clarification and Gmail preview use the model plan but keep the inbox local',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-ordered-mail-'));
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const site=await context.newPage();
  await site.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main>Original website</main>'}));
  const rows=Array.from({length:6},(_,i)=>'<tr class="zA"><td><span class="yP">Sender '+(i+1)+'</span><span class="bog">Private fixture subject '+(i+1)+'</span><span class="y2">Preview '+(i+1)+'</span></td></tr>').join('');
  await site.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<main><table>'+rows+'</table></main>'}));
  await site.goto('https://example.org/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   class Speech{
    static available(){return Promise.resolve('available')}
    processLocally=false;
    onresult?:(event:unknown)=>void;
    onend?:()=>void;
    start(){setTimeout(()=>{this.onresult?.({results:[[{transcript:'Open gee mail in this tab and read the first five mails'}]]});this.onend?.()},15);}
    abort(){this.onend?.()}
   }
   Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:Speech});
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async()=>({destroy:()=>{},prompt:async(raw:string)=>{
     const input=JSON.parse(raw);
     if(input.source!=='dictated'||!input.goal.includes('gee mail'))throw Error('Did not plan the raw dictation');
     return '{"steps":[{"action":"open","value":"Gmail","tab":"current"},{"action":"mail_preview","value":"5","tab":"default"}],"question":null,"resume":false}';
    }}),
   }});
   globalThis.fetch=async()=>{throw Error('This fixture never uses the network planner')};
  });
  await panel.getByRole('button',{name:'Dictate locally (English)'}).click();
  await expect(panel.getByRole('textbox',{name:'Command'})).toHaveValue('Open gee mail in this tab and read the first five mails');
  await site.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const review=panel.getByRole('region',{name:'Website access review'});
  await expect(review).toContainText('https://mail.google.com/');
  await expect(review).toContainText('current tab');
  await review.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(site).toHaveURL('https://mail.google.com/');
  await expect(panel.locator('.result-message')).toContainText('Private fixture subject 5');
  await expect(panel.locator('.result-message')).not.toContainText('Private fixture subject 6');
  expect(JSON.stringify(await worker.evaluate(()=>chrome.storage.session.get(null)))).not.toContain('Private fixture subject');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('mail lookup reuses Gmail, scans rows, asks before paging, and keeps content local',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-adaptive-mail-'));
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const site=await context.newPage();
  const row=(sender:string,subject:string)=>'<tr class="zA" style="height:40px"><td><span class="yP">'+sender+'</span> <span class="bog">'+subject+'</span> <span class="y2">Fixture private preview</span></td></tr>';
  const first=Array.from({length:42},(_,i)=>row('Fixture sender','Random subject '+i)).concat(row('Itron fan','News about a product')).join('');
  const second=row('Itron Careers','Application received for Staff Software Engineer')+row('Rubrik Careers','Job application update');
  let pageTwoLoads=0;
  await context.route('https://mail.google.com/**',async r=>{
   const page2=new URL(r.request().url()).pathname.endsWith('/page2');
   if(page2){
    pageTwoLoads++;
    await new Promise(resolve=>setTimeout(resolve,350));
   }
   await r.fulfill({contentType:'text/html',body:`<main role="main" aria-label="Inbox"><table>${page2?second:first}</table></main>`+
    (page2?'':'<button style="position:fixed;top:1px" aria-label="Older" onclick="location.href=\'/mail/u/0/page2\'">Older</button>')});
  });
  await site.goto('https://mail.google.com/mail/u/0/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const inputs:unknown[]=[];(window as any).mailPlans=inputs;
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async()=>({destroy:()=>{},prompt:async(raw:string)=>{
     const body=JSON.parse(raw);inputs.push(body);
     const go=body.goal==='Yes, check the next page';
     const fresh=body.goal.includes('Rubrik');
     return JSON.stringify({question:null,resume:go,steps:go?[{action:'mail_next',value:null,tab:'default'}]:[
      {action:'ensure_site',value:'Gmail',tab:'new'},{action:'mail_find_application',value:fresh?'Rubrik':'Itron',tab:'default'},
     ]});
    }}),
   }});
   globalThis.fetch=async()=>{throw Error('Cloud must not get mailbox samples')};
  });
  const run=async(text:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(text);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run('Could you find my application update from Itron?');
  await expect(panel.locator('.result-message')).toContainText('43 email previews checked');
  await expect(panel.locator('.result-message')).toContainText('Check the next page?');
  await expect(site).toHaveURL('https://mail.google.com/mail/u/0/');
  const stored=await worker.evaluate(()=>chrome.storage.session.get(null));
  const saved=Object.entries(stored).find(([key])=>key.startsWith('assistant.chat.'))?.[1] as {turns?:{note?:{mail?:Record<string,unknown>}}[]}|undefined;
  expect(saved?.turns?.at(-1)?.note?.mail).toEqual({query:'Itron',application:true,page:1,fingerprint:expect.any(String)});
  await run('Yes, check the next page');
  await expect(site).toHaveURL('https://mail.google.com/mail/u/0/page2');
  await expect(panel.locator('.result-message')).toContainText('Application received for Staff Software Engineer');
  await expect(panel.locator('.result-message')).not.toContainText('Rubrik');
  expect(pageTwoLoads).toBe(1);
  const plans=await panel.evaluate(()=>(window as any).mailPlans);
  expect(plans).toHaveLength(2);
  expect(plans[0].state).toEqual({view:'gmail',completed:[],remaining:[],pendingMail:false});
  expect(plans[1].state.pendingMail).toBe(true);
  expect(JSON.stringify(plans)).not.toContain('Fixture private preview');
  expect(JSON.stringify(await worker.evaluate(()=>chrome.storage.session.get(null)))).not.toContain('Fixture private preview');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});

test('explicit Gmail new-tab lookup reaches the new inbox through cloud plan validation',async()=>{
 const {requestCloudStep}=require(resolve('apps/backend/dist/cloud-planner.js'));
 const {parseOrderedInput}=require(resolve('apps/backend/dist/ordered-plan.js'));
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-explicit-mail-'));
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  // Install routing on the new tab before its first navigation.
  await worker.evaluate(()=>{
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(!options.url?.startsWith('https://mail.google.com/'))return create(options);
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>{(globalThis as any).explicitGmailFixture={
     url:options.url,release:()=>{delete (globalThis as any).explicitGmailFixture;resolve(tab)},
    }});
   };
  });
  const fixtureUrl=()=>worker.evaluate(()=>(globalThis as any).explicitGmailFixture?.url);
  const site=await context.newPage();
  const body='<main role="main" aria-label="Inbox"><table><tr class="zA"><td><span class="yP">Itron Careers</span> <span class="bog">Application received</span> <span class="y2">Synthetic private preview</span></td></tr></table></main>';
  await context.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body}));
  await site.goto('https://mail.google.com/mail/u/0/');
  const panel=await context.newPage();
  const payloads:unknown[]=[];
  const goal='open my gmail in new tab and search for itron job application i applied for';
  await panel.exposeFunction('fixtureCloudPlanner',async(raw:string)=>{
   const input=parseOrderedInput(JSON.parse(raw));
   payloads.push(input);
   expect(input).toMatchObject({goal,state:{view:'gmail'}});
   const decision=await requestCloudStep(input,{apiKey:'fixture',model:'fixture'},async(_url:unknown,init:{body:string})=>{
    const provider=JSON.parse(init.body);
    expect(provider.text.format.name).toBe('adaptive_browser_plan');
    expect(provider.input[0].content).toContain('For explicit Gmail navigation use open(Gmail,new)');
    const plan={question:null,resume:false,steps:[
     {action:'open',value:'gmail',tab:'new'},{action:'mail_find_application',value:'itron',tab:'default'},
    ]};
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({decision:plan})}]}]});
   });
   return {decision};
  });
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   globalThis.fetch=async(input,init)=>{
    if(!String(input).endsWith('/planner/next'))throw Error('Unexpected network request');
    return Response.json(await (window as any).fixtureCloudPlanner(String(init?.body)));
   };
  });
  await panel.getByRole('textbox',{name:'Command'}).fill(goal);
  await site.bringToFront();
  const newTab=context.waitForEvent('page');
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const inbox=await newTab;
  await expect.poll(fixtureUrl).toBe('https://mail.google.com/');
  await inbox.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body}));
  await inbox.goto('https://mail.google.com/');
  await worker.evaluate(()=>(globalThis as any).explicitGmailFixture.release());
  await expect(inbox).toHaveURL('https://mail.google.com/');
  await expect(site).toHaveURL('https://mail.google.com/mail/u/0/');
  await expect(panel.locator('.result-message')).toContainText('Found 1 matching email preview');
  await expect(panel.locator('.result-message')).toContainText('Application received');
  expect(payloads).toHaveLength(1);
  expect(JSON.stringify(payloads)).not.toContain('Synthetic private preview');
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
