import {conversationTools,type ToolCall,type ToolResult} from './conversation.generated';

type Kind='tab'|'navigation'|'search'|'read'|'media'|'write'|'verify';
type Objective={label:string;kind?:Kind;state:'pending'|'completed'|'blocked';result?:string;evidence?:string[]};
const internal=new Set(['task_plan','task_progress']);
const normalized=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const preview=(call:ToolCall,result:ToolResult)=>{
 const text=result.observation.text;
 // Never include screenshots or the full raw observation in completion receipts.
 if(['read_page','read_section','inspect_links','list_items','video_results','repositories','rank_catalog','youtube_latest'].includes(call.name))return text.slice(0,5500);
 const start=text.indexOf('{');
 if(start>=0)try{const p=JSON.parse(text.slice(start));if(p.url)return (text.slice(0,start).trim()+' '+p.url+' '+(p.title??'')).trim().slice(0,500)}catch{}
 return text.split('\n')[0].slice(0,500);
};
function proves(kind:Kind,call:ToolCall,result:ToolResult){
 if(result.status!=='ok')return false;
 const t=result.observation.text;
 switch(kind){
 case 'tab':return ['tab_action','navigate','search','open_item'].includes(call.name)&&(/Blank tab created/.test(t)||/Destination loaded|destination committed/.test(t)&&!!((call.args as any).newTab||(call.args as any).placement==='background'||(call.args as any).placement==='new'));
 case 'navigation':return ['navigate','open_item','search','click','pointer','return_to_previous'].includes(call.name)&&/destination (?:loaded|committed|verified)|destination independently verified/i.test(t);
 case 'search':return call.name==='search'&&/destination (?:loaded|committed)/i.test(t);
 case 'read':return ['read_page','read_section','list_items','video_results','repositories','rank_catalog','youtube_latest'].includes(call.name)||call.name==='capture'&&!!result.observation.image||call.name==='inspect_links'&&(()=>{try{return JSON.parse(t).pages.every((p:any)=>p.status==='ok')}catch{return false}})();
 case 'verify':return ['observe','read_page','read_section','capture','media','verify_response'].includes(call.name)&&!!t;
 case 'media':return call.name==='media'&&/playback progress verified|pause verified/i.test(t);
 case 'write':return call.name==='verify_response'; // Generic writes require explicit result reconciliation, not dispatch alone.
 }
}
/** One authoritative, stable-ID progress ledger per execution. */
export class TaskOrchestrator {
 private objectives=new Map<string,Objective>();
 private results=new Map<string,{call:ToolCall;result:ToolResult}>();
 private used=new Set<string>();
 private premature=0;
 get planned(){return this.objectives.size>0}
 get pending(){return [...this.objectives.values()].filter(o=>o.state==='pending')}
 get blocked(){return [...this.objectives.values()].filter(o=>o.state==='blocked')}
 record(call:ToolCall,result:ToolResult){
  if(!internal.has(call.name))this.results.set(call.id,{call,result});
  if(call.name==='task_plan'&&result.status==='ok'){
   const plan=conversationTools.task_plan.parse(call.args);
   for(const {id,label,kind} of plan.objectives??(plan.remaining??[]).map(label=>({id:normalized(label),label,kind:undefined}))){
    if(!this.objectives.has(id)&&![...this.objectives.values()].some(o=>normalized(o.label)===normalized(label))&&this.objectives.size<24)this.objectives.set(id,{label,kind,state:'pending'});
   }
  }
  if(result.reconciled){
   const prior=this.results.get(result.reconciled);
   if(prior)this.record(prior.call,{...result,id:prior.call.id,reconciled:undefined});
  }
  for(const id of call.objectiveIds??[]){
   const o=this.objectives.get(id);
   if(o?.kind&&o.state==='pending'&&proves(o.kind,call,result)){
    o.state='completed';o.evidence=[call.id];o.result=preview(call,result);this.premature=0;
   }
  }
 }
 private find(key:string){return this.objectives.get(key)??[...this.objectives.values()].find(o=>normalized(o.label)===normalized(key))}
 validate(call:ToolCall):string|undefined{
  if(call.name!=='task_progress')return;
  const a=conversationTools.task_progress.parse(call.args),objective=this.find(a.objective);
  if(!objective)return 'Use an existing objective ID or label from task_plan.';
  if(objective.state==='completed')return; // idempotent
  const evidence=a.evidence.map(id=>this.results.get(id));
  if(evidence.some(r=>!r))return 'Evidence must refer to browser results from this execution, not guessed or plan IDs.';
  if(a.status==='completed'){
   if(evidence.some(r=>r!.result.status!=='ok'))return 'Completed objectives require successful evidence.';
   if(!a.evidence.some(id=>!this.used.has(id)))return 'A different objective requires fresh evidence, not reuse of the same receipts.';
  }else if(!evidence.some(r=>['blocked','error','uncertain'].includes(r!.result.status)))return 'Blocked objectives require an actual obstacle; continue the task if possible.';
 }
 complete(call:ToolCall){
  if(call.name!=='task_progress')return;
  const a=conversationTools.task_progress.parse(call.args),objective=this.find(a.objective);
  if(!objective||objective.state==='completed'||this.validate(call))return;
  objective.state=a.status;objective.result=a.result;objective.evidence=a.evidence;
  for(const id of a.evidence)this.used.add(id);
  this.premature=0;
 }
 continuation(){
  if(!this.pending.length)return;
  if(++this.premature>1)return;
  return 'Reconcile only genuinely unfinished objectives. IDs and labels: '+JSON.stringify([...this.objectives].filter(([,o])=>o.state==='pending').map(([id,o])=>({id,label:o.label,kind:o.kind})))+'. Use existing tool receipts if already verified, otherwise continue using browser tools. Do not duplicate objectives.';
 }
 state(){return [...this.objectives].map(([id,o])=>({id,label:o.label,state:o.state}))}
 summary(){
  const done=[...this.objectives.values()].filter(o=>o.state==='completed');
  const observed=[...this.results.values()].filter(({call,result})=>result.status==='ok'&&!['observe','capture','tabs','select_tab','scroll'].includes(call.name)).slice(-18);
  if(!this.planned&&!observed.length)return undefined;
  return [done.length?'Verified results:\n'+done.map(o=>'- '+o.label+': '+o.result).join('\n').slice(0,6000):'',
   observed.length?'Successful browser operations and collected evidence:\n'+observed.map(({call,result})=>'- '+call.name+': '+preview(call,result)).join('\n').slice(0,11000):'',
   this.blocked.length?'Blocked objectives:\n'+this.blocked.map(o=>'- '+o.label+': '+o.result).join('\n'):'',
   this.pending.length?'Remaining objectives:\n'+this.pending.map(o=>'- '+o.label).join('\n'):''].filter(Boolean).join('\n\n').slice(0,20000);
 }
}
