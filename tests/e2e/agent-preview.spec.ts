import {test,expect,chromium} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

for(const [name,markup] of [
 ['native textarea','<textarea aria-label="Message"></textarea>'],
 ['contenteditable','<div style="min-height:30px" contenteditable="true" role="textbox" aria-label="Message"></div>'],
] as const){
 test('dynamic preview observes the expanded section and drafts in a '+name+' without sending',async()=>{
  const directory=await mkdtemp(resolve(tmpdir(),'assistant-agent-preview-'));
  const extension=resolve('apps/extension/.output/chrome-mv3-test');
  const context=await chromium.launchPersistentContext(directory,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
   args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  try{
   const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
   const site=await context.newPage();
   const body='<main><p>Fixture page</p><details><summary>Open composer</summary>'+markup+'</details>'+
    '<button onclick="document.body.dataset.sent=\'yes\'">Send</button></main>';
   await site.route('https://example.org/**',r=>r.fulfill({contentType:'text/html',body}));
   await site.goto('https://example.org/');
   const panel=await context.newPage();
   await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
   await panel.evaluate(()=>{
    Object.defineProperty(window,'LanguageModel',{configurable:true,value:{
     availability:async()=> 'available',
     create:async()=>({destroy:()=>{},prompt:async(raw:string)=>{
      const {observation}=JSON.parse(raw);
      const element=observation.elements.find((e:{kind:string;label:string})=>e.kind==='editable'&&e.label==='Message');
      if(!element){
       const section=observation.elements.find((e:{kind:string})=>e.kind==='disclosure');
       if(!section)throw new Error('No observed editor or section');
       return JSON.stringify({decision:{kind:'expand',observation:observation.id,element:section.id}});
      }
      return JSON.stringify({decision:{kind:'draft',observation:observation.id,element:element.id,text:'What time is it in EST?'}});
     }}),
    }});
    globalThis.fetch=async()=>{throw new Error('An on-device task must not use cloud')};
   });
   await panel.getByRole('checkbox',{name:'Dynamic agent preview'}).check();
   await panel.getByRole('textbox',{name:'Command'}).fill('Draft this question: What time is it in EST?');
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
   const review=panel.getByRole('region',{name:'Review browser draft'});
   await expect(review).toContainText('What time is it in EST?');
   await expect(site.locator('details')).toHaveAttribute('open','');
   const editor=site.getByRole('textbox',{name:'Message'});
   const content=()=>editor.evaluate(el=>el instanceof HTMLTextAreaElement?el.value:el.textContent);
   expect(await content()).toBe('');
   await review.getByRole('button',{name:'Enter draft'}).evaluate((el:HTMLButtonElement)=>el.click());
   await expect.poll(content).toBe('What time is it in EST?');
   await expect(panel.locator('.result-message')).toContainText('did not submit it');
   await expect(site.locator('body')).not.toHaveAttribute('data-sent','yes');
  }finally{await context.close();await rm(directory,{recursive:true,force:true})}
 });
}
