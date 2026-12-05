import {RecoveryBudget} from './recovery';
import type {OutcomeCode} from './diagnostics';

export type OutcomeCheck={
 status:'verified'|'failed'|'uncertain'|'review'|'pending'|'cancelled';
 /** UI-only, locally produced description. Never used in reports sent to a model or exported diagnostics. */
 message?:string;
 code?:OutcomeCode;
 /** Only eligible for automatic retries of a read-only verifier, not browser actions. */
 retryable?:boolean;
};
export type PromptResponseCheck=OutcomeCheck&{criteria?:OutcomeCheck};
type CheckStatus=OutcomeCheck['status'];
export type ObjectiveOutcomeStatus=CheckStatus|'running'|'needs_clarification'|'partial'|'blocked'|'invalidated';
export type ObjectiveRequirement='tab_operation_verified'|'mail_application_evidence'|'destination_matches'|'text_matches'|'submission_confirmed'|'response_generation_completed'|'requested_criteria_satisfied'|'result_count_matches'|'item_identity_matches'|'search_results_opened'|'media_playback_confirmed'|'observed_page_summarized'|'repository_comparison_verified';
export type OutcomeEvidence={kind:'action';actionId:number;observationId:string}|{kind:'read';revision:number;attempt:number;observationId?:string};
export type OutcomeDefinition={id:string;label:string;requirement:ObjectiveRequirement;dependsOn:readonly string[];mandatory:boolean;
 action?:{status:'verified'|'blocked'|'uncertain'|'cancelled';evidence?:OutcomeEvidence};
 read?:()=>Promise<OutcomeCheck>;
};
export type ObjectiveOutcome={
 id:string;label:string;requirement:ObjectiveRequirement;dependsOn:readonly string[];mandatory:boolean;
 status:ObjectiveOutcomeStatus;revision:number;checks:number;message?:string;code?:OutcomeCode;evidence?:OutcomeEvidence;
 expectedCount?:number;actualCount?:number;retryEligible?:true;
};
export type TaskOutcomeReport={
 status:'completed'|'partially_completed'|'failed'|'uncertain'|'awaiting_user_review'|'needs_clarification'|'accepted_by_user'|'cancelled';
 verified:number;required:number;objectives:readonly ObjectiveOutcome[];
};
type EvaluationOptions={
 signal:AbortSignal;budget?:RecoveryBudget;maxChecksPerObjective?:number;
 checked?(objective:ObjectiveOutcome,retry:boolean):void;
};
const limit=12;

function ordered(definitions:readonly OutcomeDefinition[]){
 if(definitions.length>limit||new Set(definitions.map(d=>d.id)).size!==definitions.length)
  throw new Error('Invalid outcome graph');
 const work=new Map(definitions.map(d=>[d.id,d]));
 const result:OutcomeDefinition[]=[];
 const visited=new Set<string>();
 while(work.size){
  const ready=[...work.values()].filter(d=>d.dependsOn.every(id=>visited.has(id)));
  if(!ready.length)throw new Error('Invalid outcome dependencies');
  for(const d of ready){
   if(!/^o[1-9][0-9]?$/.test(d.id)||(!!d.action===!!d.read)||new Set(d.dependsOn).size!==d.dependsOn.length)
    throw new Error('Invalid outcome requirement');
   work.delete(d.id);visited.add(d.id);result.push(d);
  }
 }
 return result;
}

function isVerified(row:ObjectiveOutcome){
 if(row.status!=='verified'||!row.evidence||!Number.isSafeInteger(row.revision)||row.revision<1)return false;
 return row.evidence.kind==='action'?
  Number.isSafeInteger(row.evidence.actionId)&&row.evidence.actionId>0&&!!row.evidence.observationId.trim():
  row.evidence.revision===row.revision&&Number.isSafeInteger(row.evidence.attempt)&&row.evidence.attempt>0;
}
export function outcomeReport(objectives:readonly ObjectiveOutcome[],accepted=false):TaskOutcomeReport{
 const byId=new Map(objectives.map(row=>[row.id,row]));
 const unique=byId.size===objectives.length;
 const valid=(row:ObjectiveOutcome,seen=new Set<string>()):boolean=>{
  if(!unique||seen.has(row.id)||!isVerified(row))return false;
  const next=new Set(seen).add(row.id);
  return row.dependsOn.every(id=>{const parent=byId.get(id);return !!parent&&valid(parent,next)});
 };
 const normalized=objectives.map(row=>{
  if(row.status==='verified'){
   if(!isVerified(row))return {...row,status:'uncertain' as const,code:'OUTCOME_UNVERIFIED' as const};
   if(!valid(row))return {...row,status:'invalidated' as const,code:'DEPENDENCY_INVALIDATED' as const};
  }
  return row;
 });
 const required=normalized.filter(row=>row.mandatory),verified=required.filter(isVerified).length;
 const status=accepted&&verified<required.length?'accepted_by_user':verified===required.length?'completed':
  required.some(row=>row.status==='cancelled')?'cancelled':
  required.some(row=>row.status==='uncertain')?'uncertain':
  required.some(row=>row.status==='needs_clarification')?'needs_clarification':
  required.some(row=>row.status==='review')?'awaiting_user_review':verified||required.some(row=>row.status==='partial')?'partially_completed':'failed';
 return {status,verified,required:required.length,objectives:normalized};
}

/** Change only read-derived evidence. Historical action receipts are never erased
 * or replayed, even if a dependent claim must be reconsidered. */
export function invalidateOutcomeEvidence(objectives:readonly ObjectiveOutcome[],ids:readonly string[]){
 const affected=new Set(ids);
 for(let n=0;n<objectives.length;n++)for(const row of objectives)
  if(row.dependsOn.some(id=>affected.has(id)))affected.add(row.id);
 return objectives.map(row=>affected.has(row.id)?
  {...row,status:'invalidated' as const,revision:row.revision+1,checks:0,
   evidence:row.evidence?.kind==='action'?row.evidence:undefined,message:undefined,code:'DEPENDENCY_INVALIDATED' as const}:row);
}

/** Evaluates trusted, read-only checks. No action handlers are accepted here.
 * Verified rows are retained across retries. Only pending or explicitly
 * retryable failures receive bounded automatic reevaluation. */
export async function evaluateOutcomes(definitions:readonly OutcomeDefinition[],options:EvaluationOptions){
 const chain=ordered(definitions),budget=options.budget??new RecoveryBudget();
 const rows=new Map<string,ObjectiveOutcome>();
 function dependenciesVerified(row:ObjectiveOutcome):boolean{
  return row.dependsOn.every(id=>{
   const dependency=rows.get(id);
   return !!dependency&&isVerified(dependency)&&dependenciesVerified(dependency);
  });
 }
 function dependenciesStillChecking(row:ObjectiveOutcome,pending:ReadonlySet<string>):boolean{
  return row.dependsOn.some(id=>pending.has(id)||dependenciesStillChecking(rows.get(id)!,pending));
 }
 let eligible=new Set<string>();
 for(const d of chain){
  const {action,read,...spec}=d;
  const dependenciesMet=spec.dependsOn.every(id=>{
   const row=rows.get(id)!;
   return isVerified(row)&&dependenciesVerified(row);
  });
  const evidence=action?.evidence?.kind==='action'?action.evidence:undefined;
  const status=action?.status==='verified'?(evidence?'verified':'uncertain'):
   action?.status??(!dependenciesMet?'blocked':options.signal.aborted?'cancelled':'pending');
  rows.set(d.id,{...spec,status,revision:1,checks:0,evidence});
  if(read&&(!options.signal.aborted||status==='pending'))eligible.add(d.id);
 }
 while(eligible.size){
  const next=new Set<string>();
  for(const {id,read} of chain){
   if(!read||!eligible.has(id))continue;
   const row=rows.get(id)!;
   if(isVerified(row))continue;
   if(!dependenciesVerified(row)){
    if(options.signal.aborted)rows.set(id,{...row,status:'cancelled'});
    else if(dependenciesStillChecking(row,eligible)||dependenciesStillChecking(row,next))next.add(id);
    else rows.set(id,{...row,status:'blocked'});
    continue;
   }
   if(options.signal.aborted){rows.set(id,{...row,status:'cancelled'});continue}
   let observation:OutcomeCheck;
   try{observation=await read()}
   catch{observation={status:'uncertain'}}
   if(options.signal.aborted){rows.set(id,{...row,status:'cancelled'});continue}
   const checkCount=row.checks+1;
   const retryable=observation.status==='pending'||observation.status==='failed'&&observation.retryable===true;
   const retry=!!(retryable&&checkCount<(options.maxChecksPerObjective??3)&&budget.try({stage:'verification',code:'OBSERVATION_TRANSIENT',sideEffect:'none',retryable:true},'outcome:'+id));
   const status=observation.status==='pending'&&!retry?'uncertain':observation.status;
   const code=observation.code??(status==='uncertain'?'OUTCOME_UNVERIFIED':status==='failed'?'OUTCOME_MISMATCH':
    status==='review'?'USER_REVIEW_REQUIRED':undefined);
   const updated:ObjectiveOutcome={...row,status,code,checks:checkCount,message:observation.message,evidence:observation.status==='verified'?{kind:'read',revision:row.revision,attempt:checkCount}:undefined};
   rows.set(id,updated);options.checked?.(updated,retry);
   if(retry)next.add(id);
  }
  eligible=next;
 }
 // A verified action receipt is historical evidence, not proof that an
 // objective still matches an incomplete or invalidated prerequisite.
 for(const {id} of chain){
  const row=rows.get(id)!;
  if(isVerified(row)&&!dependenciesVerified(row))
   rows.set(id,{...row,status:'invalidated',code:'DEPENDENCY_INVALIDATED'});
 }
 // Preserve the original user-facing order, not internal topological sorting.
 return outcomeReport(definitions.map(d=>rows.get(d.id)!));
}
