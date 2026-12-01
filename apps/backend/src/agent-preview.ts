import {HttpException} from '@nestjs/common';
import {agentPrompt,agentDecisionSchema,boundedString,objectRecord,parseAgentDecision} from './agent-contract.generated';

type AgentInput={mode:'agent-preview';goal:string;observation:{id:string;elements:{id:string;kind:string}[]};candidates:{id:string}[];history:{kind:string;status:string}[]};
const keys=(x:unknown,allowed:string[]):x is Record<string,unknown>=>objectRecord(x)&&Object.keys(x).length===allowed.length&&allowed.every(k=>Object.hasOwn(x,k));
const id=(v:unknown,re:RegExp)=>typeof v==='string'&&re.test(v);
const oneOf=(v:unknown,allowed:string[])=>typeof v==='string'&&allowed.includes(v);
export function parseAgentPreview(body:unknown):AgentInput{
 if(!keys(body,['mode','goal','observation','candidates','history'])||body.mode!=='agent-preview'||!boundedString(body.goal,1000)||
   !keys(body.observation,['id','elements'])||!id(body.observation.id,/^[a-f0-9-]{36}$/i)||
   !Array.isArray(body.observation.elements)||body.observation.elements.length>32||
   !body.observation.elements.every(e=>keys(e,['id','kind'])&&id(e.id,/^e[1-9]\d?$/)&&oneOf(e.kind,['editable','link','disclosure']))||
   !Array.isArray(body.candidates)||body.candidates.length>16||!body.candidates.every(c=>keys(c,['id'])&&id(c.id,/^site-[1-9]\d?$/))||
   !Array.isArray(body.history)||body.history.length>6||
   !body.history.every(h=>keys(h,['kind','status'])&&oneOf(h.kind,['resolve','navigate','draft','expand','open_link','scroll','plan'])&&oneOf(h.status,['verified','stale'])))
  throw new HttpException('Invalid agent preview request',400);
 return body as AgentInput;
}
export const previewPrompt=agentPrompt+' Cloud context has structural control types only, no page text, titles or URLs. Never guess between multiple controls; ask for a local review or report that the task is unsupported. Do not fabricate page answers.';
export const previewFormat={type:'json_schema',name:'agent_preview_decision',strict:true,schema:agentDecisionSchema};
export const parsePreviewDecision=parseAgentDecision;
