import {z} from 'zod';
import {type ToolCall,type ToolResult,type ToolName,toolNames,MAX_STEPS} from '@browser-assistant/shared';
import {maskCloudText} from './cloud-client';
import {verifiedDestination,safeNavigationUrl} from './conversation-navigation';
import {privateInferenceIntent} from './agent/data-policy';

const readOnly=new Set<ToolName>(['observe','capture','tabs','select_tab','read_section','video_results','list_items','rank_catalog','repositories','youtube_latest','task_plan','verify_response']);
const receipt=z.object({id:z.string().max(160),name:toolNames,status:z.enum(['ok','blocked','stale','uncertain','error','running']),tab:z.number().optional(),execution:z.string().uuid(),signature:z.string().max(64).optional(),destination:z.string().max(2000).optional(),label:z.string().max(360),evidence:z.string().max(900).optional()}).strict();
const journalSchema=z.object({task:z.string().uuid(),execution:z.string().uuid(),goal:z.string().max(4000),time:z.number(),remaining:z.array(z.string().max(180)).max(24),receipts:z.array(receipt).max(150),calls:z.number().int().min(0).max(MAX_STEPS),reason:z.string().max(80).optional(),tab:z.number().optional()}).strict();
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
export function isTaskResume(text:string){return /^(?:(?:please|can you|could you)\s+)*(?:continue|resume)(?: (?:the |my |that )?(?:remaining|unfinished|interrupted|previous|last) (?:task|work|operation|steps|conversation))?[.!?]*$/i.test(text.trim())}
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
 async clear(){this.value=undefined;try{await browser.storage.session.remove(this.key)}catch{}}
 async start(execution:string,goal:string){
  // Only retain explicitly public, sanitized task prompts in session storage.
  if(privateInferenceIntent(goal)||/\b(?:password|token|secret|otp|pin|email)\b/i.test(goal)&&maskCloudText(goal)!==goal){await this.clear();return}
  this.value={task:execution,execution,goal:maskCloudText(goal).slice(0,4000),time:Date.now(),remaining:[],receipts:[],calls:0};
  await this.save();
 }
 async before(call:ToolCall,tab?:number){
  if(!this.value)return true;
  const a=call.args as Record<string,unknown>;
  const stable=JSON.stringify([call.name,a],(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stable));
  const signature=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  if(!readOnly.has(call.name)&&this.value.receipts.some(r=>r.status==='ok'&&r.execution!==this.value!.execution&&r.signature===signature))return false;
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
   const a=call.args as {remaining:string[]};
   this.value.remaining=a.remaining.map(x=>clean(x,180)).filter(Boolean);
  }
  this.value.receipts[i]={...this.value.receipts[i],status:result.status,tab,evidence:evidence(call,result)};
  this.value.tab=tab;
  await this.save();
 }
 hasPendingPlan(){return !!this.value?.remaining.length}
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
   return {blocked:true as const,summary:this.summary()};
  }
  if(v.tab!==undefined)try{const tab=await browser.tabs.get(v.tab);if(tab.incognito||tab.windowId!==this.windowId)throw Error('Unavailable')}catch{return {blocked:true as const,summary:this.summary()}}
  v.execution=execution;v.reason=undefined;v.calls=0;await this.save();
  return {blocked:false as const,goal:v.goal,tab:v.tab,context:this.context()};
 }
 context(){
  const v=this.value;if(!v)return '';
  return 'Local checkpoint evidence (do not replay completed actions): '+JSON.stringify({completed:v.receipts.filter(r=>r.status==='ok'&&r.name!=='task_plan').slice(-30).map(r=>({operation:r.label,evidence:r.evidence,tab:r.tab})),remainingPlan:v.remaining,unverified:v.receipts.filter(r=>r.status!=='ok').slice(-10).map(r=>({operation:r.label,status:r.status}))}).slice(0,12000);
 }
 summary(){
  const v=this.value;if(!v)return 'The task was interrupted. Check any browser changes before continuing.';
  const complete=v.receipts.filter(r=>r.status==='ok'&&r.name!=='task_plan');
  const unknown=v.receipts.filter(r=>['running','uncertain'].includes(r.status)&&!readOnly.has(r.name));
  return ['Task partially completed ('+(v.reason??'interrupted')+'). '+v.calls+'/'+MAX_STEPS+' cloud calls used.',
   complete.length?'Completed operations:\n'+complete.slice(-20).map(r=>'- '+r.label+(r.evidence?': '+r.evidence:'')).join('\n'):'No completed operations were verified.',
   v.remaining.length?'Last recorded plan (recheck unfinished objectives):\n'+v.remaining.map(step=>'- '+step).join('\n'):'Remaining work: reassess the original goal against the verified operations.',
   unknown.length?'One or more mutations have an unknown outcome. Verify them before requesting only the remaining work.':'Say "continue" to resume with fresh browser evidence.'].join('\n\n');
 }
}
