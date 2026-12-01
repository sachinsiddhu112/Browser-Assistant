import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

for(const {provider,streaming} of [
 {provider:'local',streaming:false},{provider:'cloud',streaming:false},{provider:'local',streaming:true},
] as const){
test('the '+provider+' planner waits for a delayed editor and recovers on the verified destination'+(streaming?' before observing a new streamed response':''),async()=>{
 const goal='Open ChatGPT in new tab and ask to write a morning greeting post for X.';
 const prompt='Write a short morning greeting post for X.';
 const pageOnly='fixture page headline must not appear in execution diagnostics';
 const responseOnly='fixture response must not appear in execution diagnostics';
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-destination-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const source=await context.newPage();
  await source.route('https://example.org/**',route=>route.fulfill({contentType:'text/html',body:'<main><h1>Starting page</h1></main>'}));
  await source.goto('https://example.org/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(({prompt,provider,pageOnly})=>{
   const fixture={creates:0,postNavigation:[] as {id:string;action:string;recovery?:number;hasComposer:boolean}[]};
   Object.assign(window,{continuityFixture:fixture});
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://chatgpt.com/')return create(options);
    fixture.creates++;
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>Object.assign(window,{releaseContinuityNavigation:()=>resolve(tab)}));
   };
   let candidate:string|undefined;
   let sentInvalid=false,sentRepeat=false;
   const decide=(state:any)=>{
    const {observation,history,candidates}=state;
    // Local planning receives taskState after negotiation. Existing protocol
    // fixtures retain explicit observation IDs for legacy compatibility.
    const target=(element:string)=>state.taskState?{element}:{observation:observation.id,element};
    if(!history.some((h:{kind:string;status:string})=>h.kind==='navigate'&&h.status==='verified')){
     if(candidates[0]){
      candidate=candidates[0].id;
      return {kind:'navigate',candidate};
     }
     return {kind:'resolve_site',name:'ChatGPT',userReference:'ChatGPT',suggestedUrl:'https://chatgpt.com/',placement:'new'};
    }
    const report=<D extends {kind:string}>(action:D)=>{
     fixture.postNavigation.push({id:observation.id,action:action.kind,recovery:state.recovery?.attempt,
      hasComposer:observation.elements.some((e:{kind:string;purpose:string})=>e.kind==='editable'&&e.purpose==='composer')});
     return action;
    };
    if(!sentInvalid){
     sentInvalid=true;
     return report({kind:'draft',...target('e31'),text:prompt});
    }
    if(!sentRepeat){
     sentRepeat=true;
     return report({kind:'navigate',candidate});
    }
    if(history.some((h:{kind:string;status:string})=>h.kind==='send_prompt'&&h.status==='verified'))
     return report({kind:'finish',status:'done',message:'Prompt submitted.'});
    if(observation.canSend){
     const button=observation.elements.find((e:{purpose:string})=>e.purpose==='send');
     return report({kind:'send_prompt',...target(button.id)});
    }
    const editor=observation.elements.find((e:{kind:string;purpose:string})=>e.kind==='editable'&&e.purpose==='composer');
    return editor?report({kind:'draft',...target(editor.id),text:prompt}):report({kind:'wait'});
   };
   Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
    availability:async()=> provider==='local'?'available':'unavailable',
    create:async()=>({destroy(){},prompt:async (raw:string)=>JSON.stringify({decision:decide(JSON.parse(raw))})}),
   }});
   globalThis.fetch=async (url,init)=>{
    if(provider==='local')throw Error('The local fixture must not call cloud planning.');
    if(!String(url).endsWith('/planner/next')||init?.method!=='POST')throw Error('Unexpected cloud request.');
    const raw=String(init.body);
    const state=JSON.parse(raw);
    if(state.mode!=='agent'||!state.taskState||raw.includes(pageOnly)||raw.includes(prompt))
     throw Error('Expected adaptive, redacted cloud payload.');
    // Simulate actual 200 response envelopes. These shapes pass wire parsing
    // but are not safe to execute against the current browser observation.
    const decision=decide(state);
    return Response.json({decision,correlationId:'278544b2-39d1-4f38-b122-6bdd46ccde58'});
   };
  },{prompt,provider,pageOnly});
  await panel.getByRole('textbox',{name:'Command'}).fill(goal);
  await source.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const opened=context.waitForEvent('page');
  await panel.getByRole('button',{name:'Open and continue'}).evaluate((button:HTMLButtonElement)=>button.click());
  const destination=await opened;
  const baseline=streaming?'<p data-message-author-role="user" data-message-id="old-user">Previous request</p>'+
  '<p data-message-author-role="assistant" data-message-id="old-answer">Previous response</p>':'';
 const body='<main><h1>'+pageOnly+'</h1><section id="composer"><div id="transcript" role="log">'+baseline+'</div></section></main>'+ `
   <script>
    window.armFixtureEditor=()=>setTimeout(()=>{
     const host=document.querySelector('#composer');
     const box=document.createElement('textarea');
     box.setAttribute('aria-label','Message');
     box.id='prompt-editor';
     const send=document.createElement('button');
     send.type='button';send.disabled=true;send.textContent='Send message';
     box.addEventListener('input',()=>{
      document.body.dataset.writes=String(1+Number(document.body.dataset.writes??0));
      send.disabled=!box.value;
     });
     send.addEventListener('click',()=>{
      if(!box.value)return;
      const receipt=document.createElement('p');
      receipt.textContent=box.value;
      if(${streaming}){
       receipt.setAttribute('data-message-author-role','user');
       receipt.setAttribute('data-message-id','new-user');
      }
      document.querySelector('#transcript').append(receipt);
      box.value='';
      document.body.dataset.sends=String(1+Number(document.body.dataset.sends??0));
      history.pushState(null,'','/c/continuity-fixture');
      if(${streaming}){
       const stop=document.createElement('button');
       stop.setAttribute('data-testid','stop-button');
       stop.textContent='Stop generating';
       host.append(stop);
       setTimeout(()=>{
        const response=document.createElement('p');
        response.setAttribute('data-message-author-role','assistant');
        response.setAttribute('data-message-id','new-answer');
        response.textContent='Streaming…';
        document.querySelector('#transcript').append(response);
        window.finishFixtureResponse=()=>{
         response.textContent=${JSON.stringify(responseOnly)};
         response.setAttribute('data-message-status','complete');
         stop.remove();
        };
       },420);
      }
     });
     host.append(box,send);
    },950);
   </script>`;
  await destination.route('https://chatgpt.com/**',route=>route.fulfill({contentType:'text/html',body}));
  await destination.goto('https://chatgpt.com/');
  await expect(destination.locator('#prompt-editor')).toHaveCount(0);
  await expect.poll(()=>panel.evaluate(()=>typeof (window as any).releaseContinuityNavigation)).toBe('function');
  await panel.evaluate(()=>(window as any).releaseContinuityNavigation());
  await destination.evaluate(()=>(window as any).armFixtureEditor());
  const review=panel.getByRole('region',{name:'Review browser draft'});
  await expect(review.getByRole('textbox',{name:'Draft text'})).toHaveValue(prompt,{timeout:15000});
  const evidence=await panel.evaluate(()=>(window as any).continuityFixture as {creates:number;postNavigation:{id:string;action:string;recovery?:number;hasComposer:boolean}[]});
  expect(evidence.creates).toBe(1);
  expect(evidence.postNavigation.slice(0,2).map(x=>x.action)).toEqual(['draft','navigate']);
  expect(evidence.postNavigation[0].hasComposer).toBe(true);
  expect(evidence.postNavigation.slice(0,3).map(x=>x.recovery)).toEqual([undefined,1,2]);
  expect(new Set(evidence.postNavigation.map(x=>x.id)).size).toBe(evidence.postNavigation.length);
  expect(evidence.postNavigation.filter(x=>x.action==='draft')).toHaveLength(2);
  await expect(source).toHaveURL('https://example.org/');
  await expect(destination).toHaveURL('https://chatgpt.com/');
  await expect(destination.locator('#prompt-editor')).toHaveValue('');
  await review.getByRole('button',{name:'Enter draft'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(destination.locator('#prompt-editor')).toHaveValue(prompt);
  await expect(destination.locator('body')).toHaveAttribute('data-writes','1');
  if(streaming)await expect(destination.locator('#transcript p')).toHaveCount(2);
  else await expect(destination.locator('#transcript')).toBeEmpty();
  await expect(review.getByRole('button',{name:'Send prompt'})).toBeVisible();
  await review.getByRole('button',{name:'Send prompt'}).evaluate((button:HTMLButtonElement)=>button.click());
  const submitted=streaming?'#transcript [data-message-id="new-user"]':'#transcript p';
  await expect(destination.locator(submitted)).toHaveText(prompt);
  await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
  if(streaming){
   await expect(destination.locator('[data-message-id="new-answer"]')).toHaveText('Streaming…');
   await expect(destination.getByRole('button',{name:'Stop generating'})).toBeVisible();
   await expect(panel.locator('.task-outcome')).toHaveCount(0);
   await destination.evaluate(()=>(window as any).finishFixtureResponse());
   await expect(panel.locator('.task-outcome')).toContainText('awaiting user review (4/5 verified)');
   await expect(panel.locator('.result-message')).toContainText('A new response finished');
  }else{
   await expect(panel.locator('.task-outcome')).toContainText('uncertain (3/5 verified)',{timeout:15000});
  }
  await expect(panel.locator('.result-message')).toContainText('Prompt submission verified');
  await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
  expect(await panel.evaluate(()=>(window as any).continuityFixture.creates)).toBe(1);
  await panel.getByText('Execution log',{exact:true}).evaluate((summary:HTMLElement)=>summary.click());
  const logs=panel.locator('.execution-log');
  await expect(logs).toContainText('INVALID_ELEMENT_REFERENCE');
  await expect(logs).toContainText('OBJECTIVE_ALREADY_COMPLETE');
  if(provider==='cloud')await expect(logs).toContainText('278544b2-39d1-4f38-b122-6bdd46ccde58');
  await expect(logs).not.toContainText(prompt);
  await expect(logs).not.toContainText(pageOnly);
  await expect(logs).not.toContainText(goal);
  await expect(logs).not.toContainText(responseOnly);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
}
