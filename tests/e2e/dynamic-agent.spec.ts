import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

const goal='Open ChatGPT in new tab and ask it to write a post for X as founder to connect other solo founders';
const message='Write a post for X as a founder looking to connect with other solo founders.';
const rich='<div style="min-height:30px" contenteditable="true" role="textbox" aria-label="Ask the assistant"><p data-rich-paragraph><br></p></div>';
const sendRole='<span style="display:block;cursor:pointer" role="button" aria-label="Send prompt" aria-disabled="true">Go</span>';
for(const [provider,name,markup,button,mode] of [
 ['local','textarea','<textarea placeholder="Your message" aria-label="Message"></textarea>','<button type="button" aria-label="Send message" disabled>Send</button>','normal'],
 ['cloud','contenteditable',rich,sendRole,'controlled'],
 ['local','editor replaced on focus',rich,sendRole,'replace-before'],
 ['local','editor replaced after native input',rich,sendRole,'replace-after'],
 ['local','textarea (declined)','<textarea aria-label="Message"></textarea>','<button type="button" aria-label="Send message" disabled>Send</button>','decline'],
] as const){
 test('unified '+provider+' planner verifies AI composer flow: '+name,async()=>{
  const directory=await mkdtemp(resolve(tmpdir(),'assistant-dynamic-'));
  const extension=resolve('apps/extension/.output/chrome-mv3-test');
  const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
   args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  try{
   const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
   const site=await context.newPage();
   const body='<main><div id="transcript" role="log"></div><section>'+markup+button+'</section></main>'+`
    <script>
     const mode=${JSON.stringify(mode)};
     let box=document.querySelector('textarea,[contenteditable]');
     const send=document.querySelector('button,[role="button"]');
     const val=()=>box.value??box.innerText;
     const rich=box.isContentEditable;
     const replace=()=>{
      const next=box.cloneNode(false);
      next.setAttribute('aria-label','Ask the replacement editor');
      next.innerHTML='<p data-rich-paragraph><br></p>';
      box.replaceWith(next);
      box=next;
      document.body.dataset.replaced='yes';
      listen();
     };
     const listen=()=>{
      box.addEventListener('input',event=>{
       if(rich&&(!event.isTrusted||document.activeElement!==box||!document.getSelection().isCollapsed))return;
       if(rich)document.body.dataset.validNativeInput='yes';
       document.body.dataset.writes=String(1+Number(document.body.dataset.writes??0));
       if(mode==='replace-after')return void setTimeout(replace,170);
       if(mode==='controlled'){
        const content=val();
        const retained=!!box.querySelector('[data-rich-paragraph]');
        // Framework deliberately clears/reconciles the content asynchronously.
        // Wait for the new controlled render on the same editing host.
        setTimeout(()=>{box.textContent=''},100);
        setTimeout(()=>{
         const next=document.createElement('p');
         next.textContent=content;
         box.replaceChildren(next);
         document.body.dataset.reconciled=String(retained);
         send.setAttribute('aria-disabled','false');
        },240);
        return;
       }
       if('disabled' in send)send.disabled=!val();
       else send.setAttribute('aria-disabled',String(!val()));
      });
     };
     listen();
     if(mode==='replace-before')box.addEventListener('focus',replace,{once:true});
     send.addEventListener('click',()=>{
      if(!val())return;
      const row=document.createElement('p');
      row.textContent=val();
      document.querySelector('#transcript').append(row);
      if('value' in box)box.value='';else box.textContent='';
      document.body.dataset.sends=String(1+Number(document.body.dataset.sends??0));
      history.pushState(null,'','/c/fixture-conversation');
     });
    </script>`;
   await context.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body:'<main><p>Starting page</p></main>'}));
   await site.goto('https://example.org/');
   const panel=await context.newPage();
   await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
   await panel.evaluate(({provider,message})=>{
    const create=chrome.tabs.create.bind(chrome.tabs);
    chrome.tabs.create=async options=>{
     if(options.url!=='https://chatgpt.com/')return create(options);
     // Attach the page-level route before the first destination request.
     const tab=await create({...options,url:'about:blank'});
     return new Promise(resolve=>{(window as any).fixtureNavigate=()=>resolve(tab)});
    };
    let echoed=false;
    let calls=0;
    let failedObservation:string|undefined;
    const failureId='f3b009d8-8b70-41c9-999c-45d2e6870b07';
    const decision=(context:Record<string,any>)=>{
     calls++;
     const {observation,history,candidates}=context;
     if(!history.some((step:{kind:string})=>step.kind==='navigate')){
      if(candidates.length)return {kind:'navigate',candidate:candidates[0].id};
      return {kind:'resolve_site',name:'ChatGPT',userReference:'ChatGPT',suggestedUrl:'https://chatgpt.com/',placement:'new'};
     }
     if(!echoed){echoed=true;return {kind:'ask',message}}
     if(history.some((step:{kind:string})=>step.kind==='send_prompt'))return {kind:'finish',status:'done',message:'Prompt submitted.'};
     if(observation.canSend){
      const action=observation.elements.find((e:{purpose:string})=>e.purpose==='send');
      if(!action)throw Error('No observed send control');
      return {kind:'send_prompt',observation:observation.id,element:action.id};
     }
     const editor=observation.elements.find((e:{kind:string;purpose:string})=>e.kind==='editable'&&e.purpose==='composer');
     if(!editor)throw Error('No observed composer in call '+calls);
     return {kind:'draft',observation:observation.id,element:editor.id,text:message};
    };
    Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
     availability:async()=>provider==='local'?'available':'unavailable',
     create:async()=>({destroy:()=>{},prompt:async(raw:string)=>JSON.stringify({decision:decision(JSON.parse(raw))})}),
    }});
    globalThis.fetch=async(_url,init)=>{
     if(provider==='local')throw new Error('An on-device task must not use cloud');
     const payload=JSON.parse(String(init?.body));
     if(payload.mode!=='agent'||payload.siteResolution!==1||payload.previous||payload.observation.text||
        payload.observation.elements.some((e:Record<string,unknown>)=>Object.keys(e).some(k=>!['id','kind','purpose'].includes(k)))||
        JSON.stringify({...payload,tabs:undefined}).includes('chatgpt.com')||
        payload.tabs?.some((tab:any)=>Object.keys(tab).some(k=>!['id','origin','active','task'].includes(k))||tab.origin&&new URL(tab.origin).origin!==tab.origin))throw Error('Unexpected cloud payload');
     const navigated=payload.history.some((step:{kind:string;status:string})=>step.kind==='navigate'&&step.status==='verified');
     if(navigated&&!failedObservation){
      failedObservation=payload.observation.id;
      return Response.json({code:'INVALID_DECISION',retryable:true,stage:'ordered_validation',rule:'field.text.length',correlationId:failureId},{status:502});
     }
     if(payload.recovery?.code==='INVALID_DECISION'&&(!navigated||payload.observation.id===failedObservation))
      throw Error('Expected fresh browser observation after a planner failure');
     return Response.json({decision:decision(payload)});
    };
   },{provider,message});
   await expect(panel.getByText('Dynamic agent preview')).toHaveCount(0);
   await panel.getByRole('textbox',{name:'Command'}).fill(goal);
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   const navigated=context.waitForEvent('page');
   await panel.getByRole('button',{name:'Open and continue'}).evaluate((el:HTMLButtonElement)=>el.click());
   const destination=await navigated;
   await expect.poll(()=>panel.evaluate(()=>typeof (window as any).fixtureNavigate)).toBe('function');
   await destination.route('https://chatgpt.com/**',r=>r.fulfill({contentType:'text/html',body}));
   await destination.goto('https://chatgpt.com/');
   await expect(destination.getByRole('textbox')).toBeVisible();
   await panel.evaluate(()=>(window as any).fixtureNavigate());
   await expect(destination).toHaveURL('https://chatgpt.com/');
   await expect(site).toHaveURL('https://example.org/');
   const draft=panel.getByRole('region',{name:'Review browser draft'});
   if(provider==='cloud'){
    await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
    if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
    if(!await panel.getByRole('checkbox',{name:'Show task diagnostics'}).isVisible())await panel.getByRole('button',{name:'More tools'}).click();
    await panel.getByRole('checkbox',{name:'Show task diagnostics'}).check();
    await panel.getByText('Execution log',{exact:true}).evaluate((summary:HTMLElement)=>summary.click());
    const diag=panel.locator('.execution-log');
    await expect(diag).toContainText('INVALID_DECISION');
    await expect(diag).toContainText('f3b009d8-8b70-41c9-999c-45d2e6870b07');
    await expect(diag).toContainText('field.text.length');
    await expect(diag).not.toContainText(message);
   }

   await expect(draft.getByRole('textbox',{name:'Draft text'})).toHaveValue(message);
   const editor=destination.getByRole('textbox');
   const content=()=>editor.evaluate(el=>el instanceof HTMLTextAreaElement?el.value:el.textContent);
   expect(await content()).toBe('');
   await draft.getByRole('button',{name:'Enter draft'}).evaluate((el:HTMLButtonElement)=>el.click());
   if(mode==='replace-before'){
    await expect(destination.locator('body')).toHaveAttribute('data-replaced','yes');
    await expect(draft).toContainText('Ask the replacement editor');
    await expect.poll(content).toBe('');
    await expect(destination.locator('#transcript')).toBeEmpty();
    await draft.getByRole('button',{name:'Enter draft'}).evaluate((el:HTMLButtonElement)=>el.click());
   }
   if(mode==='replace-after'){
    await expect(destination.locator('body')).toHaveAttribute('data-replaced','yes');
    await expect(panel.locator('.result-message')).toContainText('Draft could not be verified');
    await expect(destination.locator('body')).toHaveAttribute('data-writes','1');
    await expect(destination.locator('#transcript')).toBeEmpty();
    await expect(draft.getByRole('button',{name:'Send prompt'})).toHaveCount(0);
    return;
   }
   await expect.poll(content).toBe(message);
   await expect(draft).toContainText('Send this prompt to the AI site?');
   if(mode==='controlled'){
    await expect(destination.locator('body')).toHaveAttribute('data-valid-native-input','yes');
    await expect(destination.locator('body')).toHaveAttribute('data-reconciled','true');
   }
   await expect(draft).toContainText('https://chatgpt.com');
   await expect(destination.locator('#transcript')).toBeEmpty();
   if(mode==='decline'){
    await draft.getByRole('button',{name:'Cancel',exact:true}).evaluate((el:HTMLButtonElement)=>el.click());
    await expect(panel.locator('.result-message')).toContainText('not sent');
    await expect(destination.locator('#transcript')).toBeEmpty();
    expect(await content()).toBe(message);
    await panel.getByRole('textbox',{name:'Command'}).fill('Send it');
    await destination.bringToFront();
    await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
    await expect(draft).toContainText('Previously approved AI prompt');
    await expect(destination.locator('#transcript')).toBeEmpty();
    await draft.getByRole('button',{name:'Send prompt'}).evaluate((el:HTMLButtonElement)=>el.click());
    await expect(panel.locator('.result-message')).toContainText('approved prompt submission was verified');
    await expect(destination.locator('body')).toHaveAttribute('data-writes','1');
    await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
   }else{
    await draft.getByRole('button',{name:'Send prompt'}).evaluate((el:HTMLButtonElement)=>el.click());
    await expect(destination.locator('#transcript p')).toHaveText(message);
    await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
    await expect(panel.locator('.result-message')).toContainText('Prompt submission verified');
   }
  }finally{await context.close();await rm(directory,{recursive:true,force:true})}
 });
}

test('unified engine finds matching Gmail previews without model or chat exposure',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-agent-inbox-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const ctx=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=ctx.serviceWorkers()[0]??await ctx.waitForEvent('serviceworker');
  const inbox=await ctx.newPage();
  await inbox.route('https://mail.google.com/**',r=>r.fulfill({contentType:'text/html',body:
   '<main aria-label="Inbox"><table><tr class="zA"><td class="yP">Itron Recruitment</td><td class="bog">Itron application update</td><td class="y2">Private fixture details</td></tr><tr class="zA"><td class="yP">Example Inc</td><td class="bog">Different application</td></tr></table></main>'}));
  await inbox.goto('https://mail.google.com/mail/u/0/#inbox');
  const panel=await ctx.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',
    create:async()=>({destroy(){},prompt:async(raw:string)=>{
     const {observation}=JSON.parse(raw);
     if(!observation.mailbox||raw.includes('Private fixture details'))throw Error('Private data reached the planner');
     return JSON.stringify({decision:{kind:'mail_find',query:'Itron',scope:'applications'}});
    }}),
   }});
   globalThis.fetch=async()=>{throw Error('The inbox must not use cloud planning')};
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Find my Itron job application in Gmail');
  await inbox.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('Itron application update');
  await expect(panel.locator('.result-message')).not.toContainText('Different application');
  await expect(inbox).toHaveURL('https://mail.google.com/mail/u/0/#inbox');
  await expect.poll(async()=>JSON.stringify(await worker.evaluate(()=>chrome.storage.session.get(null)))).toContain('private inbox result was shown locally');
  const stored=await worker.evaluate(()=>chrome.storage.session.get(null));
  expect(JSON.stringify(stored)).not.toContain('Private fixture details');
  await panel.evaluate(()=>{
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   Object.assign(window,{privateRequests:0});
   globalThis.fetch=async()=>{(window as any).privateRequests++;throw Error('Private Gmail request must not use cloud')};
  });
  await panel.getByRole('textbox',{name:'Command'}).fill('Find my last job application confirmation in Gmail.');
  await inbox.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  await expect(panel.locator('.result-message')).toContainText('This step needs private processing');
  await expect(panel.locator('.result-message')).not.toContainText('Private fixture details');
  expect(await panel.evaluate(()=>(window as any).privateRequests)).toBe(0);
  await expect(inbox).toHaveURL('https://mail.google.com/mail/u/0/#inbox');

 }finally{await ctx.close();await rm(dir,{recursive:true,force:true})}
});
