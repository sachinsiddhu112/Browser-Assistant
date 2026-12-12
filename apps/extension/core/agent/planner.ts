import {plannerHeaders} from '../cloud-account';
import {AgentDecisionError,agentActionKinds,agentTaskObjectives,agentContinuityStatuses,agentContinuityReferences,agentContinuityOutcomeKinds,agentContinuityOutcomeStatuses,agentContinuityTurnKinds,agentContinuityCollections,type AgentContinuity,bindAgentDecision,objectRecord,parseAgentDecision,parseDynamicAgentDecision,plannerErrorStages,plannerRecoveryCodes,plannerValidationRules,type AgentContext,type PlannerErrorStage,type PlannerValidationRule} from '@browser-assistant/shared';
import {assertOriginAllowed} from '../blocked-origins';
import {privateInferenceIntent} from './data-policy';
import {maskCloudText} from '../cloud-client';
import {PLANNER_ORIGIN} from '../cloud-config';
import {PlannerFailure,safeCorrelation,type PlannerCode,type PlannerResponseMetadata} from './diagnostics';
import {buildCommitIdentity} from './diagnostic-build';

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
const includes=<T,>(values:readonly T[],value:unknown):value is T=>values.some(x=>x===value);
export function projectContinuity(context:AgentContext,itemAliases:ReadonlyMap<string,string>):AgentContinuity|undefined{
 const value=context.taskState?context.continuity:undefined;
 if(!value)return;
 const projected:AgentContinuity={};
 if(value.presented){
  const {count,status,reference}=value.presented;
  if(Number.isInteger(count)&&count>=1&&count<=24&&includes(agentContinuityStatuses,status)){
   projected.presented={count,status};
   if(reference&&includes(agentContinuityReferences,reference.kind)&&
      (reference.kind!=='position'||typeof reference.position==='number'&&Number.isInteger(reference.position)&&reference.position>=1&&reference.position<=count)){
    const {kind,position}=reference;
    const item=status==='current'&&reference.item?itemAliases.get(reference.item):undefined;
    projected.presented.reference={kind,...(kind==='position'?{position}:{}),...(item?{item}:{})};
   }
  }
 }
 const outcomes=value.outcomes?.filter(r=>includes(agentContinuityOutcomeKinds,r.kind)&&includes(agentContinuityOutcomeStatuses,r.status))
  .slice(-8).map(({kind,status})=>({kind,status}));
 if(outcomes?.length)projected.outcomes=outcomes;
 const recent=value.recent?.filter(r=>includes(agentContinuityTurnKinds,r.kind)).slice(-6).map(({kind,collection,objectives})=>{
  const choices=[...new Set(objectives?.filter(o=>includes(agentTaskObjectives,o)))];
  return {kind,...(includes(agentContinuityCollections,collection)?{collection}:{}),...(choices.length?{objectives:choices}:{})};
 });
 if(recent?.length)projected.recent=recent;
 return Object.keys(projected).length?projected:undefined;
}

export function projectCloudAgent(context:AgentContext){
 const sourceElements=context.observation.elements.slice(0,32);
 // The wire accepts ranks 1–32 only. Omit higher logical ranks; never
 // compress them into positions that could authorize a different item.
 const sourceItems=context.observation.items?.filter(item=>Number.isInteger(item.position)&&item.position>=1&&item.position<=32).slice(0,24)??[];
 const sourceCandidates=context.candidates.slice(0,16);
 const aliases=(ids:string[],prefix:string)=>new Map([...new Set(ids)].map((id,i)=>[id,prefix+(i+1)]));
 const allIds=aliases([...sourceElements.map(e=>e.id),...sourceItems.map(e=>e.id)],'e');
 const items=sourceItems.filter(item=>allIds.has(item.id));
 const groups=aliases(items.map(item=>item.groupId),'g');
 const candidates=aliases(sourceCandidates.map(c=>c.id),'site-');
 const itemAliases=new Map(items.filter(item=>sourceElements.some(e=>e.id===item.id)).map(item=>[item.id,allIds.get(item.id)!]));
 const continuity=projectContinuity(context,itemAliases);
 const publicItems=context.taskState?.objective==='page_task'&&context.history.some(row=>row.kind==='search'&&row.status==='verified')&&
  context.publicSearch?.provider==='google'?context.publicSearch.items.flatMap(item=>{
   const id=itemAliases.get(item.id);
   return id&&sourceElements.some(element=>element.id===item.id&&element.kind==='link'&&element.purpose==='search_result')&&
    items.some(row=>row.id===item.id&&row.observationId===context.observation.id&&row.kind==='search_result'&&row.collection==='content')?
    [{id,title:item.title,domain:item.domain}]:[];
  }):[];
 const publicSearch=publicItems.length?{provider:'google' as const,items:publicItems}:undefined;
 const cloudId=crypto.randomUUID();
 const resolved=context.observation.resolvedItem;
 const payload={mode:'agent',siteResolution:1,diagnostics:1,...(context.taskState?{taskState:{
   objective:context.taskState.objective,phase:context.taskState.phase,readiness:context.taskState.readiness,
   availableActions:context.taskState.availableActions.filter(kind=>kind!=='resolve'),
   completedActions:[...new Set((context.taskState.completedActions??[]).map(kind=>kind==='resolve'?'resolve_site':kind))],
  }}:{}),goal:maskCloudText(context.goal),...(context.clarification&&!privateInferenceIntent(context.clarification)&&maskCloudText(context.clarification)===context.clarification?{clarification:context.clarification}:{}),...(context.tabs?.length?{tabs:context.tabs}:{}),...(continuity?{continuity}:{}),...(publicSearch?{publicSearch}:{}),
  observation:{id:cloudId,canSend:context.observation.canSend===true,elements:sourceElements.map(({id,kind,purpose})=>({id:allIds.get(id)!,kind,purpose:purpose??null})),
   ...(items.length?{items:items.map(({id,kind,position,groupId,collection})=>({id:allIds.get(id)!,kind,position,groupId:groups.get(groupId)!,collection}))}:{}),
   ...(resolved&&items.some(item=>item.id===resolved)?{resolvedItem:allIds.get(resolved)!}:{})},
  draftPending:context.draftPending===true,...(context.recovery?{recovery:{code:context.recovery.code,attempt:context.recovery.attempt}}:{}),
  candidates:[...candidates.values()].map(id=>({id})),history:context.history.slice(-6).map(({kind,status})=>({kind:['finish','ask'].includes(kind)?'plan':kind,status}))};
 const inverse=(map:Map<string,string>,alias:string)=>[...map].find(([,value])=>value===alias)?.[0];
 const bind=(value:unknown)=>{
  const raw=bindPlannerReply(value,{...context,observation:{...context.observation,id:cloudId}});
  if('observation'in raw){
   if(raw.observation!==cloudId)throw new AgentDecisionError('target_validation','OBSERVATION_MISMATCH');
   raw.observation=context.observation.id;
  }
  if('element'in raw)raw.element=inverse(allIds,raw.element)??missing('INVALID_ELEMENT_REFERENCE');
  if('candidate'in raw)raw.candidate=inverse(candidates,raw.candidate)??missing(
   context.taskState?.completedActions?.includes('navigate')&&!context.taskState.availableActions.includes('navigate')?
    'OBJECTIVE_ALREADY_COMPLETE':'INVALID_TARGET');
  if(raw.kind==='resolve_item'&&raw.group)raw.group=inverse(groups,raw.group)??missing('INVALID_TARGET');
  return raw;
 };
 return {payload,bind};
}
function missing(code:'INVALID_ELEMENT_REFERENCE'|'INVALID_TARGET'|'OBJECTIVE_ALREADY_COMPLETE'):never{throw new AgentDecisionError('target_validation',code)}

type ObservePlannerRequest=(contextBytes:number)=>void;
type ObservePlannerResponse=(metadata:PlannerResponseMetadata)=>void;
function reportPlannerResponse(response:Response,observe?:ObservePlannerResponse){
 if(!observe||response.headers.get('X-Planner-Contract')!=='1')return;
 const backendBuildCommit=buildCommitIdentity(response.headers.get('X-Planner-Build-Commit'));
 const correlationId=safeCorrelation(response.headers.get('X-Planner-Correlation-Id'));
 observe({backendContractVersion:1,...(backendBuildCommit?{backendBuildCommit}:{}),...(correlationId?{correlationId}:{})});
}

export async function decideWithCloud(context:AgentContext,signal:AbortSignal,observe?:ObservePlannerResponse,requestStarted?:ObservePlannerRequest){
 await assertOriginAllowed(PLANNER_ORIGIN);
 signal.throwIfAborted();
 // The wire owns invocation-scoped aliases, never browser/persisted identities.
 const {payload,bind}=projectCloudAgent(context);
 const timeout=AbortSignal.timeout(16_000);
 const request=async(input:unknown)=>{
  const body=JSON.stringify(input);
  requestStarted?.(new TextEncoder().encode(body).byteLength);
  return fetch(PLANNER_ORIGIN+'/planner/next',{method:'POST',headers:await plannerHeaders(signal),
   cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,timeout]),body});
 };
 let response:Response;
 try{
  response=await request(payload);
  if(response.status===400&&(payload.continuity||payload.publicSearch)){
   // An older backend rejects optional metadata before inference.
   // Retry once within the same timeout, never on quota or provider errors.
   const {continuity:_optional,publicSearch:_publicSearch,...legacy}=payload;
   signal.throwIfAborted();
   response=await request(legacy);
  }
 }catch(error){
  signal.throwIfAborted();
  if(timeout.aborted||error instanceof TypeError)throw new PlannerFailure('TRANSIENT_INFERENCE',true,failureMessages.TRANSIENT_INFERENCE,undefined,'transport');
  throw error;
 }
 signal.throwIfAborted();
 reportPlannerResponse(response,observe);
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
  return {decision:bind({decision:record.decision}),correlationId};
 }catch(error){throw new PlannerFailure('INVALID_DECISION',true,failureMessages.INVALID_DECISION,correlationId,'validation',error instanceof AgentDecisionError?error.rule:undefined,error instanceof AgentDecisionError?error.recoveryCode:undefined)}
}

/** The versioned graph call has no page text, URLs, history, or persisted ids. */
export async function proposeCloudObjectives(input:import('@browser-assistant/shared').ObjectivePlanInput,signal:AbortSignal,observe?:ObservePlannerResponse,requestStarted?:ObservePlannerRequest){
 const {parseObjectivePlanInput,parseObjectivePlanReply}=await import('@browser-assistant/shared');
 await assertOriginAllowed(PLANNER_ORIGIN);
 signal.throwIfAborted();
 const payload=JSON.stringify(parseObjectivePlanInput(input));
 requestStarted?.(new TextEncoder().encode(payload).byteLength);
 const response=await fetch(PLANNER_ORIGIN+'/planner/next',{
  method:'POST',headers:await plannerHeaders(signal),cache:'no-store',
  credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
  body:payload,signal:AbortSignal.any([signal,AbortSignal.timeout(12_000)]),
 });
 signal.throwIfAborted();
 reportPlannerResponse(response,observe);
 if(!response.ok)throw parsePlannerFailure(response.status,null);
 const body:unknown=await response.json();
 if(!objectRecord(body)||Object.keys(body).some(k=>k!=='decision'&&k!=='correlationId'))throw Error('Invalid objective reply.');
 return parseObjectivePlanReply({decision:body.decision},input);
}
