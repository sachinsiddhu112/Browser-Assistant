import {PageEvidence,type ObjectiveOutputReference} from '@browser-assistant/shared';
import type {z} from 'zod';
import type {BrowserAdapter,BrowserTab} from './browser-adapter';
import {replayableCatalogUrl} from '../context/navigation-provenance';
import {referenceKey} from './item-catalog';
import {outcomeReport,type ObjectiveOutcome,type TaskOutcomeReport} from './outcomes';
import {ObjectiveOutputStore} from './objective-output-store';

export function tabHeadingComparison(goal:string){
 const command=goal.trim();
 // Exact, quoted Chrome titles are an explicit local resource reference,
 // not a search. Ambiguity is checked against the live window below.
 const named=/^(?:please\s+)?compare (?:the )?(?:headings|topics) (?:in|on|of) (?:the )?tabs (?:"([^"\r\n]{1,120})"|“([^”\r\n]{1,120})”) (?:and|with|against) (?:"([^"\r\n]{1,120})"|“([^”\r\n]{1,120})”)[.!?]?$/i.exec(command);
 if(named){
  const leftTitle=(named[1]??named[2]).trim(),otherTitle=(named[3]??named[4]).trim();
  if(leftTitle&&otherTitle&&!/[\x00-\x1f\x7f]/.test(leftTitle+otherTitle))return {leftTitle,otherTitle};
  return;
 }
 const two=/^(?:please\s+)?compare (?:the )?(?:headings|topics) (?:in|on|of) tabs? ([1-9]\d?) (?:and|with|against) (?:tab )?([1-9]\d?)[.!?]?$/i.exec(command);
 if(two)return {leftIndex:Number(two[1])-1,otherIndex:Number(two[2])-1};
 const match=/^(?:please\s+)?compare (?:the )?(?:headings|topics) (?:on|of) (?:this|the current) page (?:with|to|against) (?:those (?:on|in) )?tab ([1-9]\d?)[.!?]?$/i.exec(command);
 if(!match)return;
 return {otherIndex:Number(match[1])-1};
}

// Serialized into the tab. Collect only main content headings from the exact
// route, never form fields, third-party frames, links or page body text.
export function captureTabHeadings(url:string){
 if(location.href!==url||document.querySelector('input[type="password"],input[autocomplete="one-time-code"],[contenteditable="true"][role="textbox"],dialog[open],[aria-modal="true"]'))return null;
 const main=document.querySelector('main,[role="main"],article');
 if(!main)return null;
 const headings:string[]=[];
 for(const node of Array.from(main.querySelectorAll<HTMLElement>('h1,h2,h3,[role="heading"]')).slice(0,160)){
  if(node.closest('[hidden],[inert],[aria-hidden="true"],nav,aside,form,dialog,[data-private],[data-sensitive],[role="log"]')||
   node.querySelector('[data-private],[data-sensitive],input,textarea,[contenteditable]')||!node.getClientRects().length)continue;
  if(!node.checkVisibility({visibilityProperty:true,opacityProperty:true}))continue;
  const text=node.innerText?.replace(/\s+/g,' ').trim();
  if(text&&text.length<=120&&!headings.includes(text))headings.push(text);
  if(headings.length===8)break;
 }
 return headings;
}

type HeadingReceipt={producer:'o1'|'o2';revision:1;page:z.infer<typeof PageEvidence>;observationId:string;headings:string[]};
type ReadResult={message:string;outcome:TaskOutcomeReport};
type Input={
 adapter:BrowserAdapter;windowId:number;signal:AbortSignal;
 allowed(tab:BrowserTab):Promise<boolean>;
 authorizePage(page:z.infer<typeof PageEvidence>,url:string):boolean;
}&({leftIndex?:number;otherIndex:number;leftTitle?:never;otherTitle?:never}|
 {leftTitle:string;otherTitle:string;leftIndex?:never;otherIndex?:never});
export async function compareTabHeadings({adapter,windowId,leftIndex,otherIndex,leftTitle,otherTitle,signal,allowed,authorizePage}:Input):Promise<ReadResult>{
 const named=leftTitle!==undefined&&otherTitle!==undefined;
 const leftLabel=named?'in the first named tab':leftIndex===undefined?'on the current page':'in tab '+(leftIndex+1);
 const rightLabel=named?'in the second named tab':'in tab '+(otherIndex!+1);
 const outcomes:ObjectiveOutcome[]=[
  {id:'o1',label:'Read headings '+leftLabel,requirement:'observed_page_summarized',dependsOn:[],mandatory:true,status:'pending',revision:1,checks:0},
  {id:'o2',label:'Read headings '+rightLabel,requirement:'observed_page_summarized',dependsOn:[],mandatory:true,status:'pending',revision:1,checks:0},
  {id:'o3',label:'Compare both verified heading sets',requirement:'requested_criteria_satisfied',dependsOn:['o1','o2'],mandatory:true,status:'pending',revision:1,checks:0},
 ];
 const stopped=(message:string):ReadResult=>{
  for(const row of outcomes){row.status='blocked';row.evidence=undefined;row.code='OUTCOME_UNVERIFIED'}
  return {message,outcome:outcomeReport(outcomes)};
 };
 const safe=(tab:BrowserTab)=>tab.id!==undefined&&tab.windowId===windowId&&!!tab.url&&
  tab.status==='complete'&&!tab.pendingUrl&&!!replayableCatalogUrl(tab.url);
 try{
  signal.throwIfAborted();
  const tabs=await adapter.listTabs({windowId});
  const hasTitle=(tab:BrowserTab,title:string|undefined)=>!!title&&tab.title?.trim()===title;
  const left=(tab:BrowserTab)=>named?hasTitle(tab,leftTitle):leftIndex===undefined?tab.active:tab.index===leftIndex;
  const right=(tab:BrowserTab)=>named?hasTitle(tab,otherTitle):tab.index===otherIndex;
  const leftTabs=tabs.filter(left);
  const rightTabs=tabs.filter(right);
  if(leftTabs.length!==1||rightTabs.length!==1||leftTabs[0].id===rightTabs[0].id)
   return stopped(named?'The two exact titles must each match one different tab in this Chrome window. Use tab numbers if titles are missing or repeated. No tab was read or switched.':
    'Choose two different tabs in this Chrome window. No tab was read or switched.');
  const pairs:[BrowserTab,BrowserTab]=[leftTabs[0],rightTabs[0]];
  if(pairs.some(tab=>!safe(tab))||!await allowed(pairs[0])||!await allowed(pairs[1]))
   return stopped('Both tabs must be eligible public HTTPS pages with website access already granted. No tab was read or switched.');
  const checkTabs=async()=>{
   signal.throwIfAborted();
   if(named){
    const live=await adapter.listTabs({windowId});
    const sources=[live.filter(left),live.filter(right)];
    if(sources.some((set,i)=>set.length!==1||set[0].id!==pairs[i].id))return false;
   }
   for(const [i,old] of pairs.entries()){
    const tab=await adapter.getTab(old.id!);
    if(!safe(tab)||tab.url!==old.url||tab.active!==old.active||tab.index!==old.index||
       named&&!(i===0?left(tab):right(tab))||!await allowed(tab))return false;
   }
   return true;
  };
  const pins=await Promise.all(pairs.map(async tab=>{
   const bound=await adapter.bindDocument({tabId:tab.id!});
   if(bound.tabId!==tab.id||bound.documentIds.length!==1)return;
   const page=PageEvidence.safeParse({tabId:tab.id,windowId,documentId:bound.documentIds[0],sourceKey:await referenceKey(tab.url!)});
   return page.success&&authorizePage(page.data,tab.url!)?page.data:undefined;
  }));
  if(pins.some(pin=>!pin)||!await checkTabs())return stopped('A tab changed or is not eligible for this comparison. No comparison was made.');
  const read=async(index:0|1):Promise<HeadingReceipt|undefined>=>{
   const page=pins[index]!,url=pairs[index].url!;
   signal.throwIfAborted();
   const bound=await adapter.bindDocument({tabId:page.tabId,documentIds:[page.documentId]});
   if(bound.tabId!==page.tabId||bound.documentIds.length!==1||bound.documentIds[0]!==page.documentId)return;
   const [captured]=await adapter.executeScript({target:bound,func:captureTabHeadings,args:[url]});
   const headings=captured?.result;
   if(captured?.documentId!==page.documentId||!Array.isArray(headings)||headings.length<1||headings.length>8||
      headings.some(value=>typeof value!=='string'||!value.trim()||value.length>120||/[\x00-\x1f]/.test(value)))return;
   return {producer:index===0?'o1':'o2',revision:1,page,observationId:crypto.randomUUID(),headings};
  };
  const first=await read(0),second=await read(1);
  if(!first||!second||!await checkTabs())
   return stopped('I couldn’t verify rendered headings on both original pages. No comparison was made.');
  const freshFirst=await read(0),freshSecond=await read(1);
  if(!freshFirst||!freshSecond||JSON.stringify(first.headings)!==JSON.stringify(freshFirst.headings)||
     JSON.stringify(second.headings)!==JSON.stringify(freshSecond.headings)||!await checkTabs())
   return stopped('A tab or its headings changed during verification. No comparison was made.');
  // An unchanged URL is not enough; rebind both documents after the read.
  for(const page of [first.page,second.page]){
   const doc=await adapter.bindDocument({tabId:page.tabId,documentIds:[page.documentId]});
   if(doc.tabId!==page.tabId||doc.documentIds.length!==1||doc.documentIds[0]!==page.documentId)
    return stopped('An original tab document changed. No comparison was made.');
  }
  if(!await checkTabs())return stopped('A tab changed before comparison. No comparison was made.');
  const ref=(objectiveId:string):ObjectiveOutputReference=>({type:'objective_output',objectiveId,revision:1,outputKey:'read_page',evidence:'comparison_headings'});
  const initial=[first,second] as const,refs=initial.map(receipt=>ref(receipt.producer)),taskId=crypto.randomUUID();
  const outputs=new ObjectiveOutputStore(taskId,[
   {id:'o1',requirement:'summarize_page',dependsOn:[],source:'',authority:{kind:'tab_headings'}},
   {id:'o2',requirement:'summarize_page',dependsOn:[],source:'',authority:{kind:'tab_headings'}},
   {id:'o3',requirement:'summarize_page',dependsOn:['o1','o2'],source:'',authority:{kind:'heading_comparison'},input:refs[0],additionalInputs:[refs[1]]},
  ]);
  const verified=new Set(initial.map(row=>row.producer));
  for(const [i,receipt] of initial.entries())outputs.publish({taskId,outputKey:'read_page',objectiveId:receipt.producer,
   page:receipt.page,read:{kind:'tab_headings',count:receipt.headings.length},
   actionId:i+1,revision:receipt.revision,observationId:receipt.observationId},verified);
  // The graph carries structural proof only. Resolve both explicit inputs,
  // then recover payloads from this run's memory by verified observation ID.
  const bodies=new Map(initial.map(receipt=>[receipt.observationId,receipt]));
  const resolved=outputs.scheduleInputs('o3',verified)?.map(({output,role})=>
   role==='independent_read'&&output.outputKey==='read_page'&&output.read.kind==='tab_headings'?bodies.get(output.observationId):undefined)??[];
  const [firstResult,secondResult]=resolved;
  if(!firstResult||!secondResult||firstResult.page.tabId===secondResult.page.tabId)
   return stopped('I couldn’t bind both verified pages to the comparison. No comparison was made.');
  const key=(s:string)=>s.normalize('NFKC').toLowerCase();
  const other=new Set(secondResult.headings.map(key)),active=new Set(firstResult.headings.map(key));
  const line=(label:string,headings:string[])=>label+': '+(headings.length?headings.join(' · '):'None in the checked headings');
  for(const receipt of [first,second]){
   const row=outcomes.find(entry=>entry.id===receipt.producer)!;
   row.status='verified';row.checks=2;row.evidence={kind:'read',revision:receipt.revision,attempt:2,observationId:receipt.observationId};
  }
  outcomes[2].status='verified';outcomes[2].checks=1;
  outcomes[2].evidence={kind:'read',revision:1,attempt:1,observationId:crypto.randomUUID()};
  return {message:[line('Shared headings',firstResult.headings.filter(text=>other.has(key(text)))),
   line('Only '+leftLabel,firstResult.headings.filter(text=>!other.has(key(text)))),
   line('Only '+rightLabel,secondResult.headings.filter(text=>!active.has(key(text)))),
   'Compared up to eight rendered headings per page. No tab was switched.'].join('\n'),outcome:outcomeReport(outcomes)};
 }catch{
  signal.throwIfAborted();
  return stopped('A tab closed, changed, or lost website access. No comparison was made.');
 }
}
