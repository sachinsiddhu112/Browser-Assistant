import {measureCommand} from './command-metrics';
import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

for(const variant of [
 {provider:'local',terminal:'no-response',benchmark:false,followup:null},{provider:'cloud',terminal:'no-response',benchmark:false,followup:null},
 {provider:'local',terminal:'complete',benchmark:true,followup:null},
 {provider:'local',terminal:'complete',benchmark:true,followup:'send'},
 {provider:'local',terminal:'complete',benchmark:true,followup:'drift'},
 {provider:'local',terminal:'late-submission',benchmark:false,followup:'reconcile'},
 {provider:'local',terminal:'complete',benchmark:true,followup:null,constraint:'over_limit'},
 {provider:'local',terminal:'complete',benchmark:true,followup:null,constraint:'non_ascii'},
 {provider:'local',terminal:'complete',benchmark:true,followup:null,constraint:'weighted_over_limit'},
 ...(['complete','interrupted','cancelled','error','unverifiable','late-submission'] as const)
  .map(terminal=>({provider:'local',terminal,benchmark:false,followup:null})),
] as const){
const {provider,terminal,benchmark,followup}=variant;
const constraint='constraint' in variant?variant.constraint:'normal';
const streaming=terminal!=='no-response';
const lateSubmission=terminal==='late-submission';
test(constraint==='weighted_over_limit'?'BA-07: X-weighted CJK crosses the limit without resending':constraint==='over_limit'?'BA-07: a finished source-bound overlong response fails the limit without resending':
 constraint==='non_ascii'?'BA-07: a finished unsupported character count stays under user review':
 followup==='send'?'BA-32: resumes and approves a verified draft once':
 followup==='drift'?'BA-33: a changed draft is not sent or overwritten':
 followup==='reconcile'?'BA-40/42: rechecks a possible submission without dispatching again':
 benchmark?'BA-07: benchmark ChatGPT draft, one approved send, and independently verified response':'the '+provider+' planner waits for a delayed editor and recovers on the verified destination'+(streaming?' with response evidence: '+terminal:''),async({},testInfo)=>{
 const goal=benchmark?'Open ChatGPT in a new tab, type a prompt asking it to write a morning post for X under 280 characters, submit it, and verify that a response is generated.':
  'Open ChatGPT in new tab and ask for writing a morning post for X';
 const prompt=benchmark?'Write a morning post for X under 280 characters.':'Write a short morning greeting post for X.';
 const pageOnly='fixture page headline must not appear in execution diagnostics';
 const responseOnly=constraint==='weighted_over_limit'?'朝'.repeat(140):constraint==='over_limit'?'x'.repeat(280):constraint==='non_ascii'?'Good morning, builders! 🚀':benchmark?'Good morning, builders! What will you ship today?':'fixture response must not appear in execution diagnostics';
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-destination-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  if(benchmark)await context.route(/^https?:\/\//,route=>route.abort());
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  if(followup==='send')await worker.evaluate(()=>chrome.storage.local.set({'assistant.context.durableHistory':true}));
  const source=await context.newPage();
  await source.route('https://example.org/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<main><h1>Starting page</h1></main>'}));
  await source.goto('https://example.org/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(({prompt,provider,pageOnly,benchmark})=>{
   const fixture={creates:0,postNavigation:[] as {id:string;action:string;recovery?:number;hasComposer:boolean}[]};
   Object.assign(window,{continuityFixture:fixture});
   const create=chrome.tabs.create.bind(chrome.tabs);
   chrome.tabs.create=async options=>{
    if(options.url!=='https://chatgpt.com/')return create(options);
    fixture.creates++;
    const tab=await create({...options,url:'about:blank'});
    return new Promise(resolve=>Object.assign(window,{releaseContinuityNavigation:()=>resolve(tab)}));
   };
   let candidate='site-1';
   let sentInvalid=benchmark,sentRepeat=benchmark;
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
  },{prompt,provider,pageOnly,benchmark});
  const sample=measureCommand();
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
      box.value='';
      document.body.dataset.sends=String(1+Number(document.body.dataset.sends??0));
      history.pushState(null,'','/c/continuity-fixture');
      const submitReceipt=()=>{
       document.querySelector('#transcript').append(receipt);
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
          const state=${JSON.stringify(lateSubmission?'complete':terminal)};
          if(state!=='unverifiable')response.setAttribute('data-message-status',state);
          stop.remove();
         };
        },420);
       }
      };
      if(${lateSubmission})window.releaseFixtureReceipt=submitReceipt;
      else submitReceipt();
     });
     host.append(box,send);
    },950);
   </script>`;
  await destination.route('https://chatgpt.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body}));
  await destination.goto('https://chatgpt.com/');
  await expect(destination.locator('#prompt-editor')).toHaveCount(0);
  await expect.poll(()=>panel.evaluate(()=>typeof (window as any).releaseContinuityNavigation)).toBe('function');
  await panel.evaluate(()=>(window as any).releaseContinuityNavigation());
  await destination.evaluate(()=>(window as any).armFixtureEditor());
  const review=panel.getByRole('region',{name:'Review browser draft'});
  await expect(review.getByRole('textbox',{name:'Draft text'})).toHaveValue(prompt,{timeout:15000});
  const evidence=await panel.evaluate(()=>(window as any).continuityFixture as {creates:number;postNavigation:{id:string;action:string;recovery?:number;hasComposer:boolean}[]});
  expect(evidence.creates).toBe(1);
  if(!benchmark){
   expect(evidence.postNavigation.slice(0,2).map(x=>x.action)).toEqual(['draft','navigate']);
   expect(evidence.postNavigation.slice(0,3).map(x=>x.recovery)).toEqual([undefined,1,2]);
  }
  expect(evidence.postNavigation[0].hasComposer).toBe(true);
  expect(new Set(evidence.postNavigation.map(x=>x.id)).size).toBe(evidence.postNavigation.length);
  expect(evidence.postNavigation.filter(x=>x.action==='draft')).toHaveLength(benchmark?1:2);
  await expect(source).toHaveURL('https://example.org/');
  await expect(destination).toHaveURL('https://chatgpt.com/');
  await expect(destination.locator('#prompt-editor')).toHaveValue('');
  await review.getByRole('button',{name:'Enter draft'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(destination.locator('#prompt-editor')).toHaveValue(prompt);
  await expect(destination.locator('body')).toHaveAttribute('data-writes','1');
  if(streaming)await expect(destination.locator('#transcript p')).toHaveCount(2);
  else await expect(destination.locator('#transcript')).toBeEmpty();
  await expect(review.getByRole('button',{name:'Send prompt'})).toBeVisible();
  if(benchmark){
   await expect(destination.locator('body')).not.toHaveAttribute('data-sends');
   await expect(destination.locator('[data-message-id="new-user"]')).toHaveCount(0);
   await expect(review.getByText(prompt,{exact:true})).toBeVisible();
  }
  const submitFollowup=async(input:string)=>{
   await panel.getByRole('textbox',{name:'Command'}).fill(input);
   await destination.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  if(followup==='send'||followup==='drift'){
   await review.getByRole('button',{name:'Cancel',exact:true}).evaluate((button:HTMLButtonElement)=>button.click());
   await expect(panel.locator('.result-message')).toContainText(/not sent/i);
   if(followup==='drift'){
    await destination.locator('#prompt-editor').fill('Different user-authored text.');
    await submitFollowup('Please submit it now.');
    await expect(panel.locator('.result-message')).toContainText('The exact approved draft is not verified');
    await expect(destination.locator('#prompt-editor')).toHaveValue('Different user-authored text.');
    await expect(destination.locator('body')).not.toHaveAttribute('data-sends');
    await expect(review).toHaveCount(0);
    return;
   }
   await submitFollowup('Okay now hit the button to generate the post.');
   await expect(review).toContainText('Previously approved AI prompt');
   await expect(destination.locator('body')).not.toHaveAttribute('data-sends');
   await review.getByRole('button',{name:'Send prompt'}).evaluate((button:HTMLButtonElement)=>button.click());
   await expect(destination.getByRole('button',{name:'Stop generating'})).toBeVisible();
   await expect(destination.locator('[data-message-id="new-answer"]')).toHaveText('Streaming…');
   await destination.waitForFunction(() => typeof (window as any).finishFixtureResponse === 'function');
   await destination.evaluate(()=>(window as any).finishFixtureResponse());
   await expect(destination.locator('[data-message-id="new-answer"]')).toHaveAttribute('data-message-status','complete');
   await expect(panel.locator('.result-message')).toContainText('approved prompt submission was verified');
   await expect(panel.locator('.result-message')).toContainText('A new response finished in the AI tab.');
   await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
   await expect(destination.locator('body')).toHaveAttribute('data-writes','1');
   const history=await panel.evaluate(async()=>{
    const open=indexedDB.open('browser-assistant-context-v1');
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)});
    try{
     const tx=db.transaction(['turnTaskLinks','actionReceipts']);
     const all=(name:string)=>new Promise<any[]>((resolve,reject)=>{
      const rows=tx.objectStore(name).getAll();rows.onsuccess=()=>resolve(rows.result);rows.onerror=()=>reject(rows.error);
     });
     const [links,receipts]=await Promise.all([all('turnTaskLinks'),all('actionReceipts')]);
     return {links,receipts};
    }finally{db.close()}
   });
   const original=history.links.find(link=>link.relation==='originated');
   const continued=history.links.find(link=>link.relation==='continued');
   expect(continued?.taskId).toBe(original?.taskId);
   expect(continued?.turnId).not.toBe(original?.turnId);
   expect(history.receipts.filter(row=>row.operation==='send_prompt')).toMatchObject([
    {taskId:original?.taskId,executedInTurnId:continued?.turnId},
   ]);
   return;
  }
  if(followup==='reconcile')await panel.evaluate(()=>{
   const execute=chrome.scripting.executeScript.bind(chrome.scripting);
   chrome.scripting.executeScript=(async (injection:chrome.scripting.ScriptInjection)=>{
    const result=await execute(injection);
    const action=injection.args?.[1] as {kind?:string}|undefined;
    // Run the actual send click, but simulate Chrome losing its result.
    return action?.kind==='send'?[]:result;
   }) as typeof chrome.scripting.executeScript;
  });
  await review.getByRole('button',{name:'Send prompt'}).evaluate((button:HTMLButtonElement)=>button.click());
  const submitted=streaming?'#transcript [data-message-id="new-user"]':'#transcript p';
  await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
  if(lateSubmission){
   const check=panel.getByRole('button',{name:'Check submission',exact:true});
   await expect(check).toBeVisible({timeout:15000});
   await expect(panel.locator('.task-outcome summary')).toContainText('uncertain (2/5 verified)');
   await expect(destination.locator(submitted)).toHaveCount(0);
   if(followup==='reconcile'){
    await submitFollowup('Try the failed step again.');
    await expect(panel.locator('.result-message')).toContainText('The original action may already have run');
    await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
    await expect(check).toBeVisible();
   }
   await check.evaluate((button:HTMLButtonElement)=>button.click());
   await expect(panel.locator('.result-message')).toContainText('The original submission is still unverified.');
   await expect(check).toBeEnabled();
   await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
   await destination.evaluate(()=>(window as any).releaseFixtureReceipt());
   await expect(destination.locator('[data-message-id="new-answer"]')).toBeVisible();
   await destination.evaluate(()=>(window as any).finishFixtureResponse());
   if(followup==='reconcile'){
    await submitFollowup('Check whether my prompt was sent.');
    await expect(panel.locator('.result-message')).toContainText('The original prompt submission was verified. Nothing was sent again.');
    await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
    await expect(review).toHaveCount(0);
    return;
   }
   await check.evaluate((button:HTMLButtonElement)=>button.click());
  }
  await expect(destination.locator(submitted)).toHaveText(prompt);
  if(streaming&&!lateSubmission){
   await expect(destination.locator('[data-message-id="new-answer"]')).toHaveText('Streaming…');
   await expect(destination.getByRole('button',{name:'Stop generating'})).toBeVisible();
   await expect(panel.locator('.task-outcome')).toHaveCount(0);
   await destination.evaluate(()=>(window as any).finishFixtureResponse());
  }
  const outcome=panel.locator('.task-outcome');
  if(terminal==='complete'||lateSubmission){
   const overLimit=constraint==='over_limit'||constraint==='weighted_over_limit';
   await expect(outcome).toContainText(overLimit?'partially completed (4/5 verified)':'awaiting user review (4/5 verified)',{timeout:15000});
   if(overLimit)await expect(panel.locator('.result-message')).toContainText('280 X-weighted characters. The request required fewer than 280 characters.');
   if(constraint==='non_ascii')await expect(panel.locator('.result-message')).toContainText('couldn’t reliably verify the requested response constraint');
   await expect(panel.locator('.result-message')).toContainText('A new response finished');
   if(lateSubmission)await expect(panel.getByRole('button',{name:'Check submission',exact:true})).toHaveCount(0);
   if(benchmark){
    const fresh=destination.locator('[data-message-id="new-user"] + [data-message-id="new-answer"]');
    await expect(fresh).toHaveText(responseOnly);
    await expect(fresh).toHaveAttribute('data-message-status','complete');
    if(constraint==='normal'){
     expect((await fresh.innerText()).length).toBeLessThan(280);
     await expect(panel.locator('.result-message')).toContainText('X-weighted characters in the response and verified the length limit');
    }
    await expect(outcome.getByText('Verify that a new response finished')).toBeVisible();
    await expect(outcome.getByText('Check the response against your request')).toBeVisible();
    if(!followup&&constraint==='normal')await sample(testInfo,'BA-07','partial',{verifiedObjectives:4,
     submissionsObserved:Number(await destination.locator('body').getAttribute('data-sends')),responsesVerified:1,responseLengthChecksVerified:1});
    await panel.evaluate(()=>{
     Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async(value:string)=>{
      Object.assign(window,{copiedDiagnosticReport:value});
     }});
    });
    await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
    if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
    if(!await panel.getByRole('checkbox',{name:'Show task diagnostics'}).isVisible())await panel.getByRole('button',{name:'More tools'}).click();
    await panel.getByRole('checkbox',{name:'Show task diagnostics'}).check();
    await panel.locator('.execution-log summary').click();
    await panel.getByRole('button',{name:'Copy diagnostic report'}).click();
    await expect(panel.getByText('Copied.',{exact:true})).toBeVisible();
    const copied=await panel.evaluate(()=>(window as Window & {copiedDiagnosticReport:string}).copiedDiagnosticReport);
    const report=JSON.parse(copied);
    expect(report).toMatchObject({extensionVersion:expect.stringMatching(/^\d+\.\d+\.\d+$/),clientContractVersion:1});
    const expectedCommit=process.env.PLAYWRIGHT_EXPECTED_BUILD_SHA??process.env.GITHUB_SHA;
    if(expectedCommit)expect(report).toMatchObject({buildCommit:expectedCommit,buildCommitStatus:'verified_checkout'});
    expect(copied).not.toContain(prompt);
    expect(copied).not.toContain(pageOnly);
    expect(copied).not.toContain(responseOnly);
   }
  }else{
   await expect(outcome).toBeVisible({timeout:15000});
   await expect(outcome.locator('summary')).toContainText('(3/5 verified)');
   await expect(outcome).not.toContainText('awaiting user review');
   const reported={
    interrupted:'The site reports that response generation was interrupted.',
    cancelled:'The site reports that response generation was cancelled.',
    error:'The site reported a response error.',
    unverifiable:/Generation stopped without evidence of completion|A completed response could not be verified/,
    'no-response':'',
   }[terminal];
   if(reported)await expect(outcome).toContainText(reported);
  }
  if(!lateSubmission)await expect(panel.locator('.result-message')).toContainText('Prompt submission verified');
  if(terminal==='unverifiable'){
   const recheck=panel.getByRole('button',{name:'Recheck response',exact:true});
   await expect(recheck).toBeVisible();
   await destination.locator('[data-message-id="new-answer"]').evaluate(node=>node.setAttribute('data-message-status','complete'));
   await recheck.evaluate((button:HTMLButtonElement)=>button.click());
   await expect(outcome.locator('summary')).toContainText('awaiting user review (4/5 verified)');
   await expect(recheck).toHaveCount(0);
  }
  if(terminal==='complete'||lateSubmission||terminal==='unverifiable'){
   const accept=panel.getByRole('button',{name:'Accept current result',exact:true});
   await expect(accept).toBeVisible();
   await accept.evaluate((button:HTMLButtonElement)=>button.click());
   await expect(accept).toHaveCount(0);
   const acceptedVerified=4;
   await expect(outcome.locator('summary')).toContainText('accepted by user ('+acceptedVerified+'/5 verified)');
  }
  await expect(destination.locator('body')).toHaveAttribute('data-sends','1');
  expect(await panel.evaluate(()=>(window as any).continuityFixture.creates)).toBe(1);
  await panel.getByRole('button',{name:/^(?:Open|Close) configuration$/}).waitFor();
  if(await panel.getByRole('button',{name:'Open configuration'}).isVisible())await panel.getByRole('button',{name:'Open configuration'}).click();
  if(!await panel.getByRole('checkbox',{name:'Show task diagnostics'}).isVisible())await panel.getByRole('button',{name:'More tools'}).click();
  await panel.getByRole('checkbox',{name:'Show task diagnostics'}).check();
  await panel.getByText('Execution log',{exact:true}).evaluate((summary:HTMLElement)=>summary.click());
  const logs=panel.locator('.execution-log');
  if(!benchmark){
   await expect(logs).toContainText('INVALID_ELEMENT_REFERENCE');
   await expect(logs).toContainText('OBJECTIVE_ALREADY_COMPLETE');
  }
  if(provider==='cloud')await expect(logs).toContainText('278544b2-39d1-4f38-b122-6bdd46ccde58');
  await expect(logs).not.toContainText(prompt);
  await expect(logs).not.toContainText(pageOnly);
  await expect(logs).not.toContainText(goal);
  await expect(logs).not.toContainText(responseOnly);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
}

test('an exact authored prompt is drafted and submitted once with independent reviews and zero provider calls',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-deterministic-composer-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const page=await context.newPage();
  await context.route('https://chatgpt.com/**',r=>r.fulfill({contentType:'text/html',body:`<main>
   <section role="log" id="transcript"></section><form aria-label="Composer"><textarea aria-label="Message"></textarea><button type="button" disabled>Send message</button></form>
   <script>
   const box=document.querySelector('textarea'),send=document.querySelector('button');
   box.addEventListener('input',()=>{send.disabled=!box.value;document.body.dataset.writes=String(1+Number(document.body.dataset.writes??0))});
   send.addEventListener('click',()=>{const p=document.createElement('p');p.dataset.messageAuthorRole='user';p.dataset.messageId='exact';
    p.textContent=box.value;document.querySelector('#transcript').append(p);box.value='';send.disabled=true;
    const answer=document.createElement('p');answer.dataset.messageAuthorRole='assistant';answer.dataset.messageId='answer';
    answer.dataset.messageStatus='complete';answer.textContent='A fixture response.';document.querySelector('#transcript').append(answer);
    document.body.dataset.sends=String(1+Number(document.body.dataset.sends??0));
   });
   </script></main>`}));
  await page.goto('https://chatgpt.com/');
  const panel=await context.newPage();
  await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   const calls={local:0,cloud:0};Object.assign(globalThis,{deterministicComposerCalls:calls});
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{
    availability:async()=> 'available',create:async()=>({destroy(){},prompt:async()=>{calls.local++;throw Error('Unexpected model call')}}),
   }});
   globalThis.fetch=async()=>{calls.cloud++;throw Error('Unexpected cloud call')};
  });
  const exact='Explain caching, then show one example.';
  await panel.getByRole('textbox',{name:'Command'}).fill('Type a prompt: “'+exact+'”; then submit it');
  await page.bringToFront();
  await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  const approval=panel.getByRole('region',{name:'Review browser draft'});
  await expect(approval.getByRole('textbox',{name:'Draft text'})).toHaveValue(exact);
  await expect(page.getByRole('textbox',{name:'Message'})).toHaveValue('');
  await approval.getByRole('button',{name:'Enter draft'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page.getByRole('textbox',{name:'Message'})).toHaveValue(exact);
  await expect(page.locator('body')).not.toHaveAttribute('data-sends');
  await expect(approval.getByRole('heading')).toHaveText('Send this prompt to the AI site?');
  await expect(approval).toContainText(exact);
  await expect(page.locator('body')).not.toHaveAttribute('data-sends');
  await approval.getByRole('button',{name:'Send prompt'}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page.locator('[data-message-id="exact"]')).toHaveText(exact);
  await expect(page.locator('body')).toHaveAttribute('data-writes','1');
  await expect(page.locator('body')).toHaveAttribute('data-sends','1');
  await expect(panel.locator('.result-message')).toContainText(/prompt submission verified\. a new response finished/i);
  expect(await panel.evaluate(()=>(globalThis as any).deterministicComposerCalls)).toEqual({local:0,cloud:0});
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
