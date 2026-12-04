import {readOnlyContinuationObjective} from '../context/read-only-continuation';
import type {NavigationSource} from '../context/navigation-provenance';
import type {BoundObjective} from './objective-authority';

/** Keep the historical reference separate from the ordinary read operands.
 * A query about a topic is never evidence that a different tab was intended. */
const split=/^((?:(?:please|okay|ok)[, ]+)*(?:go back|return|switch back) to (.{1,140}?))(?:,?\s+(?:and(?: then)?|then)\s+|[;,]\s*)(.+)$/i;
export function retainedSourceReadIntent(goal:string){
 const match=split.exec(goal.trim());
 if(!match)return;
 const [,source,target,clause]=match;
 // A mixed instruction or unsupported effect may not become a heading/query suffix.
 if(/[\r\n;]/.test(clause)||/\b(?:and then|then|followed by|afterwards|and (?:open|visit|click|go|switch|scroll|send|submit|post|delete|search|find|locate|type|fill|enter|pay|upload|download|close|mute|unmute|zoom))\b/i.test(clause))return;
 const read=readOnlyContinuationObjective(clause,'list_items')??readOnlyContinuationObjective(clause,'summarize_page')??
  (/^summari[sz]e[.!?]?$/i.test(clause.trim())?{id:'o1',requirement:'summarize_page',source:clause,dependsOn:[],authority:{kind:'summary'}} satisfies BoundObjective:undefined);
 if(!read)return;
 const from=/^(?:the )?(?:(?:earlier|previous|original) )?(?:source (?:page|tab|catalog)|page (?:i|we) came from|(?:search|video) results (?:i|we) came from)$/i.exec(target);
 if(from){
  const scope=/\bvideo results\b/i.test(target)?'video' as const:/\bsearch results\b/i.test(target)?'results' as const:'page' as const;
  // This source is resolved only from the verified navigation that opened
  // the exact current document, not unrelated chat turns or Chrome Back.
  return {kind:'provenance' as const,source,read,scope};
 }
 if(!/\b(?:page|website|site|tab)\b/i.test(target)||
    /\b(?:not|never|instead|unless|except|open|close|search|send|submit|forward|scroll|download|upload)\b/i.test(target))return;
 return {kind:'historical' as const,source,target,read};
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
 return [
  {id:'o1',requirement:'navigate',dependsOn:[],target:candidate,source:intent.source,authority:{kind:'restore_search'}},
  {...intent.read,id:'o2',dependsOn:['o1'],input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}},
 ];
}
