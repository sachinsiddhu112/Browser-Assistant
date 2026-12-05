import {readOnlyContinuationObjective} from '../context/read-only-continuation';
import type {NavigationSource} from '../context/navigation-provenance';
import {bindObjectiveAuthority,localObjectiveProposal,objectiveInputs,type BoundObjective} from './objective-authority';
import {objectiveClauseMask,type ObjectiveOutputReference} from '@browser-assistant/shared';

/** Keep the historical reference separate from the ordinary read operands.
 * A query about a topic is never evidence that a different tab was intended. */
const split=/^((?:(?:please|okay|ok)[, ]+)*(?:go back|return|switch back) to (.{1,140}?))(?:,?\s+(?:and(?: then)?|then)\s+|[;,]\s*(?:then\s+)?)(.+)$/i;
export function retainedSourceReadIntent(goal:string){
 const match=split.exec(goal.trim());
 if(!match)return;
 const [,source,target,clause]=match;
 const objectives=retainedTail(clause);
 if(!objectives)return;
 const read=objectives[0];
 const from=/^(?:the )?(?:(?:earlier|previous|original) )?(?:source (?:page|tab|catalog)|page (?:i|we) came from|(?:search|video) results (?:i|we) came from)$/i.exec(target);
 if(from){
  const scope=/\bvideo results\b/i.test(target)?'video' as const:/\bsearch results\b/i.test(target)?'results' as const:'page' as const;
  // This source is resolved only from the verified navigation that opened
  // the exact current document, not unrelated chat turns or Chrome Back.
  return {kind:'provenance' as const,source,read,objectives,scope};
 }
 if(!/\b(?:page|website|site|tab)\b/i.test(target)||
    /\b(?:not|never|instead|unless|except|open|close|search|send|submit|forward|scroll|download|upload)\b/i.test(target))return;
 return {kind:'historical' as const,source,target,read,objectives};
}

/** A retained resource is not a general grant. Reuse the canonical binder
 * for independently authored clauses, with a closed set of consumers. */
function retainedTail(clause:string):BoundObjective[]|undefined{
 const suffix=/[;,]\s*(?:then\s+)?(mute|unmute) the original (?:tab|page|documentation tab)[.!?]*$/i.exec(objectiveClauseMask(clause)??'');
 const core=suffix?clause.slice(0,suffix.index):clause;
 const proposal=localObjectiveProposal(core);
 if(proposal){
  const bound=bindObjectiveAuthority(proposal,core,()=>undefined);
  const isRead=(step:BoundObjective)=>step.authority.kind==='summary'||step.authority.kind==='page_discovery'||step.authority.kind==='list';
  if(bound.length!==proposal.length||bound.length>5||!isRead(bound[0])||bound.some((step,index)=>{
   if(isRead(step))return !!step.independentReadAfter;
   const a=step.authority,last=index===bound.length-1;
   if(last&&a.kind==='search'&&a.section)return false;
   if(last&&(a.kind==='item'||a.kind==='named_item')&&objectiveInputs(step).some(ref=>ref.outputKey==='collection'))return false;
   // A separate blank tab is permitted only as an explicit input to the
   // one terminal public search. An unrelated effect never gets a prefix.
   const terminal=bound.at(-1)?.authority;
   return !(a.kind==='tab'&&a.operation==='new'&&terminal?.kind==='search'&&terminal.section?.targetTabProducer===step.id);
  }))return;
  if(suffix){
   const last=bound.at(-1)!;
   if(last.authority.kind!=='search'||!last.authority.section||
      !(last.authority.placement==='new'||last.authority.section.targetTabProducer))return;
   return [...bound,{id:'o'+(bound.length+1),requirement:'tab',dependsOn:[last.id],
    source:clause.slice(suffix.index+1).trim(),
    authority:{kind:'tab',operation:suffix[1].toLowerCase()==='mute'?'mute':'unmute',originalResource:true}}];
  }
  return bound;
 }
 // Avoid interpreting an unsupported compound suffix as a literal topic.
 if(/[\r\n;]/.test(clause)||/\b(?:and then|then|followed by|afterwards|and (?:open|visit|click|go|switch|scroll|send|submit|post|delete|search|find|locate|type|fill|enter|pay|upload|download|close|mute|unmute|zoom))\b/i.test(clause))return;
 const read=readOnlyContinuationObjective(clause,'list_items')??readOnlyContinuationObjective(clause,'summarize_page')??
  (/^summari[sz]e[.!?]?$/i.test(clause.trim())?{id:'o1',requirement:'summarize_page',source:clause,dependsOn:[],authority:{kind:'summary'}} satisfies BoundObjective:undefined);
 return read?[read]:undefined;
}

type Intent=NonNullable<ReturnType<typeof retainedSourceReadIntent>>;
type RetainedSource=Extract<NavigationSource,{engine:'page'}> |
 (Extract<NavigationSource,{engine:'google'|'youtube'}>&{sourceTabId:number;sourceDocumentId:string});

export function eligibleRetainedSource(source:NavigationSource|undefined,scope:Extract<Intent,{kind:'provenance'}>['scope']):source is RetainedSource{
 if(!source||source.engine==='public_catalog'||!source.receipt||
    typeof source.sourceTabId!=='number'||!source.sourceDocumentId||
    source.receipt.operation!=='open_link'||source.receipt.placement!=='new')return false;
 return scope==='page'||(scope==='video'?source.engine==='youtube':source.engine==='google'||source.engine==='youtube');
}

export function retainedSourceReadGraph(intent:Intent,candidate:string):BoundObjective[]{
 const translated=new Map(intent.objectives.map((step,index)=>[step.id,'o'+(index+2)]));
 const id=(key:string)=>translated.get(key)!;
 const ref=(input:ObjectiveOutputReference):ObjectiveOutputReference=>({...input,objectiveId:id(input.objectiveId)});
 const source:ObjectiveOutputReference={type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'};
 return [
  {id:'o1',requirement:'navigate',dependsOn:[],target:candidate,source:intent.source,authority:{kind:'restore_search'}},
  ...intent.objectives.map((step,index):BoundObjective=>{
   const a=step.authority;
   const authority=a.kind==='search'&&a.section?{...a,section:{...a.section,producer:id(a.section.producer),
    ...(a.section.targetTabProducer?{targetTabProducer:id(a.section.targetTabProducer)}:{})}}:a;
   const readsOriginal=!index||a.kind==='tab'&&a.originalResource||a.kind==='summary'||a.kind==='page_discovery'||a.kind==='list'||a.kind==='item'||a.kind==='named_item';
   const input=step.input?ref(step.input):readsOriginal?source:undefined;
   const additionalInputs=(step.additionalInputs??[]).map(ref);
   if(readsOriginal&&input!==source)additionalInputs.push(source);
   return {...step,id:id(step.id),authority,dependsOn:[...new Set([...step.dependsOn.map(id),...(readsOriginal?['o1']:[])])],
    input,...(additionalInputs.length?{additionalInputs}:{})};
  }),
 ];
}
