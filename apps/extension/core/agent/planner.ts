import {AgentDecisionError,agentActionKinds,bindAgentDecision,objectRecord,parseAgentDecision,parseDynamicAgentDecision,plannerErrorStages,plannerRecoveryCodes,plannerValidationRules,type AgentContext,type PlannerErrorStage,type PlannerValidationRule} from '@browser-assistant/shared';
import {assertOriginAllowed} from '../blocked-origins';
import {maskCloudText} from '../cloud-client';
import {PLANNER_ORIGIN} from '../cloud-config';
import {PlannerFailure,safeCorrelation,type PlannerCode} from './diagnostics';

const failureMessages:Record<PlannerCode,string>={
 INVALID_DECISION:'The cloud planner returned an invalid next action.',
 TRANSIENT_INFERENCE:'The cloud planner is temporarily unavailable.',
 PROVIDER_REFUSAL:'The cloud planner declined this request.',
 PROVIDER_REJECTED:'The cloud provider rejected the planner request.',
 PLANNER_BUSY:'The cloud planner is temporarily busy.',
 PLANNER_RATE_LIMITED:'The cloud planner request limit was reached.',
 PLANNER_UNAVAILABLE:'The cloud planner is unavailable.',
 PLANNER_BAD_REQUEST:'The backend does not support this planner request. Update the backend or use Chrome’s on-device AI.',
 PLANNER_UNAUTHORIZED:'The cloud planner is not authorized for this request.',
};
const retryCodes=new Set<PlannerCode>(['INVALID_DECISION','TRANSIENT_INFERENCE','PLANNER_BUSY']);
export function parsePlannerFailure(status:number,body:unknown){
 const parsed=objectRecord(body)?body:{};
 const code=typeof parsed.code==='string'&&Object.hasOwn(failureMessages,parsed.code)?parsed.code as PlannerCode:
  status===429?'PLANNER_RATE_LIMITED':status===400||status===404?'PLANNER_BAD_REQUEST':
  status===401||status===403?'PLANNER_UNAUTHORIZED':'PLANNER_UNAVAILABLE';
 const safeRetry=(status>=500||status===429&&code==='PLANNER_BUSY')&&parsed.retryable===true&&retryCodes.has(code);
 const stage=plannerErrorStages.find(value=>value===parsed.stage) as PlannerErrorStage|undefined;
 const rule=plannerValidationRules.find(value=>value===parsed.rule) as PlannerValidationRule|undefined;
 const recoveryCode=code==='INVALID_DECISION'?plannerRecoveryCodes.find(value=>value===parsed.recoveryCode):undefined;
 return new PlannerFailure(code,safeRetry,failureMessages[code],safeCorrelation(parsed.correlationId),stage,rule,recoveryCode);
}
export function bindPlannerReply(value:unknown,context:AgentContext){
 // Accept exact legacy replies for older fixtures/clients, but never overwrite
 // an explicitly supplied observation. Runtime rejects stale legacy IDs.
 if(context.taskState&&objectRecord(value)&&objectRecord(value.decision)&&!Object.hasOwn(value.decision,'observation')&&value.decision.kind!=='resolve'){
  const target=bindAgentDecision(parseDynamicAgentDecision(value,{...context.taskState,availableActions:[...agentActionKinds]}),context.observation.id);
  return target;
 }
 return parseAgentDecision(value);
}
export async function decideWithCloud(context:AgentContext,signal:AbortSignal){
 await assertOriginAllowed(PLANNER_ORIGIN);
 signal.throwIfAborted();
 // No DOM text, label, URL, draft, previous chat, or private page data leaves this adapter.
 const payload={mode:'agent',siteResolution:1,diagnostics:1,...(context.taskState?{taskState:{...context.taskState,
   availableActions:context.taskState.availableActions.filter(kind=>kind!=='resolve'),
   completedActions:[...new Set((context.taskState.completedActions??[]).map(kind=>kind==='resolve'?'resolve_site':kind))],
  }}:{}),goal:maskCloudText(context.goal),
  observation:{id:context.observation.id,canSend:context.observation.canSend===true,elements:context.observation.elements.map(({id,kind,purpose})=>({id,kind,purpose:purpose??null})),
   ...(context.observation.items?.length?{items:context.observation.items.map(({id,kind,position,groupId,collection})=>({id,kind,position,groupId,collection}))}:{}),
   ...(context.observation.resolvedItem?{resolvedItem:context.observation.resolvedItem}:{})},
  draftPending:context.draftPending===true,...(context.recovery?{recovery:context.recovery}:{}),candidates:context.candidates.map(({id})=>({id})),history:context.history.map(({kind,status})=>({kind:['finish','ask'].includes(kind)?'plan':kind,status}))};
 const timeout=AbortSignal.timeout(16_000);
 let response:Response;
 try{
  response=await fetch(PLANNER_ORIGIN+'/planner/next',{method:'POST',headers:{'Content-Type':'application/json'},
   cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,timeout]),body:JSON.stringify(payload)});
 }catch(error){
  signal.throwIfAborted();
  if(timeout.aborted||error instanceof TypeError)throw new PlannerFailure('TRANSIENT_INFERENCE',true,failureMessages.TRANSIENT_INFERENCE,undefined,'transport');
  throw error;
 }
 let body:unknown;
 try{body=await response.json()}catch{
  signal.throwIfAborted();
  if(timeout.aborted)throw new PlannerFailure('TRANSIENT_INFERENCE',true,failureMessages.TRANSIENT_INFERENCE,undefined,'transport');
  if(!response.ok)throw parsePlannerFailure(response.status,null);
  throw new PlannerFailure('INVALID_DECISION',true,failureMessages.INVALID_DECISION,undefined,'decode');
 }
 signal.throwIfAborted();
 if(!response.ok)throw parsePlannerFailure(response.status,body);
 const record=objectRecord(body)?body:{};
 const correlationId=safeCorrelation(record.correlationId)??safeCorrelation(response.headers.get('X-Planner-Correlation-Id'));
 try{
  if(Object.keys(record).some(k=>k!=='decision'&&k!=='correlationId'))throw new Error();
  return {decision:bindPlannerReply({decision:record.decision},context),correlationId};
 }catch(error){throw new PlannerFailure('INVALID_DECISION',true,failureMessages.INVALID_DECISION,correlationId,'validation',error instanceof AgentDecisionError?error.rule:undefined,error instanceof AgentDecisionError?error.recoveryCode:undefined)}
}
