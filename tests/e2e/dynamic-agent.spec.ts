import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

const goal='Open ChatGPT in new tab and ask it to write a post for X as founder to connect other solo founders';
const message='Write a post for X as a founder looking to connect with other solo founders.';
for(const [provider,name,markup,button,decline] of [
 ['local','textarea','<textarea placeholder="Your message" aria-label="Message"></textarea>','<button type="button" aria-label="Send message" disabled>Send</button>',false],
 ['cloud','contenteditable','<div style="min-height:30px" contenteditable="true" role="textbox" aria-label="Ask the assistant"></div>','<span style="display:block;cursor:pointer" role="button" aria-label="Send prompt" aria-disabled="true">Go</span>',false],
 ['local','textarea (declined)','<textarea aria-label="Message"></textarea>','<button type="button" aria-label="Send message" disabled>Send</button>',true],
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
     const box=document.querySelector('textarea,[contenteditable]');
     const send=document.querySelector('button,[role="button"]');
     const val=()=>box.value??box.innerText;
     box.addEventListener('input',()=>{
      if('disabled' in send)send.disabled=!val();
      else send.setAttribute('aria-disabled',String(!val()));
     });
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
        JSON.stringify(payload).includes('chatgpt.com'))throw Error('Unexpected cloud payload');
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
   await expect(draft.getByRole('textbox',{name:'Draft text'})).toHaveValue(message);
   const editor=destination.getByRole('textbox');
   const content=()=>editor.evaluate(el=>el instanceof HTMLTextAreaElement?el.value:el.textContent);
   expect(await content()).toBe('');
   await draft.getByRole('button',{name:'Enter draft'}).evaluate((el:HTMLButtonElement)=>el.click());
   await expect.poll(content).toBe(message);
   await expect(draft).toContainText('Send this prompt to the AI site?');
   await expect(draft).toContainText('https://chatgpt.com');
   await expect(destination.locator('#transcript')).toBeEmpty();
   if(decline){
    await draft.getByRole('button',{name:'Cancel',exact:true}).evaluate((el:HTMLButtonElement)=>el.click());
    await expect(panel.locator('.result-message')).toContainText('not sent');
    await expect(destination.locator('#transcript')).toBeEmpty();
    expect(await content()).toBe(message);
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
 }finally{await ctx.close();await rm(dir,{recursive:true,force:true})}
});
