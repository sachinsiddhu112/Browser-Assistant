import {HttpException} from '@nestjs/common';
import {agentKinds,agentPurposes,agentPrompt,agentDecisionSchema,legacyAgentPrompt,legacyAgentDecisionSchema,boundedString,objectRecord,parseAgentDecision} from './agent-contract.generated';

type AgentInput={mode:'agent-preview'|'agent';draftPending?:boolean;siteResolution?:1;goal:string;observation:{id:string;canSend?:boolean;items?:unknown[];resolvedItem?:string;elements:{id:string;kind:string;purpose?:string|null}[]};candidates:{id:string}[];history:{kind:string;status:string}[]};
const keys=(x:unknown,allowed:string[]):x is Record<string,unknown>=>objectRecord(x)&&Object.keys(x).length===allowed.length&&allowed.every(k=>Object.hasOwn(x,k));
const id=(v:unknown,re:RegExp)=>typeof v==='string'&&re.test(v);
const oneOf=(v:unknown,allowed:string[])=>typeof v==='string'&&allowed.includes(v);
export function parseAgentPreview(body:unknown):AgentInput{
 const unified=objectRecord(body)&&body.mode==='agent';
 if(!keys(body,unified?['mode','goal','observation','candidates','history','draftPending',...(objectRecord(body)&&Object.hasOwn(body,'siteResolution')?['siteResolution']:[])]:['mode','goal','observation','candidates','history'])||
   !(body.mode==='agent'||body.mode==='agent-preview')||!boundedString(body.goal,1000)||unified&&typeof body.draftPending!=='boolean'||Object.hasOwn(body,'siteResolution')&&body.siteResolution!==1||
   !keys(body.observation,unified&&objectRecord(body.observation)?
    ['id','elements','canSend',...(Object.hasOwn(body.observation,'items')?['items']:[]),...(Object.hasOwn(body.observation,'resolvedItem')?['resolvedItem']:[])]:['id','elements'])||!id(body.observation.id,/^[a-f0-9-]{36}$/i)||
   unified&&typeof body.observation.canSend!=='boolean'||
   !Array.isArray(body.observation.elements)||body.observation.elements.length>32||
   !body.observation.elements.every(e=>keys(e,unified?['id','kind','purpose']:['id','kind'])&&id(e.id,/^e[1-9]\d?$/)&&
     oneOf(e.kind,[...agentKinds])&&(!unified||e.purpose===null||oneOf(e.purpose,[...agentPurposes])))||
   unified&&Object.hasOwn(body.observation,'items')&&(!Array.isArray(body.observation.items)||body.observation.items.length>24||
    !body.observation.items.every(entry=>keys(entry,['id','kind','position','groupId','collection'])&&id(entry.id,/^e[1-9]\d?$/)&&
     oneOf(entry.kind,['link','card','search_result','video'])&&oneOf(entry.collection,['content','navigation'])&&id(entry.groupId,/^g[1-9]\d?$/)&&
     typeof entry.position==='number'&&Number.isInteger(entry.position)&&entry.position>=1&&entry.position<=32))||
   unified&&Object.hasOwn(body.observation,'resolvedItem')&&(!id(body.observation.resolvedItem,/^e[1-9]\d?$/)||!Array.isArray(body.observation.items)||
    !body.observation.items.some(entry=>objectRecord(entry)&&entry.id===(body.observation as Record<string,unknown>).resolvedItem))||
   !Array.isArray(body.candidates)||body.candidates.length>16||!body.candidates.every(c=>keys(c,['id'])&&id(c.id,/^site-[1-9]\d?$/))||
   !Array.isArray(body.history)||body.history.length>6||
   !body.history.every(h=>keys(h,['kind','status'])&&oneOf(h.kind,['resolve',...(body.siteResolution===1?['resolve_site']:[]),'navigate','draft','expand','open_link','scroll','plan','send_prompt','select_option','search','youtube_search','resolve_item','play_media','tab','wait'])&&oneOf(h.status,['verified','stale'])))
  throw new HttpException('Invalid agent preview request',400);
 return body as AgentInput;
}
const cloudSafeguard=' Cloud context has structural control types and locally classified purposes only, no page text, labels, titles, options, draft body or URLs. Never guess between multiple controls; ask for a local review or report that the task is unsupported. Do not fabricate page answers.';
export const previewPrompt=(dynamic:boolean)=> (dynamic?agentPrompt:legacyAgentPrompt)+cloudSafeguard;
export const previewFormat=(dynamic:boolean)=>({type:'json_schema',name:'agent_preview_decision',strict:true,schema:dynamic?agentDecisionSchema:legacyAgentDecisionSchema});
export function parsePreviewDecision(value:unknown,dynamic=false){
 const decision=parseAgentDecision(value);
 if(dynamic&&decision.kind==='resolve'||!dynamic&&decision.kind==='resolve_site')throw new Error('Unsupported destination contract');
 if(decision.kind==='mail_preview'||decision.kind==='mail_find'||decision.kind==='mail_next'||decision.kind==='application_lookup')throw new Error('Private tools require on-device inference');
 return decision;
}
