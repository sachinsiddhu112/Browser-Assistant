import {test,expect,chromium,type Page,type BrowserContext,type Worker} from '@playwright/test';
import {resolve} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {exact,alternate} from './benchmark-commands';
import {startBenchmarkSites,mediaId,reactPoints} from './benchmark-site-fixture';
import {installConversationFixture} from './conversation-fixture';
import {installLiveProviderPeer} from './live-provider-peer';
import {isChallengePage} from '../../tools/live-site-classifier.mjs';
import type {ClientEvent,ToolCall,ToolResult} from '../../packages/shared/src/conversation';

const mode=process.env.LIVE_BENCHMARK_MODE==='combined'?'combined':process.env.LIVE_BENCHMARK_MODE==='provider'?'provider':'public';
const controlled=mode==='provider',provider=mode!=='public';
const extension=resolve('apps/extension/.output/chrome-mv3-test');
const source='https://example.com/start';
const followups=['Is the source tab still open?','Take me back to where I was.','Undo both of the changes you just made.','Show the first three results.','Pause it now.','Read 1 email in my inbox','Did it actually answer? Check without sending again.','Go back to that list.','What does that section say about cleanup?','Return to the search results.'];
const now=()=>performance.now();
class Unavailable extends Error{}
const check=(condition:unknown,code:string)=>{if(!condition)throw Error(code)};
async function until<T>(fn:()=>Promise<T|undefined|false>,code:string,timeout=18000):Promise<T>{
 const end=now()+timeout;
 while(now()<end){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,100))}
 throw Error(code);
}
const pageBy=(context:BrowserContext,predicate:(u:URL)=>boolean)=>until(async()=>context.pages().find(p=>{try{return predicate(new URL(p.url()))}catch{return false}}),'expected_destination_not_observed');
const queryPage=(context:BrowserContext,host:string,query:string)=>pageBy(context,u=>u.hostname===host&&(u.searchParams.get('q')??u.searchParams.get('search_query')??'').toLowerCase().includes(query.toLowerCase()));
const waitForSite=async(page:Page)=>{
 try{await page.waitForLoadState('domcontentloaded',{timeout:20000})}catch{throw new Unavailable('site_load_timeout')}
 const u=new URL(page.url());if(!['https:'].includes(u.protocol))throw new Unavailable('site_navigation_unavailable');
 const signals=await page.evaluate(()=>{
  const form=document.querySelector('form#challenge-form,iframe[src*="recaptcha"]');
  return {url:location.href,title:document.title,body:(document.body?.innerText??'').slice(0,12001),challengeForm:Boolean(form&&form.getClientRects().length)};
 }).catch(()=>undefined);
 if(!signals||isChallengePage(signals))throw new Unavailable('site_challenge_or_signin');
 const http=await page.evaluate(()=> (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming&{responseStatus?:number}|undefined)?.responseStatus??0).catch(()=>0);
 if([401,403,429,503].includes(http))throw new Unavailable('site_http_'+http);
 return http;
};
const readJson=(text:string)=>JSON.parse(text) as {collection:string;items:{position:number;title?:string;url:string;stars?:number;description?:string}[]};
let sites:Awaited<ReturnType<typeof startBenchmarkSites>>|undefined;
test.beforeAll(async()=>{if(controlled)sites=await startBenchmarkSites()});
test.afterAll(async()=>sites?.close());
async function submit(panel:Page,site:Page,text:string){
 await panel.getByRole('textbox',{name:'Message'}).fill(text);
 await site.bringToFront();await panel.evaluate(()=>document.querySelector<HTMLFormElement>('form.composer')?.requestSubmit());
}
async function approve(panel:Page){await panel.getByRole('region',{name:'Browser action review'}).waitFor({timeout:12000});await panel.getByRole('button',{name:'Approve',exact:true}).evaluate((b:HTMLButtonElement)=>b.click())}
async function tabState(worker:Worker,id:number){return worker.evaluate(async id=>({muted:(await chrome.tabs.get(id)).mutedInfo?.muted,zoom:await chrome.tabs.getZoom(id)}),id)}
const reads=new Set(['task_plan','observe','capture','tabs','read_section','video_results','list_items','repositories','rank_catalog','verify_response']);
function allowed(caseIndex:number,follow:boolean,call:ToolCall){
 if(reads.has(call.name))return true;
 const a=call.args as Record<string,unknown>;
 if(follow){
  if(caseIndex===2)return call.name==='undo_tab_change'&&a.scope==='turn';
  if([1,7,9].includes(caseIndex))return call.name==='return_to_previous';
  if(caseIndex===4)return call.name==='media'&&a.operation==='pause';
  return false;
 }
 if(caseIndex===0)return call.name==='tab_action'&&a.operation==='open'&&!a.background;
 if(caseIndex===1)return call.name==='navigate'&&a.url==='https://github.com/'&&!a.newTab;
 if(caseIndex===2)return call.name==='tab_action'&&['mute','zoom_in'].includes(String(a.operation))&&a.tab===undefined;
 if([3,4,7,8,9].includes(caseIndex)){
  if(call.name==='search')return a.placement==='new'&&a.provider===({3:'google',4:'youtube',7:'google',8:'google',9:'github'} as Record<number,string>)[caseIndex];
  if(call.name==='open_item')return [4,7,8,9].includes(caseIndex)&&(!a.placement||a.placement==='current')&&(caseIndex===8||a.position===(caseIndex===7?2:1));
  if(caseIndex===4)return call.name==='media'&&a.operation==='play';
  if(caseIndex===8&&call.name==='navigate')return a.url==='https://react.dev/reference/react/useEffect'&&!a.newTab;
 }
 if(caseIndex===6){
  if(call.name==='navigate')return a.url==='https://chatgpt.com/'&&a.newTab===true&&a.background===false;
  if(call.name==='draft_prompt')return typeof a.text==='string'&&/morning/i.test(a.text)&&/280/.test(a.text)&&/\bX\b/i.test(a.text);
  return call.name==='submit_prompt';
 }
 return false;
}
async function runCase(i:number,variant:'original'|'alternate'){
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-live-ba-'));
 let context:BrowserContext|undefined, live:Awaited<ReturnType<typeof installLiveProviderPeer>>|undefined;
 const started=now();let firstTurnMs:number|undefined,followupMs:number|undefined,firstTextMs:number|undefined;
 let toolCalls=0,images=0,wireBytes=0,status='failed',reason='unclassified',siteResponses=0,challengeStatus=0;
 const caseId='BA-'+String(i+1).padStart(2,'0');
 let scriptedEvents:(()=>Promise<ClientEvent[]>)|undefined;
 const visit=async(page:Page)=>{
  const http=await waitForSite(page);
  if(!controlled&&http>=200&&http<400)siteResponses++;
 };
 const measurements: {ms:number;requestBytes:number;status:number;firstTextMs?:number;inputTokens?:number;outputTokens?:number}[]=[];
 try{
  if(provider&&(!process.env.OPENAI_API_KEY||!process.env.OPENAI_MODEL))throw new Unavailable('provider_credentials_missing');
  if(!controlled&&[5,6].includes(i))throw new Unavailable('dedicated_test_account_required');
  // Prior CI runs independently attempted both phrasings three times. Avoid
  // further hammering rate-limited/unauthorized sites on automated pushes.
  // A manual unfiltered run attempts every public workflow again.
  if(mode==='public'&&process.env.LIVE_BENCHMARK_SKIP_PREVIOUSLY_BLOCKED==='1'){
   if([3,7,8].includes(i))throw new Unavailable('not_retried_after_repeated_google_http_429');
   if(i===4)throw new Unavailable('not_retried_after_repeated_youtube_http_401');
  }
  context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension,...(sites?.args??[])]});
  const ctx=context;
  if(!controlled){
   // Only seed the source page. No target site is mocked or routed.
   await context.route(source,r=>r.fulfill({contentType:'text/html',body:'<main><h1>Benchmark starting page</h1></main>'}));
   context.on('response',r=>{if(r.url()!==source&&r.request().isNavigationRequest()&&r.request().resourceType()==='document'){siteResponses++;if([401,403,429,503].includes(r.status()))challengeStatus=r.status()}});
  }
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const site=await context.newPage();await site.goto(source);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const peer=provider?undefined:await installConversationFixture(worker);scriptedEvents=peer?.events;
  if(provider)live=await installLiveProviderPeer(worker);
  await panel.getByRole('status',{name:'Conversation status'}).waitFor();
  const originalTabs=await worker.evaluate(async()=>chrome.tabs.query({}));
  const tabId=originalTabs.find(t=>t.url==='https://example.com/start')!.id!;
  if(i===2)await worker.evaluate(async id=>{await chrome.tabs.setZoom(id,1.25);await chrome.tabs.update(id,{muted:false})},tabId);
  const goal=(variant==='original'?exact:alternate)[i];
  let seq=0,turnId='',modelDestination='';
  const results:ToolResult[]=[];
  const scriptedTurn=async(text:string,page:Page)=>{
   const t=now();await submit(panel,page,text);
   const turns=await until(async()=>{const all=(await peer!.events()).filter(e=>e.type==='turn');return all.length===seq+1?all:undefined},'turn_not_received');
   turnId=turns[seq++].id;return t;
  };
  const scriptedTool=async(name:ToolCall['name'],args:unknown,review=false)=>{
   const id='live-'+(++toolCalls);await peer!.send({type:'tool',id:turnId,call:{id,name,args}});
   if(review){
    const region=panel.getByRole('region',{name:'Browser action review'});
    const outcome=await until(async()=>{if(await region.isVisible())return 'review';if((await peer!.events()).some(e=>e.type==='result'&&e.result.id===id))return 'result'},'tool_result_or_review_timeout',30000);
    if(outcome==='review'){
     if(!['undo_tab_change','draft_prompt','submit_prompt'].includes(name))throw Error('unexpected_low_risk_approval_'+name);
     await approve(panel);
    }
   }
   const e=await until(async()=>(await peer!.events()).find(e=>e.type==='result'&&e.result.id===id),'tool_result_timeout',30000);
   if(e.type!=='result')throw Error('invalid_tool_result');
   if(e.result.status!=='ok'){
    if(challengeStatus)throw new Unavailable('site_http_'+challengeStatus);
    const evidenceCode=/Repository ranking could not be verified: (unavailable|insufficient|inexact_count|ambiguous|missing_description)/.exec(e.result.observation.text)?.[1];
    let navigationCode='';
    if(name==='open_item'&&e.result.status==='uncertain'){
     const selected=args as {collection:string;position:number};
     const lists=results.flatMap(result=>{try{return [readJson(result.observation.text)]}catch{return []}});
     const destination=lists.find(list=>list.collection===selected.collection)?.items?.find(item=>item.position===selected.position)?.url;
     if(destination){
      const tabs=await worker.evaluate(async()=>chrome.tabs.query({}));
      navigationCode=tabs.some(t=>t.pendingUrl===destination)?'_requested_pending':tabs.some(t=>t.url===destination)?'_requested_committed':'_destination_not_observed';
     }
    }
    throw Error('tool_'+name+'_'+e.result.status+(evidenceCode?'_'+evidenceCode:'')+navigationCode);
   }
   results.push(e.result);return e.result.observation.text;
  };
  const finish=async()=>{await peer!.send({type:'done',id:turnId,text:'Benchmark operation completed.'});await expect(panel.getByRole('button',{name:'Send',exact:true})).toBeVisible({timeout:10000})};
  const infer=async(text:string,page:Page,follow:boolean)=>{
   const start=now();const before=await live!.events();
   await submit(panel,page,text);
   let cursor=before.received.length;
   const end=start+235000;
   while(now()<end){
    const events=await live!.events();
    for(;cursor<events.received.length;cursor++){
     const event=events.received[cursor];
     if(event.type==='delta'&&firstTextMs===undefined)firstTextMs=Math.round(now()-start);
     if(event.type==='tool'){
      toolCalls++;
      if(!allowed(i,follow,event.call))throw Error('unexpected_model_operation_'+event.call.name);
      if(!controlled&&challengeStatus)throw new Unavailable('site_http_'+challengeStatus);
      if(event.call.name==='open_item'){
       const args=event.call.args as {collection:string;position:number};
       const candidates=events.sent.filter((e):e is Extract<ClientEvent,{type:'result'}>=>e.type==='result'&&e.result.status==='ok')
        .flatMap(e=>{try{return [readJson(e.result.observation.text)]}catch{return []}});
       const list=candidates.find(x=>x.collection===args.collection);
       const item=list?.items?.find(x=>x.position===args.position);
       if(!item)throw Error('model_selected_unobserved_rank');
       if(i===8&&new URL(item.url).hostname!=='react.dev')throw Error('model_selected_unofficial_react_site');
       modelDestination=item.url;
       if(!controlled){
        const target=ctx.pages().find(p=>p.url().includes('google.com/search')||p.url().includes('youtube.com/results')||p.url().includes('github.com/search'));
        if(!target)throw Error('live_rank_source_missing');
        await visit(target);
        // Independent DOM check of organic Google or YouTube order. GitHub
        // must at least expose the exact public repository link being opened.
        const selector=i===4?'ytd-video-renderer a#video-title':i===9?'[data-testid="results-list-item"] a[href], [data-testid="results-list"] h3 a[href]':'a:has(h3)';
        const hrefs=await target.locator(selector).evaluateAll(nodes=>nodes.map(n=>(n as HTMLAnchorElement).href).filter(Boolean));
        const canonical=(value:string)=>{try{const u=new URL(value);if(u.hostname.endsWith('google.com')&&u.pathname==='/url')return u.searchParams.get('q')??u.searchParams.get('url')??value;return u.origin+u.pathname+(u.hostname==='www.youtube.com'?'?v='+u.searchParams.get('v'):'')}catch{return value}};
        const unique=[...new Set(hrefs.map(canonical))];
        const wanted=canonical(item.url);
        if(i===4||i===7)check(unique[args.position-1]===wanted,'independent_live_rank_mismatch');
        else check(unique.includes(wanted),'independent_live_link_missing');
       }
      }
      if(!controlled&&event.call.name==='media'&&!follow){
       const video=ctx.pages().find(p=>p.url().includes('youtube.com/watch'));
       if(!video||!/event loop|javascript/i.test(await video.title()))throw new Unavailable('video_identity_unverified');
      }
      // Only review a bounded operation approved by the benchmark policy; the
      // production UI and executor remain responsible for actual authorization.
      const review=panel.getByRole('region',{name:'Browser action review'});
      const outcome=await until(async()=>{
       if((await live!.events()).sent.some(e=>e.type==='result'&&e.result.id===event.call.id))return 'result';
       if(await review.isVisible())return 'review';
      },'model_tool_result_or_review_timeout',30000);
      if(outcome==='review'){if(!['undo_tab_change','draft_prompt','submit_prompt'].includes(event.call.name))throw Error('unexpected_low_risk_approval_'+event.call.name);await approve(panel);}
     }
     if(event.type==='error'||event.type==='partial')throw Error('provider_or_socket_error');
     if(event.type==='done'){
      await expect(panel.getByRole('button',{name:'Send',exact:true})).toBeVisible({timeout:10000});
      const all=(await live!.events()).sent.filter((e):e is Extract<ClientEvent,{type:'result'}>=>e.type==='result');
      results.splice(0,results.length,...all.map(e=>e.result));
      return event.text;
     }
    }
    await new Promise(r=>setTimeout(r,100));
   }
   throw Error('provider_turn_timeout');
  };
  const t=now();let page=site,answer='',expectedDestination='';
  if(provider&&i===5){
   // Gmail deliberately remains a private, local-only workflow. It must not
   // be sent to the provider even in the synthetic mailbox benchmark.
   await submit(panel,site,goal);await approve(panel);await approve(panel);
   await panel.getByRole('log').getByText(/Alpha Labs, Beta Corp/).waitFor({timeout:18000});
   check((await live!.events()).sent.length===0,'gmail_sent_to_cloud');
   page=await pageBy(ctx,u=>u.hostname==='mail.google.com');
  }else if(provider){answer=await infer(goal,site,false)}
  else{
   await scriptedTurn(goal,site);
   if(i===0)await scriptedTool('tab_action',{operation:'open'},true);
   if(i===1){await scriptedTool('navigate',{url:'https://github.com/'},true);await visit(site)}
   if(i===2){await scriptedTool('tab_action',{operation:'mute'},true);await scriptedTool('tab_action',{operation:'zoom_in'},true)}
   if([3,4,7,8,9].includes(i)){
    const q=({3:'Agents-Kart',4:'JavaScript event loop',7:'NestJS documentation',8:'React official documentation',9:'NestJS'} as Record<number,string>)[i];
    const p=i===4?'youtube':i===9?'github':'google';
    await scriptedTool('search',{provider:p,query:q,placement:'new'},true);
    page=await queryPage(ctx,p==='youtube'?'www.youtube.com':p==='github'?'github.com':'www.google.com',q);
    await visit(page);
    if(i===4||i===7||i===8){
     const list=readJson(await scriptedTool('list_items',{count:i===8?10:i===7?3:1}));
     check(list.items.length>=(i===7?3:1),'insufficient_results');
     if(i===8){
      const official=list.items.find(x=>new URL(x.url).hostname==='react.dev');
      if(!official)throw new Unavailable('official_react_result_not_observed');
      await scriptedTool('open_item',{collection:list.collection,position:official.position},true);
      await visit(page);
      // Actual result may be the docs homepage. Only use an observed real link.
      if(!page.url().includes('/reference/react/useEffect')){
       const link=page.locator('a[href="/reference/react/useEffect"]').first();
       if(!await link.count())throw new Unavailable('useeffect_link_not_observed');
       // Navigate only to the unambiguous visible official link.
       await scriptedTool('navigate',{url:'https://react.dev/reference/react/useEffect'},true);
      }
      await scriptedTool('read_section',{heading:'useEffect'});
     }else{
      const item=list.items.find(x=>x.position===(i===7?2:1));check(item,'requested_rank_missing');expectedDestination=item!.url;
      await scriptedTool('open_item',{collection:list.collection,position:item!.position},true);
      await visit(page);
      if(i===4){
       // Do not play an unverified live result automatically. Inspect its
       // educational title and player before attempting public playback.
       if(!/event loop|javascript/i.test(await page.title()))throw new Unavailable('video_identity_unverified');
       await scriptedTool('media',{operation:'play'},true);
      }
     }
    }
    if(i===9){
     const ranking=readJson(await scriptedTool('repositories',{}));check(ranking.items.length===3,'three_exact_repositories_missing');
     check(ranking.items.every(x=>Number.isSafeInteger(x.stars)&&!!x.description),'repository_evidence_missing');
     check(ranking.items[0].stars!>ranking.items[1].stars!&&ranking.items[1].stars!>=ranking.items[2].stars!,'repository_ranking_invalid');
     expectedDestination=ranking.items[0].url;await scriptedTool('open_item',{collection:ranking.collection,position:1},true);await visit(page);
    }
   }
   await finish();
  }
  firstTurnMs=Math.round(now()-t);
  const added=[0,3,4,5,6,7,8,9].includes(i)?1:0;
  check((await worker.evaluate(async()=>chrome.tabs.query({}))).length===originalTabs.length+added,'incorrect_tab_count');
  if(i!==1)check(site.url()===source,'source_tab_changed');
  if(i===0)check((await worker.evaluate(async()=> (await chrome.tabs.query({active:true}))[0]?.id))!==tabId,'new_tab_not_active');
  if(i===1)check(new URL(site.url()).hostname==='github.com','github_wrong_destination');
  if(i===2){const s=await tabState(worker,tabId);check(s.muted===true&&s.zoom===1.5,'mute_or_zoom_not_verified')}
  if(i===3)page=await queryPage(ctx,'www.google.com','Agents-Kart');
  if(i===4){
   page=await pageBy(ctx,u=>u.hostname==='www.youtube.com'&&u.pathname==='/watch');
   if(controlled)check(new URL(page.url()).searchParams.get('v')===mediaId,'wrong_first_video');
   if(mode==='combined')check(page.url()===modelDestination||new URL(page.url()).searchParams.get('v')===new URL(modelDestination).searchParams.get('v'),'wrong_live_first_video');
   check(results.some(x=>x.status==='ok'&&/Playback progress verified/.test(x.observation.text)),'playback_not_verified');
  }
  if(i===6){
   page=await pageBy(ctx,u=>u.hostname==='chatgpt.com');
   check(await page.evaluate(()=> (window as any).sends)===1,'send_count_not_one');
   check(results.some(x=>x.status==='ok'&&/fresh associated completed response verified/.test(x.observation.text)),'response_not_verified');
   check((await page.locator('[data-message-author-role=assistant]').innerText()).length<280,'response_length_invalid');
  }
  if(i===7){if(controlled)expectedDestination='https://example.org/second';else if(provider)expectedDestination=modelDestination;check(ctx.pages().some(p=>p.url()===expectedDestination),'wrong_second_result');page=ctx.pages().find(p=>p.url()===expectedDestination)!}
  if(i===8){
   page=await pageBy(ctx,u=>u.hostname==='react.dev'&&u.pathname.includes('useEffect'));
   check(results.some(x=>x.status==='ok'&&/useEffect/i.test(x.observation.text)),'section_not_observed');
   if(provider){check(answer.split('\n').filter(l=>/^\s*(?:\d+[.)]|[-*])\s/.test(l)).length===5,'five_point_answer_missing');if(controlled)check(reactPoints.every(p=>results.some(x=>x.observation.text.includes(p))),'fixture_section_evidence_missing')}
  }
  if(i===9){if(controlled)expectedDestination='https://github.com/nestjs/nest';else if(provider)expectedDestination=modelDestination;check(ctx.pages().some(p=>p.url()===expectedDestination),'wrong_highest_repository');page=ctx.pages().find(p=>p.url()===expectedDestination)!}
  if(controlled&&i===7)check(['First result','Second result','Third result'].every(x=>answer.toLowerCase().includes(x.toLowerCase())),'three_ranked_results_not_reported');
  if(controlled&&i===9)check(['nestjs/nest','example/router','other/third'].every(x=>answer.toLowerCase().includes(x)),'three_ranked_repositories_not_reported');
  const second=now();
  if(provider&&i===5){await submit(panel,site,followups[i]);await panel.getByRole('log').getByText(/Local Gmail previews/).waitFor({timeout:18000});check((await live!.events()).sent.length===0,'gmail_followup_sent_to_cloud')}
  else if(provider){const followAnswer=await infer(followups[i],page,true);if(controlled&&i===3)check(['First result','Second result','Third result'].every(x=>followAnswer.toLowerCase().includes(x.toLowerCase())),'followup_ranked_results_missing');if(i===8)check(/cleanup/i.test(followAnswer),'cleanup_followup_missing');}
  else{
   await scriptedTurn(followups[i],page);
   if(i===0)await scriptedTool('tabs',{});
   if([1,7,9].includes(i))await scriptedTool('return_to_previous',{},true);
   if(i===2)await scriptedTool('undo_tab_change',{scope:'turn'},true);
   if(i===3)await scriptedTool('list_items',{count:3});
   if(i===4)await scriptedTool('media',{operation:'pause'},true);
   if(i===8)await scriptedTool('read_section',{heading:'useEffect'});
   await finish();
  }
  followupMs=Math.round(now()-second);
  if(i===1)check(site.url()===source,'undo_navigation_failed');
  if(i===2){const state=await tabState(worker,tabId);check(state.muted===false&&state.zoom===1.25,'undo_tab_state_failed')}
  if(i===4)check(await page.locator('video').first().evaluate((v:HTMLVideoElement)=>v.paused),'pause_not_verified');
  if(i===6)check(await page.evaluate(()=> (window as any).sends)===1,'duplicate_send');
  if(i===7||i===9)check(new URL(page.url()).pathname==='/search','followup_search_not_restored');
  if(!controlled&&![0,2].includes(i))check(siteResponses>0,'no_live_document_response');
  status='passed';reason='verified';
 }catch(e){
  if(e instanceof Unavailable){status='blocked';reason=e.message}
  else if(challengeStatus){status='blocked';reason='site_http_'+challengeStatus}
  else{reason=e instanceof Error&&/^[a-z0-9_]+$/.test(e.message)?e.message:'unclassified_browser_or_model_failure'}
 }finally{
  if(live){try{const events=await live.events();for(const event of events.sent){wireBytes+=Buffer.byteLength(JSON.stringify(event));if(event.type==='turn'&&event.context?.image||event.type==='result'&&event.result.observation.image)images++}measurements.push(...live.measurements)}catch{}}
  else if(scriptedEvents){try{for(const event of await scriptedEvents())wireBytes+=Buffer.byteLength(JSON.stringify(event))}catch{}}
  const record={mode:controlled?'live_provider_controlled_sites':provider?'live_provider_public_sites':'public_sites_scripted_tool_driver',caseId,variant,status,reason,
   wallMs:Math.round(now()-started),firstTurnMs,followupMs,firstTextMs,toolCalls,images,wireBytes,siteResponses,providerCalls:measurements.length,
   providerMeasurements:measurements};
  console.log('LIVE_BENCHMARK_SAMPLE '+JSON.stringify(record));
  try{await context?.close()}finally{try{await live?.close()}finally{await rm(dir,{recursive:true,force:true})}}
 }
 // A blocked site is not a successful case. Use a failing gate so this cannot
 // be misinterpreted as all ten actual workflows passing.
 check(status==='passed',caseId+'_'+status+'_'+reason);
}
for(const variant of ['original','alternate'] as const)for(let i=0;i<exact.length;i++){
 // Private-account workflows are not exercised against real production accounts.
 if(!controlled&&process.env.LIVE_BENCHMARK_PUBLIC_SCOPE==='1'&&[5,6].includes(i))continue;
 test(mode+' BA-'+String(i+1).padStart(2,'0')+' '+variant,async()=>runCase(i,variant));
}

// BA-09's Google search may be blocked independently of the official React
// site's reader. Report this supplementary probe separately; never substitute
// it for the original complete workflow.
if(mode==='public')test('public supporting probe: direct React useEffect section',async()=>{
 const dir=await mkdtemp(resolve(tmpdir(),'assistant-react-live-'));
 let context:BrowserContext|undefined;
 const start=now();let status='failed',reason='unclassified';
 try{
  context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:process.env.PW_HEADLESS==='1',args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const site=await context.newPage();const response=await site.goto('https://react.dev/reference/react/useEffect',{timeout:25000});
  if(!response||!response.ok())throw new Unavailable('react_http_'+(response?.status()??0));
  await waitForSite(site);
  const panel=await context.newPage();await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/sidepanel.html');
  const peer=await installConversationFixture(worker);
  await expect(panel.getByRole('status',{name:'Conversation status'})).toHaveText('Ready');
  await submit(panel,site,'Find and read the useEffect section on this official page.');
  const turn=await until(async()=>(await peer.events()).find(e=>e.type==='turn'),'turn_not_received');
  await peer.send({type:'tool',id:turn.id,call:{id:'live-react-section',name:'read_section',args:{heading:'useEffect'}}});
  const e=await until(async()=>(await peer.events()).find(e=>e.type==='result'&&e.result.id==='live-react-section'),'react_read_timeout');
  check(e.type==='result'&&e.result.status==='ok','react_section_not_verified');
  if(e.type!=='result')throw Error('react_section_not_verified');
  check(/useEffect/i.test(e.result.observation.text)&&/external system|synchroniz|effect/i.test(e.result.observation.text),'react_section_evidence_missing');
  await peer.send({type:'done',id:turn.id,text:'Official section observed.'});
  await expect(panel.getByRole('log')).toContainText('Official section observed.');
  status='passed';reason='verified';
 }catch(e){if(e instanceof Unavailable){status='blocked';reason=e.message}else reason=e instanceof Error&&/^[a-z0-9_]+$/.test(e.message)?e.message:'unclassified_browser_failure'}
 finally{console.log('LIVE_SITE_PROBE '+JSON.stringify({site:'react.dev',probe:'direct_useEffect_section',status,reason,wallMs:Math.round(now()-start)}));await context?.close();await rm(dir,{recursive:true,force:true})}
 check(status==='passed','react_probe_'+status+'_'+reason);
});
