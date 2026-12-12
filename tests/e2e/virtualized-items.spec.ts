import {approveLink} from './review-destination';
import {chromium,expect,test} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';

test('an explicitly ranked recycled list opens only the fourth article and stops if its overlap anchor changes',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-ranked-catalog-'));
 const extension=resolve('apps/extension/.output/chrome-mv3-test');
 const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',
  args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const reached:string[]=[];
  await context.route('https://example.com/ranked-article-*',r=>{
   reached.push(new URL(r.request().url()).pathname);
   return r.fulfill({contentType:'text/html',body:'<main>Article details</main>'});
  });
  await context.route('https://example.com/ranked-catalog*',r=>{
   const drift=new URL(r.request().url()).pathname.endsWith('drift');
   return r.fulfill({contentType:'text/html',body:`<style>
    body{margin:0} .scroll{height:192px;overflow-y:auto;overflow-anchor:none}
    .track{height:640px;position:relative}.row{position:absolute;height:64px;left:0;right:0}.row a{display:block;height:64px}
   </style><main><div class="scroll" role="list" aria-label="Articles"><div class="track"></div></div></main>
   <script>
    const list=document.querySelector('.scroll'),canvas=list.firstElementChild;
    const draw=(positions,changed)=>canvas.innerHTML=positions.map(n=>{
     const label=changed&&n===3?'Different anchor':'Catalog article '+n;
     const path='/ranked-article-'+(changed&&n===3?'other':n);
     return '<div class="row" role="listitem" aria-posinset="'+n+'" aria-setsize="10" style="top:'+((n-1)*64)+'px"><a href="'+path+'">'+label+'</a></div>';
    }).join('');
    draw([1,2,3],false);
    list.addEventListener('scroll',()=>{if(list.scrollTop>90)draw([3,4,5],${drift})});
   </script>`});
  });
  const site=await context.newPage();await site.goto('https://example.com/ranked-catalog');
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  await panel.evaluate(()=>{
   Object.defineProperty(globalThis,'LanguageModel',{configurable:true,value:{availability:async()=> 'unavailable'}});
   Object.assign(globalThis,{rankedPlannerCalls:0});
   globalThis.fetch=async()=>{(globalThis as any).rankedPlannerCalls++;throw Error('Unexpected planner request')};
  });
  const run=async()=>{
   await panel.getByRole('textbox',{name:'Command'}).fill('Open the fourth item in this tab');
   await site.bringToFront();
   await panel.evaluate(()=>document.querySelector('form')?.requestSubmit());
  };
  await run();
  await approveLink(panel,'https://example.com/ranked-article-4');
  await expect(panel.getByRole('status')).toContainText('Opened Catalog article 4');
  await expect(site).toHaveURL('https://example.com/ranked-article-4');
  await site.goto('https://example.com/ranked-catalog-drift');
  await run();
  await expect(panel.getByRole('status')).toContainText('The result order or document changed');
  await expect(site).toHaveURL('https://example.com/ranked-catalog-drift');
  expect(reached).toEqual(['/ranked-article-4']);
  expect(await panel.evaluate(()=>(globalThis as any).rankedPlannerCalls)).toBe(0);
 }finally{await context.close();await rm(dir,{recursive:true,force:true})}
});
