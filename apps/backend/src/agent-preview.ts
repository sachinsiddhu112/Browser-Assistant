import {HttpException} from '@nestjs/common';
import {agentKinds,agentPurposes,agentPrompt,agentDecisionSchema,boundedString,objectRecord,parseAgentDecision} from './agent-contract.generated';

type AgentInput={mode:'agent-preview'|'agent';draftPending?:boolean;goal:string;observation:{id:string;canSend?:boolean;elements:{id:string;kind:string;purpose?:string|null}[]};candidates:{id:string}[];history:{kind:string;status:string}[]};
const keys=(x:unknown,allowed:string[]):x is Record<string,unknown>=>objectRecord(x)&&Object.keys(x).length===allowed.length&&allowed.every(k=>Object.hasOwn(x,k));
const id=(v:unknown,re:RegExp)=>typeof v==='string'&&re.test(v);
const oneOf=(v:unknown,allowed:string[])=>typeof v==='string'&&allowed.includes(v);
export function parseAgentPreview(body:unknown):AgentInput{
 const unified=objectRecord(body)&&body.mode==='agent';
 if(!keys(body,unified?['mode','goal','observation','candidates','history','draftPending']:['mode','goal','observation','candidates','history'])||
   !(body.mode==='agent'||body.mode==='agent-preview')||!boundedString(body.goal,1000)||unified&&typeof body.draftPending!=='boolean'||
   !keys(body.observation,unified?['id','elements','canSend']:['id','elements'])||!id(body.observation.id,/^[a-f0-9-]{36}$/i)||
   unified&&typeof body.observation.canSend!=='boolean'||
   !Array.isArray(body.observation.elements)||body.observation.elements.length>32||
   !body.observation.elements.every(e=>keys(e,unified?['id','kind','purpose']:['id','kind'])&&id(e.id,/^e[1-9]\d?$/)&&
     oneOf(e.kind,[...agentKinds])&&(!unified||e.purpose===null||oneOf(e.purpose,[...agentPurposes])))||
   !Array.isArray(body.candidates)||body.candidates.length>16||!body.candidates.every(c=>keys(c,['id'])&&id(c.id,/^site-[1-9]\d?$/))||
   !Array.isArray(body.history)||body.history.length>6||
   !body.history.every(h=>keys(h,['kind','status'])&&oneOf(h.kind,['resolve','navigate','draft','expand','open_link','scroll','plan','send_prompt','select_option','search','tab','wait'])&&oneOf(h.status,['verified','stale'])))
  throw new HttpException('Invalid agent preview request',400);
 return body as AgentInput;
}
export const previewPrompt=agentPrompt+' Cloud context has structural control types and locally classified purposes only, no page text, labels, titles, options, draft body or URLs. Never guess between multiple controls; ask for a local review or report that the task is unsupported. Do not fabricate page answers.';
export const previewFormat={type:'json_schema',name:'agent_preview_decision',strict:true,schema:agentDecisionSchema};
export function parsePreviewDecision(value:unknown){
 const decision=parseAgentDecision(value);
 if(decision.kind==='mail_preview'||decision.kind==='mail_find'||decision.kind==='mail_next'||decision.kind==='application_lookup')throw new Error('Private tools require on-device inference');
 return decision;
}
