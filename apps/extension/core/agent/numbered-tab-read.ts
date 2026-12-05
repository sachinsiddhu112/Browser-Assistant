import {readOnlyContinuationObjective} from '../context/read-only-continuation';
import type {BoundObjective} from './objective-authority';

const prefix=/^(?:(?:please|can you|could you)\s+)*(?:switch|go) to tab ([1-9]\d?)(?=\s|[,;.!?]|$)/i;
export function numberedTabReadIntent(goal:string){
 const text=goal.trim(),match=prefix.exec(text);
 if(!match)return;
 const tail=text.slice(match[0].length);
 if(!tail||/^[.!?]$/.test(tail))return; // existing standalone switch handling
 const body=/^(?:\s*(?:[,;]\s*(?:then\s+)?|\s+(?:and\s+then|then|and)\s+))(.+)$/i.exec(tail)?.[1];
 if(!body)return {kind:'unsupported' as const};
 const read=readOnlyContinuationObjective(body,'summarize_page')??readOnlyContinuationObjective(body,'list_items');
 if(!read||/\b(?:and|then)\s+(?:send|submit|click|open|delete|change|type|fill|enter|pay|upload|download|close|switch|mute|unmute|zoom)\b/i.test(body))
  return {kind:'unsupported' as const};
 return {kind:'read' as const,index:Number(match[1])-1,source:match[0],read};
}

/** The activation producer publishes the existing typed PageEvidence receipt.
 * The same ordinary read executor consumes it; no direct action or stale tab
 * handle can be supplied by the planner. */
export function numberedTabReadGraph(intent:Extract<NonNullable<ReturnType<typeof numberedTabReadIntent>>,{kind:'read'}>,target:string):BoundObjective[]{
 return [
  {id:'o1',requirement:'navigate',dependsOn:[],target,source:intent.source,authority:{kind:'activate_numbered_tab',index:intent.index}},
  {...intent.read,id:'o2',dependsOn:['o1'],input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'}},
 ];
}
