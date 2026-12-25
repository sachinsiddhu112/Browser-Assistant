import {conversationTools,type ToolCall,type ToolResult} from './conversation.generated';

type Objective={label:string;state:'pending'|'completed'|'blocked';result?:string;evidence?:string[]};
const internal=new Set(['task_plan','task_progress']);
/** Explicit per-objective evidence ledger, never treats a final model message
 * as proof of pending work. Lives only for the current turn. */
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
   for(const label of plan.remaining)if(!this.objectives.has(label)&&this.objectives.size<24)this.objectives.set(label,{label,state:'pending'});
  }
 }
 validate(call:ToolCall):string|undefined{
  if(call.name!=='task_progress')return;
  const a=conversationTools.task_progress.parse(call.args),objective=this.objectives.get(a.objective);
  if(!objective||objective.state!=='pending')return 'Use an exact pending objective label from task_plan.';
  const evidence=a.evidence.map(id=>this.results.get(id));
  if(evidence.some(r=>!r))return 'Evidence must refer to browser results from this execution, not guessed or plan IDs.';
  if(a.status==='completed'){
   if(evidence.some(r=>r!.result.status!=='ok'))return 'Completed objectives require successful evidence.';
   if(!a.evidence.some(id=>!this.used.has(id)))return 'A different objective requires fresh evidence, not reuse of the same receipts.';
  }else if(!evidence.some(r=>r!.result.status==='blocked'||r!.result.status==='error'||r!.result.status==='uncertain'))return 'Blocked objectives require an actual obstacle; continue the task if possible.';
  return;
 }
 complete(call:ToolCall){
  if(call.name!=='task_progress')return;
  const a=conversationTools.task_progress.parse(call.args),objective=this.objectives.get(a.objective);
  if(!objective||this.validate(call))return;
  objective.state=a.status;objective.result=a.result;objective.evidence=a.evidence;
  for(const id of a.evidence)this.used.add(id);
  this.premature=0;
 }
 continuation(){
  if(!this.pending.length)return;
  if(++this.premature>3)return;
  return 'The task is not finished. Pending objectives: '+JSON.stringify(this.pending.map(x=>x.label))+'. Continue executing browser tools now. Use task_progress with fresh verified evidence for every finished objective. Do not ask the user to continue when you can proceed.';
 }
 summary(){
  const done=[...this.objectives.values()].filter(o=>o.state==='completed');
  const blocked=this.blocked;
  if(!this.planned)return undefined;
  return [done.length?'Verified results:\n'+done.map(o=>'- '+o.label+': '+o.result).join('\n'):'No objectives were independently completed.',blocked.length?'Blocked objectives:\n'+blocked.map(o=>'- '+o.label+': '+o.result).join('\n'):'',this.pending.length?'Remaining objectives:\n'+this.pending.map(o=>'- '+o.label).join('\n'):''].filter(Boolean).join('\n\n').slice(0,20000);
 }
}
