import {z} from 'zod';
import {type ToolCall,type ToolResult,type ToolName,toolNames,MAX_STEPS} from '@browser-assistant/shared';
import {maskCloudText} from './cloud-client';
import {verifiedDestination,safeNavigationUrl} from './conversation-navigation';

const readOnly=new Set<ToolName>(['observe','capture','tabs','select_tab','read_section','read_page','inspect_links','video_results','list_items','rank_catalog','repositories','youtube_latest','task_plan','task_progress','verify_response']);
const receipt=z.object({id:z.string().max(160),name:toolNames,status:z.enum(['ok','blocked','stale','uncertain','error','running']),tab:z.number().optional(),execution:z.string().uuid(),signature:z.string().max(64).optional(),destination:z.string().max(2000).optional(),label:z.string().max(360),evidence:z.string().max(12000).optional(),proof:z.string().max(400).optional(),effect:z.enum(['routine','reviewed']).optional(),placement:z.enum(['background','new','current']).optional()}).strict();
const journalSchema=z.object({task:z.string().uuid(),execution:z.string().uuid(),goal:z.string().max(4000),time:z.number(),remaining:z.array(z.string().max(180)).max(24),planned:z.boolean().optional(),results:z.array(z.object({objective:z.string().max(180),result:z.string().max(1500),status:z.enum(['completed','blocked'])})).max(24).optional(),receipts:z.array(receipt).max(150),calls:z.number().int().min(0).max(MAX_STEPS),reason:z.string().max(80).optional(),tab:z.number().optional()}).strict();
type Journal=z.infer<typeof journalSchema>;
const clean=(value:string,limit:number)=>maskCloudText(value).replace(/\s+/g,' ').trim().slice(0,limit);
const label=(call:ToolCall)=>{
 const a=call.args as Record<string,unknown>;
 if(call.name==='navigate')return 'Navigate to '+safeUrl(a.url);
 if(call.name==='search')return 'Search '+clean(String(a.provider),20)+' for '+clean(String(a.query),180);
 if(call.name==='media')return 'Media: '+clean(String(a.operation),20);
 if(call.name==='open_item')return 'Open observed result '+clean(String(a.position),12);
 if(call.name==='youtube_latest')return 'Find latest upload from '+clean(String(a.channel),120);
 if(call.name==='tab_action')return 'Tab: '+clean(String(a.operation),30);
 return call.name.replace(/_/g,' ');
};
function safeUrl(value:unknown){
 try{const u=new URL(String(value));return u.protocol==='https:'?u.origin+u.pathname.slice(0,140):'website'}catch{return 'website'}
}
function evidence(call:ToolCall,result:ToolResult){
 const text=result.observation.text;
 // Keep verified, small structured public result metadata, not page bodies,
 // screenshots, private text, arbitrary tool arguments, or raw model output.
 if(result.observation.private)return undefined;
 if((call.name==='read_page'||call.name==='inspect_links')&&result.status==='ok'){try{const data=JSON.parse(text);const pages=Array.isArray(data.pages)?data.pages:[data];return JSON.stringify(pages.map((p:any)=>({url:safeUrl(p.url),status:p.status??'ok',title:clean(String(p.title??''),150),text:clean(String(p.text??''),Math.floor(10000/pages.length)),reason:clean(String(p.reason??''),150)}))).slice(0,12000)}catch{}}
 if(call.name==='read_section'&&result.status==='ok')return 'Requested section text verified: '+clean(result.observation.text,600);
 if(['video_results','list_items','youtube_latest','repositories','rank_catalog'].includes(call.name)){
  try{
   const v=JSON.parse(text),items=Array.isArray(v)?v:v.items;
   if(Array.isArray(items))return items.slice(0,5).map((i:any)=>clean(String(i.title??i.name??'')+(i.channelName?' — '+i.channelName:''),150)).filter(Boolean).join('; ').slice(0,900);
  }catch{}
 }
 if(call.name==='media'||call.name==='tab_action'||call.name==='navigate'||call.name==='search'||call.name==='open_item'||call.name==='click'||call.name==='next_catalog_page'||call.name==='return_to_previous'){
  const prefix=text.split(/\n|\{/)[0];
  return clean(prefix,360);
 }
 return undefined;
}
function receiptProves(step:string,r:z.infer<typeof receipt>){
 if(r.status!=='ok')return false;
 const s=step.toLowerCase(),proof=(r.label+' '+(r.evidence??'')+' '+(r.proof??'')).toLowerCase();
 const navigation=['navigate','search','open_item','click'].includes(r.name)&&/destination (?:loaded|committed|verified)|link destination verified/i.test(r.evidence??'');
 if(/\b(?:play|playback)\b/.test(s))return r.name==='media'&&/playback progress verified/i.test(proof);
 if(/\b(?:pause|stop playback)\b/.test(s))return r.name==='media'&&/pause verified/i.test(proof);
 if(/\b(?:new|background|another|blank)\b.*\btab\b/.test(s)&&! /\bsearch\b/.test(s)){
  if(!r.placement||r.placement==='current'||/\bbackground\b/.test(s)&&r.placement!=='background')return false;
  if(!navigation&&r.name!=='tab_action')return false;
  // An unnamed new tab objective is satisfied by tab creation alone.
  const named=s.replace(/\b(?:open|create|a|an|the|new|another|blank|background|browser|tab|in|to)\b/g,'').trim();
  return !named||named.split(/\W+/).filter(Boolean).every(w=>proof.includes(w));
 }
 if(/\bsearch\b/.test(s))return r.name==='search'&&navigation&&s.replace(/\b(?:search|for|on|in|the|a|new|background|tab|using)\b/g,'').split(/\W+/).filter(Boolean).every(w=>proof.includes(w));
 if(/\b(?:read|list|report|summari[sz]e|tell|compare|identify|find)\b/.test(s))return false; // content answers need a final synthesis, not merely navigation
 if(/\b(?:open|go|navigate|visit|select)\b/.test(s)&&navigation){
  if(/\blatest\b/.test(s))return r.name==='open_item'&&/latest verified/i.test(proof);
  const terms=s.replace(/\b(?:open|go|navigate|visit|select|the|a|an|to|official|page|website|link|result|section)\b/g,'').split(/\W+/).filter(Boolean);
  return terms.length>0&&terms.every(w=>proof.includes(w));
 }
 return false;
}
function verifiedProof(call:ToolCall,result:ToolResult){
 if(result.status!=='ok')return undefined;
 const text=result.observation.text;
 const start=text.indexOf('{');
 if(start>=0)try{const observed=JSON.parse(text.slice(start));if(typeof observed.url==='string'&&typeof observed.title==='string')return (safeUrl(observed.url)+' '+clean(observed.title,200)).slice(0,400)}catch{}
 if(call.name==='navigate')return safeUrl((call.args as {url:string}).url);
 return undefined;
}
export function isTaskResume(text:string){return /^(?:(?:please|can you|could you|yes|okay|ok)[, ]+)*(?:continue|resume)(?: (?:the |my |that )?(?:remaining|unfinished|interrupted|previous|last) (?:task|work|operation|steps|conversation))?[.!?]*$/i.test(text.trim())||/^(?:(?:yes|okay|ok)[, ]+)?(?:please|keep going|(?:check|do|finish|give me|complete|show me) (?:the )?(?:remaining|rest|other)(?: .{0,100})?)[.!?]*$/i.test(text.trim())}
export class ConversationTask{
 private value:Journal|undefined;
 private key:string;
 constructor(private readonly windowId:number){this.key='assistant.conversation.task.v1.'+windowId}
 async load(){
  try{const result=journalSchema.safeParse((await browser.storage.session.get(this.key))[this.key]);if(result.success&&Date.now()-result.data.time<30*60_000)this.value=result.data}catch{}
  return this.value;
 }
 private async save(){
  if(!this.value)return;
  this.value.time=Date.now();
  try{await browser.storage.session.set({[this.key]:journalSchema.parse(this.value)})}catch{/* In-memory state still works; storage loss is never permission to replay. */}
 }
 async lastTab(){const v=this.value??await this.load();return v?.tab}
 async clear(){this.value=undefined;try{await browser.storage.session.remove(this.key)}catch{}}
 async start(execution:string,goal:string){
  // Retain sanitized task goal and bounded receipts in session storage; never images.
  if(/\b(?:password|token|secret|otp|pin|email)\b/i.test(goal)&&maskCloudText(goal)!==goal){await this.clear();return}
  this.value={task:execution,execution,goal:maskCloudText(goal).slice(0,4000),time:Date.now(),remaining:[],receipts:[],calls:0};
  await this.save();
 }
 async before(call:ToolCall,tab?:number){
  if(!this.value)return true;
  const a=call.args as Record<string,unknown>;
  const stable=JSON.stringify([call.name,a],(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stable));
  const signature=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  if(!readOnly.has(call.name)&&this.value.receipts.some(r=>r.status==='ok'&&r.execution!==this.value!.execution&&r.signature===signature&&(r.tab===tab||a.newTab===true||a.placement&&a.placement!=='current'))&&(!['navigate','search','open_item','return_to_previous','scroll'].includes(call.name)||(a.newTab===true||a.placement&&a.placement!=='current')))return false;
  const destination=call.name==='navigate'&&typeof a.url==='string'&&safeNavigationUrl(a.url)&&!new URL(a.url).search&&!new URL(a.url).hash?a.url:undefined;
  this.value.receipts.push({id:call.id,name:call.name,status:'running',tab,execution:this.value.execution,signature,destination,label:label(call)});
  this.value.receipts=this.value.receipts.slice(-150);
  await this.save();return true;
 }
 async after(call:ToolCall,result:ToolResult,tab?:number){
  if(!this.value)return;
  let i=this.value.receipts.length-1;while(i>=0&&(this.value.receipts[i].id!==call.id||this.value.receipts[i].status!=='running'))i--;
  if(i===-1)return;
  if(result.reconciled){const prior=this.value.receipts.find(r=>r.id===result.reconciled&&r.status==='uncertain');if(prior){prior.status='ok';prior.evidence='Destination independently verified after dispatch.'}}
  if(call.name==='task_plan'&&result.status==='ok'){
   const a=call.args as {remaining?:string[];objectives?:{id:string;label:string}[]};
   const labels=a.remaining??a.objectives?.map(o=>o.label)??[];
   if(labels.length)this.value.planned=true;
   // Preserve unverified objectives even if the model prematurely erases its plan.
   const next=labels.map(x=>clean(x,180)).filter(x=>!!x&&!this.value!.results?.some(r=>r.objective===x&&r.status==='completed'));
   this.value.remaining=next.length?[...new Set([...this.value.remaining,...next])].slice(0,24):this.value.remaining.filter(step=>!this.value!.receipts.some(r=>receiptProves(step,r)));

  }
  if(call.name==='task_progress'&&result.status==='ok'){
   const a=call.args as {objective:string;evidence:string[];result:string;status:'completed'|'blocked'};
   const known=this.value.receipts.filter(r=>a.evidence.includes(r.id)&&r.execution===this.value!.execution&&!['task_plan','task_progress'].includes(r.name));
   if(known.length===a.evidence.length&&known.every(r=>r.status==='ok'||a.status==='blocked')){
    this.value.results=[...(this.value.results??[]).filter(r=>r.objective!==a.objective),{objective:clean(a.objective,180),result:clean(a.result,1500),status:a.status}].slice(-24);
    if(a.status==='completed')this.value.remaining=this.value.remaining.filter(step=>step!==a.objective);
   }
  }
  const before=this.value.receipts[i];
  let placement:'background'|'new'|'current'|undefined;
  if(tab!==undefined&&tab!==before.tab&&['navigate','search','open_item','tab_action'].includes(call.name)){
   try{const actual=await browser.tabs.get(tab);placement=actual.active===false?'background':actual.active===true?'new':undefined}catch{}
  }
  this.value.receipts[i]={...before,status:result.status,tab,...(result.effect?{effect:result.effect}:{}),evidence:evidence(call,result),proof:verifiedProof(call,result),placement};
  this.value.remaining=this.value.remaining.filter(step=>!this.value!.receipts.some(r=>receiptProves(step,r)));

  this.value.tab=tab;
  await this.save();
 }
 hasPendingPlan(finalResponse=false){
  const v=this.value;if(!v)return false;
  if(!finalResponse)return !!v.remaining.length;
  return v.remaining.some(step=>{
   if(!/\b(?:read|list|report|summari[sz]e|tell|compare|identify|find)\b/i.test(step))return true;
   return !v.receipts.some(r=>r.status==='ok'&&['read_section','list_items','video_results','youtube_latest','repositories','rank_catalog'].includes(r.name)&&!!r.evidence);
  });
 }
 verifiedCompletion(){
  const v=this.value;if(!v||v.receipts.some(r=>!readOnly.has(r.name)&&['running','uncertain'].includes(r.status)))return undefined;
  const receipts=v.receipts.filter(r=>r.status==='ok'&&!readOnly.has(r.name));
  if(!receipts.length)return undefined;
  const simple=/^(?:(?:okay|ok|yes|now|please)\s+)*(?:open|visit|go to|navigate to)\s+/i.test(v.goal)&&!/\b(?:and|then|search|read|tell|list|play|find|summari[sz]e|compare|check)\b/i.test(v.goal);
  if(!((v.planned&&v.remaining.length===0)||(simple&&!v.remaining.length&&receipts.some(r=>['navigate','click','open_item'].includes(r.name)&&/destination (?:loaded|committed|verified)/i.test(r.evidence??'')))))return undefined;
  return 'Done — verified browser operations:\n'+receipts.map(r=>'- '+r.label+(r.proof?' — '+r.proof:r.evidence?': '+r.evidence:'')).join('\n');
 }
 async interrupted(reason:string,calls:number){
  if(!this.value)return;
  this.value.reason=reason;this.value.calls=Math.min(MAX_STEPS,Math.max(0,calls));await this.save();
 }
 async resume(execution:string){
  const v=this.value??await this.load();
  if(!v?.reason)return;
  // Unknown dispatched mutations must be reconciled by the user/verified
  // observation, never replayed or silently authorized on restart.
  for(const r of v.receipts.filter(r=>!readOnly.has(r.name)&&['running','uncertain'].includes(r.status))){
   // A dispatched navigation with a known tab and intended destination can
   // be reconciled by read-only tab state. Never guess the ID of a new tab.
   if(r.status==='uncertain'&&r.destination&&r.tab!==undefined){
    try{const tab=await browser.tabs.get(r.tab);
     if(tab.windowId===this.windowId&&!tab.incognito&&!tab.pendingUrl&&tab.url&&await verifiedDestination(r.destination,tab.url)){r.status='ok';r.evidence='Destination reconciled from current tab.';continue}
    }catch{}
   }
   if(r.effect==='routine'||['navigate','search','open_item','scroll','return_to_previous','tab_action'].includes(r.name))continue;
   return {blocked:true as const,summary:this.summary()};
  }
  if(v.tab!==undefined)try{const tab=await browser.tabs.get(v.tab);if(tab.incognito||tab.windowId!==this.windowId)throw Error('Unavailable')}catch{return {blocked:true as const,summary:this.summary()}}
  v.execution=execution;v.reason=undefined;v.calls=0;await this.save();
  return {blocked:false as const,goal:v.goal,tab:v.tab,context:this.context()};
 }
 interruptedContext(){return this.value?.reason?this.context():undefined}
 context(){
  const v=this.value;if(!v)return '';
  return 'Local checkpoint evidence (do not replay completed actions): '+JSON.stringify({previousGoal:v.goal,completed:v.receipts.filter(r=>r.status==='ok'&&r.name!=='task_plan').slice(-30).map(r=>({operation:r.label,evidence:r.evidence,tab:r.tab})),remainingPlan:v.remaining,verifiedResults:v.results??[],unverified:v.receipts.filter(r=>r.status!=='ok').slice(-10).map(r=>({operation:r.label,status:r.status}))}).slice(0,30000);
 }
 summary(){
  const v=this.value;if(!v)return 'The task was interrupted. Check any browser changes before continuing.';
  const complete=v.receipts.filter(r=>r.status==='ok'&&r.name!=='task_plan');
  const unknown=v.receipts.filter(r=>['running','uncertain'].includes(r.status)&&!readOnly.has(r.name));
  return ['Task partially completed ('+(v.reason==='GLOBAL_LIMIT_REACHED'?'shared daily LLM-call limit reached':v.reason==='DAILY_QUOTA_EXHAUSTED'?'account daily task limit reached':v.reason??'interrupted')+'). '+v.calls+'/'+MAX_STEPS+' cloud calls used.',
   v.results?.length?'Collected results:\n'+v.results.map(o=>'- '+o.objective+': '+o.result).join('\n'):'',
   complete.length?'Completed operations:\n'+complete.slice(-20).map(r=>'- '+r.label+(r.evidence?': '+r.evidence:'')).join('\n'):'No completed operations were verified.',
   v.remaining.length?'Last recorded plan (recheck unfinished objectives):\n'+v.remaining.map(step=>'- '+step).join('\n'):'Remaining work: reassess the original goal against the verified operations.',
   unknown.length?'One or more mutations have an unknown outcome. Verify them before requesting only the remaining work.':(['GLOBAL_LIMIT_REACHED','DAILY_QUOTA_EXHAUSTED'].includes(v.reason??'')?'The daily cloud allowance is exhausted. Resume after the quota resets.':'Say "continue" to resume with fresh browser evidence.')].filter(Boolean).join('\n\n');
 }
}
