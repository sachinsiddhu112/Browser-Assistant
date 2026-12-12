import {correctedReadChain} from '../context/read-only-continuation';
import {SECTION_LINK_OPERATION,ZOOM_SETTINGS_OPERATION,MEDIA_NAVIGATION_OPERATION} from '../context/contracts';
import {BrowserResourceOutput,SubmissionReceipt,type SubmittedTurnEvidence,type AgentContext,type AgentDecision,type VerifiedObjectiveOutput} from '@browser-assistant/shared';
import {ObjectiveOutputStore,type ObjectiveResourceRole,matchesReadOutputCriteria,requiresSameReadSource,sameReadSource,matchesAllocatedTab} from './objective-output-store';
import {ExecutableToolRegistry,type ToolHandlers,type ToolOutcome as Outcome,type NavigationCorrection} from './tool-registry';
import {objectiveInputs,type BoundObjective} from './objective-authority';
import type {PublicSearchAuthority} from './search-authority';
import type {JournalEvent} from '../context/contracts';

import {capabilityRegistry,verifiesCapability} from './capabilities';
import {authorizedTabPlan,type TabObjective} from './browser-objectives';
import {TaskState} from './task-state';
import {BrowserPreflightFailure,classifyBrowserPreflight,RecoveryBudget} from './recovery';
import {PlannerFailure,type Diagnostic,type InferenceReason,type PlannerProvider} from './diagnostics';
import type {VisibleApplicationReview} from '../private-mail';
import type {ChatNote} from '../working-chat';
import {evaluateOutcomes,outcomeReport,type OutcomeCheck,type PromptResponseCheck,type OutcomeDefinition,type ObjectiveRequirement,
 type TaskOutcomeReport,type ObjectiveOutcome} from './outcomes';

export class InvalidAgentDecision extends Error {}
export type AuxiliaryDispatch='verified'|'not_dispatched'|'uncertain';
export type DiscoveryScroll=(dispatch:()=>Promise<AuxiliaryDispatch>,kind?:'catalog_page')=>Promise<AuxiliaryDispatch>;
type ListRead={observationId:string;titles:readonly string[];positions?:readonly number[];collection?:ChatNote['collection']};
type ListVerification={
 expectedCount:number;requiresSearch:boolean;
 verify(observation:AgentContext['observation'],signal:AbortSignal,scroll:DiscoveryScroll):Promise<ListRead|undefined>;
 /** Trusted adapter must rebind to the original document and only read: no scroll or provider call. */
 recheck?(signal:AbortSignal):Promise<ListRead|undefined>;
};
const rankAt=(read:ListRead,i:number)=>read.positions?.[i]??i+1;
function validListRead(read:ListRead,count:number){
 return !!read.observationId&&read.titles.length<=count&&
  (!read.positions||read.positions.length===read.titles.length&&
   read.positions.every((p,i)=>Number.isInteger(p)&&p>=1&&p<=count&&(!i||p>read.positions![i-1])))&&
  read.titles.every(t=>t.trim()&&t.length<=300);
}
function preservesListEvidence(prior:ListRead,fresh:ListRead){
 if(prior.collection&&(!fresh.collection||fresh.collection.tabId!==prior.collection.tabId||
   fresh.collection.documentId!==prior.collection.documentId||fresh.collection.sourceKey!==prior.collection.sourceKey))return false;
 return prior.titles.every((title,i)=>{
  const j=fresh.titles.findIndex((_,idx)=>rankAt(fresh,idx)===rankAt(prior,i));
  return j>=0&&fresh.titles[j]===title&&(!prior.collection||
   !!prior.collection.items[i]&&fresh.collection?.items[j]?.identity===prior.collection.items[i].identity);
 });
}
const listOutput=(read:ListRead,expected:number)=>
 (read.titles.length===expected?'First '+expected+' verified items:':'Only '+read.titles.length+' of '+expected+' requested items could be verified:')+
 (read.titles.length?'\n\n'+read.titles.map((title,i)=>rankAt(read,i)+'. '+title).join('\n'):'');
type Input={
 reviewTabOperation?(operation:TabObjective['operation']):Promise<boolean>;
 signal:AbortSignal;goal:string;previous?:string;
 observe():Promise<AgentContext['observation']>;
 ready?(requirement:'draft'|'send_prompt',initial:AgentContext['observation']):Promise<AgentContext['observation']>;
 taskId?:string;
 initialSequence?:number;
 stageObjectives?(objectives:JournalEvent['objectives']):Promise<void>;
 journal?(event:JournalEvent):Promise<void>;
 journalCorrection?(event:JournalEvent,taskStatus?:'completed'|'partial'|'uncertain'|'blocked',readPage?:CorrectedPageOutput):Promise<void>;
 captureCorrectedPage?(signal:AbortSignal):Promise<Extract<BrowserResourceOutput,{outputKey:'page'}>|undefined>;
 /** Read-only, document-bound post-send observation. Never dispatches or retries a browser write. */
 captureSubmissionEvidence?():SubmittedTurnEvidence|undefined;
 verifyPromptResponse?(signal:AbortSignal,submission?:SubmissionReceipt):Promise<PromptResponseCheck>;
 reconcileSubmission?(signal:AbortSignal):Promise<OutcomeCheck & {observationId?:string}>;
 listOutcome?:ListVerification;
 summaryFailureMessage?():string|undefined;
 retrySummary?(signal:AbortSignal):Promise<{summary:string;observationId:string}|undefined>;
 summarizePage?(observation:AgentContext['observation'],signal:AbortSignal,scroll:DiscoveryScroll):Promise<string|undefined>;
 /** Local, trusted read may bind one eligible section navigation candidate. */
 prepareSectionNavigation?(observation:AgentContext['observation'],signal:AbortSignal):Promise<string|undefined>;
 tabObjective?:TabObjective;
 standaloneNavigation?:boolean;
 modelObjectives?:readonly BoundObjective[];
 captureResourceOutput?(kind:BrowserResourceOutput['outputKey'],browserTabId?:number,readObservationId?:string):Promise<BrowserResourceOutput|undefined>;
 discoverMore?(observation:AgentContext['observation'],signal:AbortSignal,
  dispatch:DiscoveryScroll):Promise<AuxiliaryDispatch|undefined>;
 validateResourceOutput?(output:VerifiedObjectiveOutput,consumerId:string,role:ObjectiveResourceRole):Promise<boolean>;
 focus?(objective:BoundObjective|undefined,active?:{id:string;requirement:string},dependencyOutput?:VerifiedObjectiveOutput,
  inputs?:readonly VerifiedObjectiveOutput[],deferredReadPending?:boolean):void|Promise<void>;
 actualProvider?():PlannerProvider;
 authorizedSearch?:PublicSearchAuthority;
 requiredNavigation?:boolean;
 mailApplications?(signal:AbortSignal,advance:(dispatch:()=>Promise<MailPageDispatch>,kind?:MailDispatchKind)=>Promise<MailPageDispatch>):Promise<{message:string;complete:boolean;verified:boolean;visibleReview?:VisibleApplicationReview}>;
 navigationPlacement?:'new'|'current';
 composer?(objective:BoundObjective|undefined):{literal?:string;verifiedDraft:boolean}|undefined;
 deterministicPlan?(context:AgentContext):AgentDecision|undefined|Promise<AgentDecision|undefined>;
 ordinalDiscovery?:boolean;
 contextualAction?:'open_link'|'play_media';
 contextualFailure?():{message:string;code:Diagnostic['code']}|undefined;
 navigationTargets?:readonly string[];
 candidates():AgentContext['candidates'];
 decide(context:AgentContext,signal:AbortSignal,reason:InferenceReason):Promise<AgentDecision>;
 clarify?(question:string):Promise<string|undefined>;
 preparePlayback?(decision:Extract<AgentDecision,{kind:'play_media'}>,dispatch:(effect:()=>Promise<AuxiliaryDispatch>)=>Promise<AuxiliaryDispatch>):Promise<Outcome|undefined>;
 prepareZoom?(decision:Extract<AgentDecision,{kind:'tab'}>,dispatch:(effect:()=>Promise<AuxiliaryDispatch>)=>Promise<AuxiliaryDispatch>):Promise<Outcome|undefined>;
 tools:ToolHandlers;
 progress(message:string):void;
 provider?:PlannerProvider;
 diagnostic?(event:Diagnostic):void;
 correlation?():string|undefined;
 pause?(ms:number):Promise<void>;
 checkpoint(record:{history:AgentContext['history'];inFlight:boolean;receipt?:{actionId:number;kind:AgentDecision['kind']|'list_items'|'mail_applications'|'page_summary';objectiveId?:string;read?:true}}):Promise<void>;
};
type OutcomeContinuation={message:string;outcome:TaskOutcomeReport;collection?:ChatNote['collection'];recheckOutcome?:RecheckOutcome;reconcileOutcome?:RecheckOutcome};
export type RecheckOutcome=(signal:AbortSignal)=>Promise<OutcomeContinuation>;
export type CorrectOutcome=(objectiveIds:readonly string[],signal:AbortSignal)=>Promise<OutcomeContinuation>;
type MailDispatchKind='mail_page_advance'|'mail_native_search';
type MailPageDispatch='verified'|'not_dispatched'|'uncertain';
type CorrectedPageOutput=Extract<VerifiedObjectiveOutput,{outputKey:'page'}>;
export type AgentRunResult=
 |{kind:'handoff';message?:never}
 |{kind:'result';message:string;private?:true;visibleReview?:VisibleApplicationReview;outcome?:TaskOutcomeReport;collection?:ChatNote['collection'];recheckOutcome?:RecheckOutcome;reconcileOutcome?:RecheckOutcome;correctOutcome?:CorrectOutcome}
 |{kind:'question';message:string;outcome?:TaskOutcomeReport;mail?:NonNullable<ChatNote['mail']>;page?:NonNullable<ChatNote['page']>};
export async function runBrowserAgent(input:Input):Promise<AgentRunResult>{
 const tools=new ExecutableToolRegistry(input.tools);
 const tabPlan=input.modelObjectives?.length?input.modelObjectives.flatMap(o=>o.authority.kind==='tab'?[{operation:o.authority.operation,count:1}]:[]):input.tabObjective?[input.tabObjective]:authorizedTabPlan(input.goal);
 if(tabPlan.some(({count})=>!Number.isInteger(count)||count<1)||tabPlan.reduce((n,t)=>n+t.count,0)>8){
  input.diagnostic?.({provider:'deterministic',action:'tab',stage:'validation',verification:'stopped',recovery:0,sideEffect:'none',code:'OBJECTIVE_COUNT_EXCEEDED'});
  return {kind:'result',message:'Specify between one and eight new tabs. No tabs were opened.'};
 }
 const approvedTabSteps=tabPlan.flatMap(({operation,count})=>Array<TabObjective['operation']>(count).fill(operation));
 const history:AgentContext['history']=[];
 const performed=new Set<string>();
 const outputTaskId=input.taskId??crypto.randomUUID();
 let outputs:ObjectiveOutputStore;
 try{outputs=new ObjectiveOutputStore(outputTaskId,input.modelObjectives??[])}
 catch{
  input.diagnostic?.({provider:'deterministic',action:'plan',stage:'validation',verification:'stopped',recovery:0,
   sideEffect:'none',code:'OUTCOME_UNVERIFIED',terminalReason:'blocked'});
  return {kind:'result',message:'The proposed objective graph was invalid. No browser action ran.'};
 }
 const state=new TaskState(input.goal,input.navigationTargets,{tabPlan,ordinalDiscovery:input.ordinalDiscovery,modelObjectives:input.modelObjectives,authorizedSearch:input.authorizedSearch,standaloneNavigation:input.standaloneNavigation,requiredNavigation:input.requiredNavigation,mailApplications:!!input.mailApplications,list:input.listOutcome,contextualAction:input.contextualAction});
 const verifiedIds=()=>new Set(state.objectives.filter(o=>o.status==='verified').map(o=>o.id));
 const invalidateCorrection=(id:string)=>{
  if(!input.modelObjectives?.some(o=>o.id===id))return;
  for(const affected of outputs.invalidate(id,(outputs.revision(id)??1)+1)){
   const revision=outputs.revision(affected);
   if(affected===id)outcomeOverrides.set(id,{...outcomeOverrides.get(id),revision});
   else outcomeOverrides.set(affected,{status:'invalidated',revision,checks:0,code:'DEPENDENCY_INVALIDATED',evidence:undefined,retryEligible:undefined});
  }
 };
 const budget=new RecoveryBudget();
 let draftPending=false,sent=false,lastDraftStale=false,actions=0,sequence=input.initialSequence??0;
 // A missed read can relax ordering only for explicitly separate reads
 // on its already-verified page, never for an effect later in the plan.
 let independentReadGate:{nextId?:string;pageProducer:string;pageRevision:number}|undefined;
 const independentOnPage=(step:BoundObjective|undefined,producer:string,revision:number)=>{
  if(!step||step.requirement!=='summarize_page'||
     (step.authority.kind!=='page_discovery'&&step.authority.kind!=='summary'))return false;
  const inputs=objectiveInputs(step);
  return inputs.length===1&&inputs[0].outputKey==='page'&&inputs[0].objectiveId===producer&&inputs[0].revision===revision&&
   step.dependsOn.length===1&&step.dependsOn[0]===producer;
 };
 let displayList:{message:string;collection?:ChatNote['collection']}|undefined;
 const startedAt=performance.now();
 const elapsed=(since:number)=>Math.max(0,Math.round(performance.now()-since));
 let deterministic=false,providerDecisions=0,deterministicDecisions=0;
 let correlationId:string|undefined,listReadAttempts=0;
 let lastListObservationId:string|undefined;
 const outcomeOverrides=new Map<string,Partial<ObjectiveOutcome>>();
 const emit=(event:Omit<Diagnostic,'provider'|'recovery'>,provider?:PlannerProvider)=>{
  const id=event.objectiveId??state.current?.id;
  input.diagnostic?.({provider:provider??(deterministic?'deterministic':input.actualProvider?.()??input.provider??'on-device'),
   ...(event.stage==='authorization'&&event.verification==='stopped'?{authorization:'blocked' as const}:
    event.dispatchState==='dispatching'?{authorization:'admitted' as const}:{}),
   recovery:budget.total,taskId:input.taskId,actionId:sequence,objective:state.active??state.objective,objectiveId:id,
   ...(id?{objectiveRevision:outcomeOverrides.get(id)?.revision??1}:{}),providerDecisions,deterministicDecisions,...event});
 };
 // Nested DOM effects have their own action IDs. A verified scroll is not
 // evidence that the list or summary itself was verified.
 const scrollCounts=new Map<string,number>();
 let uncertainScroll:string|undefined;
 const discoveryScroll=(objectiveId:string,loadMore=false):DiscoveryScroll=>async (dispatch,kind)=>{
  if(!input.journal||!input.taskId||independentReadGate||uncertainScroll||state.current?.id!==objectiveId||kind&&!loadMore||
    (loadMore?state.active!=='open_link':state.active!=='list_items'&&state.active!=='summarize_page')||
    (scrollCounts.get(objectiveId)??0)>=(loadMore?1:2))
   return 'not_dispatched';
  input.signal.throwIfAborted();
  scrollCounts.set(objectiveId,(scrollCounts.get(objectiveId)??0)+1);
  const action=kind==='catalog_page'?'navigate' as const:loadMore?'expand' as const:'scroll' as const;
  const event={taskId:input.taskId,actionId:++sequence,objectiveId,operation:kind==='catalog_page'?'navigate' as const:loadMore?'expand' as const:'discovery_scroll' as const,
   objectives:state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}))};
  await input.journal({...event,phase:'dispatching'});
  const discoveryKind=kind==='catalog_page'?'catalog_page':loadMore?'load_more':'scroll';
  emit({action,stage:'execution',dispatchState:'dispatching',verification:'not_attempted',discoveryKind},'deterministic');
  let phase:AuxiliaryDispatch='not_dispatched';
  let invocationStarted:number|undefined,invocationMs:number|undefined;
  try{
   await input.checkpoint({history,inFlight:true});
   input.signal.throwIfAborted();
   phase='uncertain';
   invocationStarted=performance.now();
   try{phase=await dispatch()}finally{invocationMs=elapsed(invocationStarted)}
  }finally{
   if(phase==='uncertain')uncertainScroll=objectiveId;
   try{await input.journal({...event,phase})}
   catch(error){if(phase!=='not_dispatched')uncertainScroll=objectiveId;throw error}
   await input.checkpoint({history,inFlight:phase==='uncertain'});
   emit({action,stage:'execution',dispatchState:phase,discoveryKind,
    ...(invocationMs===undefined?{}:{durationMs:invocationMs}),sideEffect:phase==='verified'?'confirmed':phase==='uncertain'?'possible':'none',
    verification:phase==='verified'?'verified':phase==='uncertain'?'uncertain':'stopped'},'deterministic');
  }
  return phase;
 };
 const actionObjectives=(code?:Diagnostic['code']):Array<OutcomeDefinition & {action:NonNullable<OutcomeDefinition['action']>}>=>{
  return state.objectives.map(o=>{
   const {label,requirement}=capabilityRegistry[o.requirement];
   const receipt=state.receipts.findLast(r=>r.objectiveId===o.id&&verifiesCapability(o.requirement,r.kind));
   const evidence=receipt&&o.status==='verified'?{kind:'action' as const,actionId:receipt.actionId,observationId:receipt.observationId}:undefined;
   return {id:o.id,label,requirement,dependsOn:o.dependsOn,mandatory:true,
    action:{status:evidence?'verified':(code==='UNVERIFIED'||code==='RECONCILIATION_REQUIRED')&&state.current?.id===o.id?'uncertain':
     input.signal.aborted?'cancelled':'blocked',evidence}};
  });
 };
 const journalRead=async(operation:'list_items'|'mail_applications'|'page_summary',objectiveId:string)=>{
  if(!input.journal||!input.taskId)return;
  const event={taskId:input.taskId,actionId:sequence,objectiveId,operation,objectives:
   state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}))};
  await input.journal({...event,phase:'dispatching'});
  await input.journal({...event,phase:'verified',objectiveVerified:true});
 };
 const currentReport=(code?:Diagnostic['code'])=>outcomeReport(actionObjectives(code).map(({action,...objective})=>({
  ...objective,status:action.status,evidence:action.evidence,revision:1,checks:0,...outcomeOverrides.get(objective.id),
 })));
 const result=(message:string,code?:Diagnostic['code'],report?:TaskOutcomeReport)=>{
  if(!report&&state.objectives.length)report=currentReport(code);
  if(report?.status==='completed'&&code)
   report=outcomeReport([...report.objectives,{id:'o'+(report.objectives.length+1),label:'Verify task completion',
    requirement:'requested_criteria_satisfied',mandatory:true,dependsOn:report.objectives.map(row=>row.id),
    status:code==='UNVERIFIED'||code==='RECONCILIATION_REQUIRED'?'uncertain':'blocked',revision:1,checks:0,message}]);
  const verified=report?report.status==='completed'&&!code:!code;
  const uncertain=code==='UNVERIFIED'||code==='RECONCILIATION_REQUIRED'||report?.status==='uncertain';
  const terminal=input.signal.aborted?'cancelled':code==='POLICY_BLOCKED'||code==='BROWSER_CONTEXT_CHANGED'?'blocked':verified?'verified':'partial';
  state.complete(terminal);
  emit({action:'finish',stage:'completion',verification:terminal==='verified'?'verified':uncertain?'uncertain':'stopped',code,terminalReason:uncertain&&terminal==='partial'?'uncertain':terminal,durationMs:elapsed(startedAt)});
  return {kind:'result' as const,message:(displayList&&displayList.message!==message?displayList.message+'\n\n':'')+message,
   ...(displayList?.collection?{collection:displayList.collection}:{}),...(report?{outcome:report}:{})};
 };
 async function verifyAfterSend(receipt:{actionId:number;observationId:string;read?:true},checkSignal=input.signal,originalObservationId=receipt.observationId){
  const actions=actionObjectives();
  // A legacy/general task can submit without having a Phase 1 send objective.
  // The actual verified send receipt still gates outcome observation.
  if(!actions.some(o=>o.requirement==='submission_confirmed'))
   actions.push({id:'o'+(actions.length+1),label:'Submit the approved prompt',requirement:'submission_confirmed',
    dependsOn:actions.filter(o=>o.action.status==='verified').map(o=>o.id),mandatory:true,
    action:{status:'verified',evidence:{kind:'action',actionId:receipt.actionId,observationId:receipt.observationId}}});
  const sentId=actions.find(o=>o.requirement==='submission_confirmed')!.id;
  const generated='o'+(actions.length+1),review='o'+(actions.length+2);
  const responseRequirement:ObjectiveRequirement='response_generation_completed';
  const browserEvidence=input.captureSubmissionEvidence?.();
  const submission=browserEvidence&&browserEvidence.taskId===outputTaskId&&
   browserEvidence.submitObservationId===originalObservationId?
   SubmissionReceipt.safeParse({...browserEvidence,actionId:receipt.actionId,revision:1}):undefined;
  const readResult=async(signal:AbortSignal,readBudget:RecoveryBudget)=>{
   let criteria:OutcomeCheck|undefined;
   const definitions:OutcomeDefinition[]=[...actions,
   {id:generated,label:'Verify that a new response finished',requirement:responseRequirement,dependsOn:[sentId],mandatory:true,
    read:async()=>{
     if(!input.verifyPromptResponse)return {status:'uncertain'};
     if(input.captureSubmissionEvidence&&!submission?.success)return {status:'uncertain',
      message:'The submitted turn could not be pinned for response verification. Check the AI tab.'};
     const observed=submission?.success?await input.verifyPromptResponse(signal,submission.data):await input.verifyPromptResponse(signal);
     criteria=observed.status==='verified'?observed.criteria:undefined;
     return observed.status==='cancelled'&&!signal.aborted?{...observed,code:observed.code??'RESPONSE_GENERATION_CANCELLED'}:observed;
    }},
   {id:review,label:'Check the response against your request',requirement:'requested_criteria_satisfied',
    dependsOn:[generated],mandatory:true,read:async()=>criteria??{status:'review',message:'Review the response in the destination tab.'}},
   ];
   input.progress('Prompt submitted. Checking for a response…');
   const evaluated=await evaluateOutcomes(definitions,{signal,budget:readBudget,maxChecksPerObjective:2,checked:(objective:ObjectiveOutcome,retry)=>{
    emit({action:'send_prompt',stage:'verification',objective:objective.requirement,objectiveId:objective.id,
     verification:objective.status==='verified'?'verified':retry?'not_attempted':objective.status==='uncertain'?'uncertain':'stopped',
     sideEffect:'none',requirementId:objective.requirement,outcomeAttempt:objective.checks,code:objective.code,correlationId});
   }});
   const report=receipt.read?outcomeReport(evaluated.objectives.map(row=>row.id===sentId?
    {...row,evidence:{kind:'read',observationId:receipt.observationId,revision:row.revision,attempt:1}}:row)):evaluated;
   const observation=report.objectives.find(o=>o.id===generated)!;
   const criterion=report.objectives.find(o=>o.id===review);
   const message='Prompt submission verified. '+(observation.status==='verified'?
    'A new response finished. '+(criterion?.message??'Review whether it meets your request.'):
    observation.status==='cancelled'?(signal.aborted?'Response checking was cancelled. Nothing was sent again.':
     observation.message??'The site cancelled response generation. Nothing was sent again.'):
    observation.message??'A completed response could not be verified. Check the destination tab. Nothing was sent again.');
   return {message,outcome:report,observation};
  };
  const initial=await readResult(checkSignal,checkSignal===input.signal?budget:new RecoveryBudget());
  const {observation,outcome}=initial;
  const recheckOutcome:RecheckOutcome|undefined=observation.status==='uncertain'||observation.status==='failed'?
   async signal=>{
    const rechecked=await readResult(signal,new RecoveryBudget());
    return {message:rechecked.message,outcome:rechecked.outcome};
   }:undefined;
  return {...result(initial.message,
   checkSignal.aborted?'TASK_CANCELLED':observation.code??(outcome.status==='awaiting_user_review'?'USER_REVIEW_REQUIRED':undefined),outcome),
   ...(recheckOutcome?{recheckOutcome}:{})};
 }
 function reconcileSend(message:string,originalObservationId:string){
  const actionReport=currentReport('RECONCILIATION_REQUIRED');
  const send=state.current?.requirement==='send_prompt'?state.current:undefined;
  const generated='o'+(actionReport.objectives.length+1);
  const unresolved=send&&input.verifyPromptResponse?outcomeReport([...actionReport.objectives,
   {id:generated,label:'Verify that a new response finished',requirement:'response_generation_completed',dependsOn:[send.id],
    mandatory:true,status:'pending',revision:1,checks:0},
   {id:'o'+(actionReport.objectives.length+2),label:'Check the response against your request',requirement:'requested_criteria_satisfied',
    dependsOn:[generated],mandatory:true,status:'pending',revision:1,checks:0},
  ]):actionReport;
  const pending=result(message,'RECONCILIATION_REQUIRED',unresolved.objectives.length?unresolved:undefined);
  if(!input.reconcileSubmission||!send)return pending;
  let checking=false;
  const reconcileOutcome:RecheckOutcome=async signal=>{
   if(checking||state.active!=='send_prompt')return {message:'That response check is no longer pending.',outcome:unresolved};
   checking=true;
   try{
    input.progress('Checking whether the earlier prompt was recorded. No message will be sent.');
    let proof:Awaited<ReturnType<NonNullable<Input['reconcileSubmission']>>>;
    try{signal.throwIfAborted();proof=await input.reconcileSubmission!(signal)}
    catch{proof={status:'uncertain'}}
    if(signal.aborted||proof.status!=='verified'||!proof.observationId||proof.observationId===originalObservationId){
     emit({action:'send_prompt',stage:'verification',requirementId:'submission_confirmed',verification:'uncertain',code:'RECONCILIATION_REQUIRED',sideEffect:'none'});
     return {message:signal.aborted?'Checking stopped. The original submission is still uncertain.':
      proof.message??'I couldn’t establish whether the earlier prompt was sent. Nothing was sent again.',outcome:unresolved,reconcileOutcome};
    }
    sequence++;
    const receipt=state.verify('send_prompt',proof.observationId,sequence,undefined,false,true);
    history.push({kind:'send_prompt',status:'verified',summary:'Confirmed the earlier prompt by a read-only transcript check.'});
    await input.checkpoint({history,inFlight:false,receipt:{actionId:sequence,kind:'send_prompt',objectiveId:receipt.objectiveId,read:true}});
    emit({action:'send_prompt',stage:'verification',objectiveId:receipt.objectiveId,requirementId:'submission_confirmed',verification:'verified',sideEffect:'none'});
    const verified=await verifyAfterSend(receipt,signal,originalObservationId);
    return {message:verified.message,outcome:verified.outcome!,recheckOutcome:verified.recheckOutcome};
   }finally{checking=false}
  };
  return {...pending,reconcileOutcome};
 }
 function offerNavigationCorrection(outcome:Outcome,candidate:string){
  const selected=state.current,correct=outcome.correctNavigation;
  if(!correct||!selected||selected.requirement!=='navigate'||selected.target&&selected.target!==candidate||state.alreadyNavigated(candidate))
   return result(outcome.summary,outcome.code);
  const id=selected.id;
  outcomeOverrides.set(id,{retryEligible:true,code:'NAVIGATION_NOT_DISPATCHED'});
  const initial=result(outcome.summary,'NAVIGATION_NOT_DISPATCHED');
  let spent=false;
  const correctOutcome:CorrectOutcome=async (requested,signal)=>{
   if(spent||requested.length!==1||requested[0]!==id||state.current?.id!==id||state.alreadyNavigated(candidate))
    return {message:'That objective is not eligible for this correction. No browser action ran.',outcome:currentReport()};
   spent=true;
   // Consume the displayed capability before any cancellation, checkpoint, or browser API can throw.
   outcomeOverrides.set(id,{code:'NAVIGATION_NOT_DISPATCHED'});
   if(signal.aborted)return {message:'Correction cancelled before dispatch. No browser action ran.',outcome:currentReport()};
   const actionId=++sequence;
   const event={taskId:input.taskId??'',actionId,objectiveId:id,operation:'navigate',
    objectives:state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}))};
   try{
    await input.checkpoint({history,inFlight:true});
    await input.journalCorrection?.({...event,phase:'dispatching'});
    invalidateCorrection(id);
   }
   catch{return {message:'The correction could not be recorded safely. No navigation was attempted.',outcome:currentReport()}}
   if(signal.aborted){
    await input.checkpoint({history,inFlight:false}).catch(()=>{});
    await input.journalCorrection?.({...event,phase:'not_dispatched'},'blocked').catch(()=>{});
    return {message:'Correction cancelled before dispatch. No browser action ran.',outcome:currentReport()};
   }
   let correction:NavigationCorrection;
   try{correction=await correct(signal)}
   catch{correction={status:'uncertain',message:'I couldn’t verify the correction. Check the destination before trying again.'}}
   if(correction.status==='verified'&&correction.observationId){
    const revision=outputs.revision(id)??2;
    outcomeOverrides.set(id,{revision});
    const receipt=state.verify('navigate',correction.observationId,actionId,candidate);
    history.push({kind:'navigate',status:'verified',summary:'Verified the selected corrected navigation.'});
    let readPage:CorrectedPageOutput|undefined;
    const first=correctedReadChain(input.modelObjectives??[],id)[0];
    if(first?.input&&input.captureCorrectedPage&&!signal.aborted)try{
     const captured=BrowserResourceOutput.safeParse(await input.captureCorrectedPage(signal));
     if(captured.success&&captured.data.outputKey==='page'&&!signal.aborted){
      outputs.publish({...captured.data,taskId:outputTaskId,objectiveId:id,revision,actionId,observationId:correction.observationId},verifiedIds());
      readPage=outputs.rebindCorrectedRead(first.id,first.input,verifiedIds())?.receipt;
     }
    }catch{/* Missing proof never authorizes continuation after the verified navigation. */}
    const report=currentReport();
    const saved=await Promise.all([
     input.checkpoint({history,inFlight:false,receipt:{actionId,kind:'navigate',objectiveId:receipt.objectiveId}}),
     input.journalCorrection?.({...event,phase:'verified',objectiveVerified:true},report.status==='completed'?'completed':'partial',readPage),
    ]).then(()=>true,()=>false);
    emit({action:'navigate',stage:'verification',objectiveId:id,requirementId:'destination_matches',verification:'verified',sideEffect:'confirmed'});
    return {message:correction.message+(!saved?' The confirmed result could not be recorded for later use.':'')+
     (report.status!=='completed'?' No other objective was retried.':''),outcome:report};
   }
   const uncertain=correction.status!=='blocked';
   outcomeOverrides.set(id,{status:uncertain?'uncertain':'blocked',code:uncertain?'OUTCOME_UNVERIFIED':'NAVIGATION_NOT_DISPATCHED'});
   await input.checkpoint({history,inFlight:uncertain}).catch(()=>{});
   await input.journalCorrection?.({...event,phase:uncertain?'uncertain':'not_dispatched'},uncertain?'uncertain':'blocked').catch(()=>{});
   emit({action:'navigate',stage:'verification',objectiveId:id,requirementId:'destination_matches',verification:uncertain?'uncertain':'stopped',
    sideEffect:uncertain?'possible':'none',code:uncertain?'OUTCOME_UNVERIFIED':'NAVIGATION_NOT_DISPATCHED'});
   return {message:correction.message,outcome:currentReport()};
  };
  return {...initial,correctOutcome};
 }
 function offerSummaryCorrection(id:string,priorObservationId:string,message:string){
  const retry=input.retrySummary;
  if(!retry)return result(message,'OUTCOME_UNVERIFIED');
  outcomeOverrides.set(id,{retryEligible:true,code:'OUTCOME_UNVERIFIED'});
  const initial=result(message,'OUTCOME_UNVERIFIED');
  let spent=false;
  const correctOutcome:CorrectOutcome=async(requested,signal)=>{
   if(spent||requested.length!==1||requested[0]!==id||state.current?.id!==id)
    return {message:'That summary is not eligible for retry.',outcome:currentReport()};
   spent=true;
   outcomeOverrides.set(id,{code:'OUTCOME_UNVERIFIED'});
   if(signal.aborted)return {message:'Summary retry cancelled.',outcome:currentReport()};
   const fresh=await retry(signal).catch(()=>undefined);
   if(signal.aborted||!fresh?.summary||!fresh.observationId||fresh.observationId===priorObservationId)
    return {message:'The summary could not be verified on the original page. Nothing else was retried.',outcome:currentReport()};
   const actionId=++sequence;
   const event={taskId:input.taskId??'',actionId,objectiveId:id,operation:'page_summary',
    objectives:state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}))};
   try{await input.journalCorrection?.({...event,phase:'dispatching'});invalidateCorrection(id)}
   catch{return {message:'The summary retry could not be recorded safely.',outcome:currentReport()}}
   if(signal.aborted){
    await input.journalCorrection?.({...event,phase:'not_dispatched'},'partial').catch(()=>{});
    return {message:'Summary retry cancelled.',outcome:currentReport()};
   }
   const receipt=state.verify('page_summary',fresh.observationId,actionId,undefined,false,true);
   outcomeOverrides.set(id,{status:'verified',revision:2,checks:2,evidence:{kind:'read',revision:2,attempt:2,observationId:fresh.observationId}});
   const report=currentReport();
   const saved=await Promise.all([
    input.checkpoint({history,inFlight:false,receipt:{actionId,kind:'page_summary',objectiveId:receipt.objectiveId,read:true}}),
    input.journalCorrection?.({...event,phase:'verified',objectiveVerified:true},report.status==='completed'?'completed':'partial'),
   ]).then(()=>true,()=>false);
   return {message:fresh.summary+(!saved?' The confirmed result could not be recorded for later use.':'')+
    (report.status==='completed'?'':'\n\nNo other objective was retried.'),outcome:report};
  };
  return {...initial,correctOutcome};
 }
 function offerListCorrection(id:string,prior:ListRead,expectedCount:number,message:string){
  const recheck=input.listOutcome?.recheck;
  if(!recheck||!prior.titles.length)return result(message,'EXPECTED_COUNT_MISMATCH');
  outcomeOverrides.set(id,{...outcomeOverrides.get(id),retryEligible:true});
  const initial=result(message,'EXPECTED_COUNT_MISMATCH');
  let spent=false;
  const correctOutcome:CorrectOutcome=async(requested,signal)=>{
   if(spent||requested.length!==1||requested[0]!==id||state.current?.id!==id)
    return {message:'That list objective is not eligible for a retry.',outcome:currentReport()};
   spent=true;
   outcomeOverrides.set(id,{...outcomeOverrides.get(id),retryEligible:undefined});
   const unchanged=(reason:string)=>({message:reason+' The earlier verified list was left unchanged.',outcome:currentReport()});
   let best=prior;
   const seen=new Set([prior.observationId]);
   for(let attempt=1;attempt<=2;attempt++){
    if(signal.aborted)return unchanged('List checking was stopped.');
    let fresh:ListRead|undefined;
    try{fresh=await recheck(signal)}catch{return unchanged('Could not safely recheck the original page.')}
    if(signal.aborted)return unchanged('List checking was stopped.');
    if(!fresh)break;
    if(seen.has(fresh.observationId)||!validListRead(fresh,expectedCount)||!preservesListEvidence(best,fresh))
     return unchanged('Could not verify that the new list preserves the already verified results.');
    seen.add(fresh.observationId);
    if(fresh.titles.length>best.titles.length)best=fresh;
    if(best.titles.length===expectedCount)break;
    if(attempt===1)await (input.pause??(ms=>new Promise<void>(resolve=>setTimeout(resolve,ms))))(250);
   }
   if(best===prior)return unchanged('No additional items were verified.');
   const match=best.titles.length===expectedCount,checks=listReadAttempts+seen.size-1;
   if(match){
    const actionId=++sequence;
    const event={taskId:input.taskId??'',actionId,objectiveId:id,operation:'list_items',
     objectives:state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}))};
    try{await input.journalCorrection?.({...event,phase:'dispatching'});invalidateCorrection(id)}
    catch{return unchanged('Could not safely record the corrected list.')}
    if(signal.aborted){
     await input.journalCorrection?.({...event,phase:'not_dispatched'},'partial').catch(()=>{});
     return unchanged('List checking was stopped.');
    }
    const receipt=state.verify('list_items',best.observationId,actionId,undefined,false,true);
    outcomeOverrides.set(id,{status:'verified',expectedCount,actualCount:best.titles.length,revision:2,checks,
     evidence:{kind:'read',revision:2,attempt:checks,observationId:best.observationId}});
    const report=currentReport();
    const saved=await Promise.all([
     input.checkpoint({history,inFlight:false,receipt:{actionId,kind:'list_items',objectiveId:receipt.objectiveId,read:true}}),
     input.journalCorrection?.({...event,phase:'verified',objectiveVerified:true},report.status==='completed'?'completed':'partial'),
    ]).then(()=>true,()=>false);
    emit({action:'list_items',stage:'verification',objectiveId:id,requirementId:'result_count_matches',verification:'verified',
     outcomeAttempt:checks,sideEffect:'none'});
    return {message:listOutput(best,expectedCount)+(!saved?' The confirmed result could not be recorded for later use.':'')+
     (report.status==='completed'?'':'\n\nNo other objective was retried.'),outcome:report,
     ...(best.collection?.items.length===best.titles.length?{collection:best.collection}:{})};
   }
   outcomeOverrides.set(id,{status:'partial',expectedCount,actualCount:best.titles.length,checks,code:'EXPECTED_COUNT_MISMATCH'});
   return {message:listOutput(best,expectedCount),outcome:currentReport(),
    ...(best.collection?.items.length===best.titles.length?{collection:best.collection}:{})};
  };
  return {...initial,correctOutcome};
 }
 let clarification:string|undefined;
 let clarificationCount=0;
 const clarifyTask=async(question:string)=>{
  if(!input.clarify||clarificationCount>=2)return false;
  clarificationCount++;
  const answer=await input.clarify(question);
  input.signal.throwIfAborted();
  if(!answer?.trim())return false;
  clarification=answer.trim().slice(0,300);
  return true;
 };
 let nextRecovery:AgentContext['recovery'], lastFailure:string|undefined, terminalCode:Diagnostic['code'];
 const recover=(action:Diagnostic['action'],stage:Diagnostic['stage'],code:NonNullable<Diagnostic['code']>,
   summary:string,retryable=true,error?:PlannerFailure)=>{
  const domain=stage==='observation'||code==='PAGE_NOT_READY'||code==='OBSERVATION_TRANSIENT'?'readiness':
   code==='TRANSIENT_INFERENCE'||code==='PLANNER_BUSY'?'provider':'validation';
  const bucket=(state.current?.id??state.phase)+':'+domain;
  nextRecovery=budget.try({stage,code,sideEffect:'none',retryable},bucket);
  state.status=nextRecovery?'recovering':'partial';
  emit({action,stage,code,verification:nextRecovery?'not_attempted':'stopped',sideEffect:'none',
   correlationId:error?.correlationId??correlationId,validationStage:error?.validationStage,validationRule:error?.validationRule});
  lastFailure=summary;terminalCode=code;
  if(nextRecovery){
   history.push({kind:action==='observe'||action==='list_items'||action==='mail_applications'?'plan':action,status:'stale',summary});
   input.progress('Rechecking the current step ('+nextRecovery.attempt+'/2)…');
  }
  return !!nextRecovery;
 };
 try{
 await input.stageObjectives?.(state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn})));
 for(let i=0;i<15&&actions<10;i++){
  input.signal.throwIfAborted();
  if(independentReadGate&&state.current&&state.current.id!==independentReadGate.nextId)
   return result('An earlier read is still unfinished. No later action was taken.','OUTCOME_UNVERIFIED');
  sequence++;correlationId=undefined;deterministic=true;
  const observeStarted=performance.now();
  let observation:AgentContext['observation'];
  try{
   observation=await input.observe();
   const requirement=state.active;
   if(input.ready&&(requirement==='send_prompt'&&draftPending||requirement==='draft'&&state.has('navigate'))){
    const initial=state.projection(observation,input.candidates(),input.provider==='cloud');
    if(initial.readiness==='waiting'){
     emit({action:'observe',stage:'observation',code:'PAGE_NOT_READY',verification:'not_attempted',eligibleControls:observation.elements.length});
     observation=await input.ready(requirement,observation);
     if(state.projection(observation,input.candidates(),input.provider==='cloud').readiness==='waiting'){
      emit({action:'observe',stage:'observation',code:'PAGE_NOT_READY',verification:'stopped',eligibleControls:observation.elements.length,sideEffect:'none'});
      return result(state.partial()??'The required page control did not become ready. No later action ran.','PAGE_NOT_READY');
     }
    }
   }
  }catch(error){
   input.signal.throwIfAborted();
   const classified=classifyBrowserPreflight(error);
   if(classified?.code==='OBSERVATION_TRANSIENT'){
    if(!recover('observe','observation',classified.code,classified.message))break;
    continue;
   }
   terminalCode=classified?.code??'EXECUTION_STOPPED';
   emit({action:'observe',stage:'observation',code:terminalCode,verification:'stopped',sideEffect:'none'});
   throw error;
  }
  input.signal.throwIfAborted();
  const activeBound=input.modelObjectives?.find(o=>o.id===state.current?.id);
  const references=activeBound?objectiveInputs(activeBound):[];
  const schedule=activeBound?outputs.scheduleInputs(activeBound.id,verifiedIds()):[];
  if(!schedule)return result('The required verified objective output is missing or stale. No dependent action ran.','OUTCOME_UNVERIFIED');
  const dependencyOutputs=schedule.map(row=>row.output);
  const validateScheduledInputs=async()=>{
   for(const {output,role} of schedule){
    if(output.outputKey==='collection'&&!input.validateResourceOutput)continue;
    if(!await input.validateResourceOutput?.(output,activeBound!.id,role))return false;
   }
   return true;
  };
  if(!await validateScheduledInputs())return result('The verified tab or page changed. No dependent action ran.','BROWSER_CONTEXT_CHANGED');
  const dependencyOutput=dependencyOutputs[0];
  const section=activeBound?.authority.kind==='search'?activeBound.authority.section:undefined;
  if(section&&!dependencyOutputs.some(row=>row.objectiveId===section.producer&&row.outputKey==='read_page'&&
    row.read.kind==='section_summary'&&!!row.read.topicKey&&
    (section.position===undefined||row.read.sectionPosition===section.position&&!!row.read.contentKey)))
   return result('The verified public section is unavailable. No related search was sent.','OUTCOME_UNVERIFIED');
  const collectionInput=dependencyOutputs.find(row=>row.outputKey==='collection');
  const pageInput=dependencyOutputs.find(row=>row.outputKey==='page'||row.outputKey==='read_page'||row.outputKey==='playback_page');
  if(collectionInput&&pageInput&&(collectionInput.collection.tabId!==pageInput.page.tabId||
   collectionInput.collection.documentId!==pageInput.page.documentId||collectionInput.collection.sourceKey!==pageInput.page.sourceKey))
   return result('The list does not belong to the verified source page. No item was opened.','BROWSER_CONTEXT_CHANGED');
  await input.focus?.(activeBound,state.current,dependencyOutput,dependencyOutputs,!!independentReadGate);
  if(input.modelObjectives&&state.active==='unverified_follow_up')return result(state.partial()!,'OUTCOME_UNVERIFIED');
  if(state.active==='open_link'&&activeBound?.authority.kind==='named_item'&&input.discoverMore){
   const reserve=discoveryScroll(activeBound.id,true);
   let catalogPage=false;
   const expansion=await input.discoverMore(observation,input.signal,(dispatch,kind)=>{
    if(kind==='catalog_page')catalogPage=true;
    return reserve(dispatch,kind);
   });
   input.signal.throwIfAborted();
   if(expansion==='verified')continue; // Observe and resolve the new item independently.
   if(expansion==='not_dispatched')return result('Catalog expansion was not run. No item was opened.','INVALID_TARGET');
   if(expansion==='uncertain')return result(catalogPage?
    'The catalog may have changed, but the next result set could not be verified. No item was opened and the action was not repeated.':
    'Load more may have run, but the result order could not be verified. It was not repeated and nothing was opened.','RECONCILIATION_REQUIRED');
  }
  const sectionCandidate=state.active==='summarize_page'&&!independentReadGate?await input.prepareSectionNavigation?.(observation,input.signal):undefined;
  input.signal.throwIfAborted();
  const allCandidates=input.candidates(),candidates=state.candidatesFor(allCandidates);
  if(sectionCandidate&&!candidates.some(c=>c.id===sectionCandidate))return result('The section destination is no longer available.','INVALID_TARGET');
  let projected=state.projection(observation,candidates,input.provider==='cloud');
  // A proposed tab action outside an existing graph must have its own trusted UI approval.
  const canReviewTab=!!input.reviewTabOperation&&!state.required.length&&!input.modelObjectives&&!observation.mailbox&&!draftPending&&!sent;
  if(canReviewTab&&!projected.availableActions.includes('tab'))projected={...projected,availableActions:[...projected.availableActions,'tab']};
  const taskState=sectionCandidate&&!projected.availableActions.includes('navigate')?{...projected,availableActions:[...projected.availableActions,'navigate' as const]}:projected;
  emit({action:'observe',stage:'observation',verification:'verified',eligibleControls:observation.elements.length,durationMs:elapsed(observeStarted)});
  if(state.active==='list_items'&&input.listOutcome){
   const objective=state.current!;
   const {expectedCount}=input.listOutcome;
   if(!Number.isInteger(expectedCount)||expectedCount<1||expectedCount>12)
    return result('The requested item count is outside the supported range.','OUTCOME_UNVERIFIED');
   if(observation.id===lastListObservationId)return result('The list read did not refresh the browser observation.','OBSERVATION_MISMATCH');
   lastListObservationId=observation.id;
   listReadAttempts++;
   const retryListRead=async(message:string)=>{
    if(!recover('list_items','observation','OBSERVATION_TRANSIENT',message))return false;
    await (input.pause??(ms=>new Promise<void>(resolve=>setTimeout(resolve,ms))))(250);
    return true;
   };
   const readSequence=sequence;
   let read:Awaited<ReturnType<ListVerification['verify']>>;
   try{read=await input.listOutcome.verify(observation,input.signal,discoveryScroll(objective.id))}
   catch(error){
    input.signal.throwIfAborted();
    if(uncertainScroll===objective.id)return result('The list may have scrolled, but the movement could not be verified. It was not repeated.','RECONCILIATION_REQUIRED');
    const classified=classifyBrowserPreflight(error);
    if(classified?.code==='OBSERVATION_TRANSIENT'&&await retryListRead(classified.message))continue;
    return result('The visible list could not be checked safely on this page.',classified?.code??'OUTCOME_UNVERIFIED');
   }
   input.signal.throwIfAborted();
   if(uncertainScroll===objective.id)return result('The list may have scrolled, but the movement could not be verified. It was not repeated.','RECONCILIATION_REQUIRED');
   if(!read){
    if(await retryListRead('The requested list has not been verified yet.'))continue;
    return result('I couldn’t verify one unambiguous list of visible items.','OUTCOME_UNVERIFIED');
   }
   if(read.observationId!==observation.id||!validListRead(read,expectedCount))
    return result('The list evidence did not match the browser observation.','OBSERVATION_MISMATCH');
   const actualCount=read.titles.length,match=actualCount===expectedCount;
   const requiredOutput=input.modelObjectives?.some(o=>objectiveInputs(o).some(ref=>ref.objectiveId===objective.id&&ref.outputKey==='collection'));
   if(match&&requiredOutput&&(!read.collection||read.collection.items.length!==actualCount))
    return result('The requested list has no verified collection identity for the next objective. No item was opened.','OUTCOME_UNVERIFIED');
   if(match&&requiredOutput&&read.collection){
    const collection=read.collection;
    const source=dependencyOutputs.find(row=>row.outputKey==='page'||row.outputKey==='playback_page'||row.outputKey==='read_page');
    if(source&&
     (source.page.tabId!==collection.tabId||source.page.documentId!==collection.documentId||
      source.page.sourceKey!==collection.sourceKey))
     return result('The list evidence did not match the verified source document. No item was opened.','BROWSER_CONTEXT_CHANGED');
    if(collection.items.some((item,index)=>item.position!==undefined&&item.position!==rankAt(read,index)))
     return result('The list evidence did not match the observed item ranks. No item was opened.','OBSERVATION_MISMATCH');
   }
   if(!match&&await retryListRead('The visible list is shorter than requested. Checking the current page again.'))continue;
   const code=match?undefined:'EXPECTED_COUNT_MISMATCH' as const;
   const evidence={kind:'read' as const,revision:1,attempt:listReadAttempts,observationId:observation.id};
   outcomeOverrides.set(objective.id,{status:match?'verified':actualCount?'partial':'failed',expectedCount,actualCount,code,
    checks:listReadAttempts,...(match?{evidence}:{})});
   emit({action:'list_items',stage:'verification',objectiveId:objective.id,requirementId:'result_count_matches',
    verification:match?'verified':'stopped',code,outcomeAttempt:listReadAttempts,requestedCount:expectedCount,observedItemCount:actualCount,sideEffect:'none'});
   if(match){
    if(sequence!==readSequence)sequence++;
    await journalRead('list_items',objective.id);
    const receipt=state.verify('list_items',observation.id,sequence,undefined,false,true);
    if(requiredOutput&&read.collection)outputs.publish({taskId:outputTaskId,objectiveId:objective.id,revision:outputs.revision(objective.id)??1,
     actionId:sequence,observationId:observation.id,outputKey:'collection',collection:read.collection},verifiedIds());
    await input.checkpoint({history,inFlight:false,receipt:{actionId:sequence,kind:'list_items',objectiveId:receipt.objectiveId,read:true}});
   }
   const message=listOutput(read,expectedCount);
   displayList={message,...(read.collection?.items.length===actualCount?{collection:read.collection}:{})};
   if(!code&&input.modelObjectives&&state.current)continue;
   return code?offerListCorrection(objective.id,read,expectedCount,message):result(message);
  }
  if((state.active==='summarize_page'&&!sectionCandidate)||state.active==='compare_repositories'){
   if(!input.summarizePage)return result(state.partial()!,'OUTCOME_UNVERIFIED');
   const objective=state.current!;
   const readSequence=sequence;
   let summary:string|undefined;
   try{summary=await input.summarizePage(observation,input.signal,discoveryScroll(objective.id))}
   catch(error){if(uncertainScroll!==objective.id||input.signal.aborted)throw error}
   input.signal.throwIfAborted();
   if(uncertainScroll===objective.id)return result('The page may have scrolled, but the movement could not be verified. It was not repeated.','RECONCILIATION_REQUIRED');
   if(!summary){
    const message=input.summaryFailureMessage?.()??'I couldn’t summarize the verified page with an available private model. No page text was sent to the cloud.';
    const independent=input.modelObjectives?.find(step=>step.independentReadAfter===objective.id);
    if(independent&&activeBound&&references.length===1&&references[0].outputKey==='page'&&
       independentOnPage(independent,references[0].objectiveId,references[0].revision)&&sequence===readSequence&&
       !history.some(step=>step.kind==='navigate'&&step.status==='verified'&&state.receipts.some(r=>r.kind==='navigate'&&r.objectiveId===objective.id))&&
       state.deferReadForIndependentWork(objective.id,independent.id)){
     independentReadGate={nextId:independent.id,pageProducer:references[0].objectiveId,pageRevision:references[0].revision};
     outcomeOverrides.set(objective.id,{status:'failed',code:'OUTCOME_UNVERIFIED'});
     displayList={message:displayList?displayList.message+'\n\n'+message:message,collection:displayList?.collection};
     continue;
    }
    return objective.requirement==='summarize_page'?offerSummaryCorrection(objective.id,observation.id,message):result(message,'OUTCOME_UNVERIFIED');
   }
   const requiresTypedRead=input.modelObjectives?.some(o=>objectiveInputs(o).some(ref=>ref.objectiveId===objective.id&&ref.outputKey==='read_page'));
   const readCandidate=requiresTypedRead?await input.captureResourceOutput?.('read_page',undefined,observation.id):undefined;
   input.signal.throwIfAborted();
   const captured=BrowserResourceOutput.safeParse(readCandidate);
   const typedRead=captured.success&&captured.data.outputKey==='read_page'?captured.data:undefined;
   if(readCandidate!==undefined&&(!typedRead||!activeBound||!matchesReadOutputCriteria(activeBound,typedRead.read)))
    return result('The read evidence did not match the requested kind or quantity. No dependent action ran.','OUTCOME_UNVERIFIED');
   if(typedRead&&activeBound&&requiresSameReadSource(activeBound)&&dependencyOutputs.some(source=>
    source.outputKey!=='tab'&&source.outputKey!=='collection'&&!sameReadSource(source.page,typedRead.page)))
    return result('The read evidence did not match its verified source document. No dependent action ran.','BROWSER_CONTEXT_CHANGED');
   if(sequence!==readSequence)sequence++;
   await journalRead('page_summary',objective.id);
   const receipt=state.verify('page_summary',observation.id,sequence,undefined,false,true);
   if(typedRead)outputs.publish({...typedRead,taskId:outputTaskId,objectiveId:objective.id,revision:outputs.revision(objective.id)??1,actionId:sequence,observationId:observation.id},verifiedIds());
   await input.checkpoint({history,inFlight:false,receipt:{actionId:sequence,kind:'page_summary',objectiveId:receipt.objectiveId,read:true}});
   if(requiresTypedRead&&!typedRead)return result(summary+'\n\nThe read could not be bound to the same document. No later action ran.','BROWSER_CONTEXT_CHANGED');
   if(!state.current)return result(summary);
   if(state.current.id===objective.id)return result(summary,'OUTCOME_UNVERIFIED');
   if(independentReadGate){
    const next=input.modelObjectives?.find(step=>step.id===state.current?.id);
    independentReadGate.nextId=next?.independentReadAfter===objective.id&&
     independentOnPage(next,independentReadGate.pageProducer,independentReadGate.pageRevision)?next.id:undefined;
   }
   // A summary is an observable output; do not lose it if more actions follow.
   displayList={message:displayList?displayList.message+'\n\n'+summary:summary,collection:displayList?.collection};
   continue;
  }
  if(state.active==='mail_applications'&&input.mailApplications){
   deterministic=true;
   const objectiveId=state.current!.id;
   let mail,uncertainPage=false,advances=0,nativeSearch=false;
   const advance=async(dispatch:()=>Promise<MailPageDispatch>,operation:MailDispatchKind='mail_page_advance'):Promise<MailPageDispatch>=>{
    if(!input.journal||!input.taskId||uncertainPage||(operation==='mail_native_search'?nativeSearch:advances>=2))return 'not_dispatched';
    input.signal.throwIfAborted();
    if(operation==='mail_native_search')nativeSearch=true;else advances++;
    const event={taskId:input.taskId,actionId:++sequence,objectiveId,operation,
     objectives:state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}))};
    await input.journal({...event,phase:'dispatching'});
    emit({action:'mail_applications',stage:'execution',dispatchState:'dispatching',verification:'not_attempted'});
    let phase:MailPageDispatch='not_dispatched';
    try{
     await input.checkpoint({history,inFlight:true});
     input.signal.throwIfAborted();
     phase='uncertain'; // after calling the dispatcher, an exception cannot prove no click
     phase=await dispatch();
    }finally{
     uncertainPage=phase==='uncertain';
     try{await input.journal({...event,phase})}
     catch(error){uncertainPage=phase!=='not_dispatched';throw error}
     await input.checkpoint({history,inFlight:uncertainPage});
     emit({action:'mail_applications',stage:'execution',dispatchState:phase,sideEffect:phase==='verified'?'confirmed':phase==='uncertain'?'possible':'none',
      verification:phase==='verified'?'verified':phase==='uncertain'?'uncertain':'stopped'});
    }
    return phase;
   };
   try{mail=await input.mailApplications(input.signal,advance)}
   catch(error){
    input.signal.throwIfAborted();
    const code=classifyBrowserPreflight(error)?.code??'OUTCOME_UNVERIFIED';
    if(code==='OBSERVATION_TRANSIENT'&&recover('mail_applications','observation',code,'Rechecking the Gmail list.'))continue;
    mail={message:'The Gmail list could not be verified safely.',complete:false,verified:false};
   }
   input.signal.throwIfAborted();
   if(uncertainPage){
    outcomeOverrides.set(objectiveId,{status:'uncertain',code:'RECONCILIATION_REQUIRED',retryEligible:undefined});
    return {...result(mail.message+' The Gmail page change could not be verified and was not repeated.','RECONCILIATION_REQUIRED'),private:true};
   }
   if(mail.complete){
    sequence++;
    await journalRead('mail_applications',objectiveId);
    state.verify('mail_applications',observation.id,sequence,undefined,false,true);
    await input.checkpoint({history,inFlight:false,receipt:{actionId:sequence,kind:'mail_applications',objectiveId,read:true}});
   }else outcomeOverrides.set(objectiveId,{status:mail.verified?'partial':'failed',code:'OUTCOME_UNVERIFIED'});
   emit({action:'mail_applications',stage:'verification',verification:mail.complete?'verified':'stopped',sideEffect:'none',
    code:mail.complete?undefined:'OUTCOME_UNVERIFIED'});
   return {...result((state.has('navigate')?'Gmail opened. ':'')+mail.message,mail.complete?undefined:'OUTCOME_UNVERIFIED'),private:true,visibleReview:mail.visibleReview};
  }
  let decision:AgentDecision,inferenceReason:InferenceReason|undefined;
  const plannerStarted=performance.now();
  try{
   const context={goal:input.goal,observation,candidates,history:history.slice(-6),previous:input.previous,draftPending,recovery:nextRecovery,taskState,...(clarification?{clarification}:{})};
   const nextTab=approvedTabSteps[state.receipts.filter(r=>r.kind==='tab').length];
   const authority=activeBound?.authority;
   const search=authority?.kind==='search'?authority:!input.modelObjectives?.length?input.authorizedSearch:undefined;
   const schedule=await tools.schedule({context,objective:activeBound,requirement:state.active,
    sectionCandidate,tab:nextTab,search,composer:input.composer?.(activeBound),localDecision:()=>input.deterministicPlan?.(context)});
   deterministic=schedule.kind!=='needs_semantic_inference';
   if(schedule.kind==='blocked'){
    emit({action:'plan',stage:'authorization',verification:'stopped',code:'ACTION_UNAVAILABLE',sideEffect:'none'});
    return result(input.contextualFailure?.()?.message??schedule.message,'ACTION_UNAVAILABLE');
   }
   if(schedule.kind==='needs_observation'){
    if(!recover('observe','observation','PAGE_NOT_READY',schedule.message))return result(schedule.message,'PAGE_NOT_READY');
    await (input.pause??(ms=>new Promise<void>(resolve=>setTimeout(resolve,ms))))(250);
    continue;
   }
   if(schedule.kind==='ready'){deterministicDecisions++;decision=schedule.decision}
   else{providerDecisions++;inferenceReason=schedule.reason;decision=await input.decide(context,input.signal,inferenceReason)}
  }
  catch(error){
   input.signal.throwIfAborted();
   if(sent)return result('Prompt submission verified. No further action ran.');
   if(!(error instanceof InvalidAgentDecision)&&!(error instanceof PlannerFailure)){
    terminalCode=classifyBrowserPreflight(error)?.code??'EXECUTION_STOPPED';
    emit({action:'plan',stage:'planning',code:terminalCode,verification:'stopped',sideEffect:'none'});
    if(terminalCode==='PRIVATE_PROCESSING_UNAVAILABLE')return result((state.has('navigate')?'The website opened. ':'')+(error as Error).message,terminalCode);
    throw error;
   }
   const failure=error instanceof PlannerFailure?error:new PlannerFailure('INVALID_DECISION',true,error.message);
   if(!recover('plan',failure.code==='INVALID_DECISION'?'validation':'planning',failure.recoveryCode??failure.code,failure.message,failure.retryable,failure))break;
   if(failure.code!=='INVALID_DECISION')await (input.pause??(ms=>new Promise<void>(resolve=>setTimeout(resolve,ms))))(nextRecovery!.attempt*220);
   continue;
  }
  input.signal.throwIfAborted();
  correlationId=deterministic?undefined:input.correlation?.();
  const itemAuthority=input.modelObjectives?.find(o=>o.id===state.current?.id)?.authority;
   emit({action:decision.kind,stage:'planning',verification:'not_attempted',correlationId,inferenceReason,planningMode:deterministic?'deterministic':input.actualProvider?.()??input.provider??'on-device',
    candidateCount:candidates.length,durationMs:Math.round(performance.now()-plannerStarted),observedItemCount:observation.items?.length,requestedPosition:itemAuthority?.kind==='item'?itemAuthority.position:input.authorizedSearch?.result?.position});
  if(sent&&decision.kind!=='finish'&&decision.kind!=='wait')return result('Prompt submission verified. No further action ran.');
  if(decision.kind==='ask'){
   if(/\?\s*$/.test(decision.message)&&!/^\s*(?:(?:please|can you|could you|would you)\s+)*(?:write|draft|compose|generate|create|tell me|explain|summari[sz]e)\b/i.test(decision.message)){
    if(await clarifyTask(decision.message))continue;
    state.complete('partial');
    emit({action:'ask',stage:'completion',verification:'stopped',terminalReason:'partial',durationMs:elapsed(startedAt)});
    const objective=state.current;
    if(objective)outcomeOverrides.set(objective.id,{status:'needs_clarification'});
    return {kind:'question' as const,message:decision.message,...(objective?{outcome:currentReport()}:{})};
   }
   if(!recover('ask','validation','INVALID_TARGET','That is not a question for the user. Draft the intended prompt or report what is unsupported.'))break;
   continue;
  }
  if(decision.kind==='finish'){
   if(decision.status==='answer'){
    if(!state.current&&!state.receipts.length&&!draftPending&&!sent&&decision.message.length<=300)
     return result(decision.message);
    return result(state.partial()??'I couldn’t verify the requested work.','OUTCOME_UNVERIFIED');
   }
   if(lastDraftStale)
    return result('The editable field changed. No text was entered into the replacement.','STALE_TARGET');
   const partial=state.partial();
   if(state.active==='unverified_follow_up'){
    const summary=(state.has('navigate')||state.has('search')||state.has('youtube_search'))&&observation.text?.length&&decision.status==='done'?
      '\n\nUnverified page summary: '+decision.message:'';
    return result(partial!+summary,'OUTCOME_UNVERIFIED');
   }
   if(partial){
    const referenceFailure=input.contextualAction||itemAuthority?.kind==='named_item'||itemAuthority?.kind==='item'?input.contextualFailure?.():undefined;
    if(referenceFailure)return result(referenceFailure.message,referenceFailure.code);
    if(decision.status==='partial')return result(partial,'PREMATURE_FINISH');
    if(!recover('finish','validation','PREMATURE_FINISH',partial+' Continue the unfinished objective, or report a partial result.'))return result(partial,'PREMATURE_FINISH');
    continue;
   }
   if(sent&&state.required.includes('send_prompt'))return result('Prompt submission verified. Check the AI tab for its response.');
   const hasEvidence=state.receipts.some(r=>r.kind!=='wait'&&r.kind!=='resolve'&&r.kind!=='resolve_site'&&r.kind!=='resolve_item')||!!observation.text?.length;
   return result(!hasEvidence?'No browser action or page evidence was verified. '+decision.message:
    draftPending?'Draft verified, not sent. '+(decision.status==='partial'?decision.message:''):decision.status==='partial'?'Partially completed: '+decision.message:decision.message,
    !hasEvidence?'OUTCOME_UNVERIFIED':decision.status==='partial'?'PREMATURE_FINISH':undefined);
  }
  const kind=decision.kind;
  if(kind==='scroll'&&input.ordinalDiscovery&&(state.active==='open_link'||state.active==='play_media')&&!deterministic)
   return result('Only bounded local discovery may scroll for the requested item. Nothing was opened.','POLICY_BLOCKED');
  const tabStep=state.receipts.filter(r=>r.kind==='tab').length;
  if(kind==='tab'&&canReviewTab){
   if(tabStep>=8||!await input.reviewTabOperation!(decision.operation))return result('Tab action canceled. No further steps ran.','POLICY_BLOCKED');
   input.signal.throwIfAborted();
   approvedTabSteps.push(decision.operation);
  }else if(kind==='tab'&&(state.active!=='tab'||approvedTabSteps[tabStep]!==decision.operation)){
   const code=approvedTabSteps.length&&tabStep>=approvedTabSteps.length?'OBJECTIVE_ALREADY_COMPLETE':'ACTION_UNAVAILABLE';
   if(!recover(kind,'validation',code,'That tab operation is not the next authorized operation. No extra tab action was taken.'))break;
   continue;
  }
  const repeatableKey=kind==='navigate'?'navigate:'+decision.candidate:kind==='resolve'||kind==='resolve_site'?'resolve:'+decision.name.normalize('NFKC').trim().toLowerCase():undefined;
  const dup=repeatableKey&&performed.has(repeatableKey)||state.navigationComplete&&
   (kind==='navigate'||kind==='resolve_site'||kind==='resolve')&&!(decision.kind==='navigate'&&decision.candidate===sectionCandidate&&deterministic);
  if(dup){
   if(!recover(kind,'validation','OBJECTIVE_ALREADY_COMPLETE','The destination is already verified. Continue on the current page instead of reopening it.'))break;
   continue;
  }
  if(kind==='navigate'&&!candidates.some(x=>x.id===decision.candidate)){
   if(!recover(kind,'validation','INVALID_TARGET','The proposed website did not match a verified candidate.'))break;
   continue;
  }
  if('observation' in decision&&decision.observation!==observation.id){
   if(!recover(kind,'validation','OBSERVATION_MISMATCH','Choose a target from the fresh observation.'))break;
   continue;
  }
  if('element' in decision){
   const target=observation.elements.find(x=>x.id===decision.element);
   if(!target){
    if(!recover(kind,'validation','INVALID_ELEMENT_REFERENCE','The target is missing from the current observation.'))break;
    continue;
   }
   if(target.kind!==({draft:'editable',send_prompt:'button',play_media:'link',select_option:'select',open_link:'link',expand:'disclosure'} as const)[decision.kind]){
    if(!recover(kind,'validation','WRONG_ELEMENT_KIND','Choose a control with the required capability.'))break;
    continue;
   }
   if(kind==='draft'&&(state.required.includes('send_prompt')?target.purpose!=='composer':target.purpose!=='composer'&&target.purpose!=='text')||
      kind==='send_prompt'&&target.purpose!=='send'||
      kind==='play_media'&&target.purpose!=='video_result'){
    if(!recover(kind,'validation','WRONG_TARGET_PURPOSE','Choose a control with the required purpose.'))break;
    continue;
   }
  }
  if(!taskState.availableActions.includes(kind)){
   if(!recover(kind,'validation','ACTION_UNAVAILABLE','That action is unavailable for the current objective and browser state.'))break;
   continue;
  }
  let invocation:ReturnType<ExecutableToolRegistry['prepare']>;
  try{invocation=tools.prepare(decision,taskState.availableActions)}
  catch{
   if(!recover(kind,'validation','INVALID_TARGET','The registered tool arguments were invalid or unavailable. No action ran.'))break;
   continue;
  }
  actions++;
  state.status='running';
  input.progress('Working on step '+actions+': '+kind.replace('_',' '));
  await input.checkpoint({history,inFlight:true});
  const playbackPrerequisite=decision.kind==='play_media'&&input.preparePlayback;
  if(playbackPrerequisite&&!state.objectives.length)
   state.objectives.push({id:'o1',requirement:'play_media',dependsOn:[],status:'in_progress'});
  const objectiveId=state.current?.id;
  const zoomPrerequisite=decision.kind==='tab'&&decision.operation.startsWith('zoom_')&&input.prepareZoom;
  let transitionedToPlayer=false;
  if(playbackPrerequisite||zoomPrerequisite){
   const setupJournal=input.journal,taskId=input.taskId;
   let reserved=false;
   const dispatchPrerequisite=async(effect:()=>Promise<AuxiliaryDispatch>):Promise<AuxiliaryDispatch>=>{
    if(!setupJournal||!taskId||!objectiveId||reserved||!await validateScheduledInputs())return 'not_dispatched';
    input.signal.throwIfAborted();
    reserved=true;
    const event={taskId,actionId:sequence,objectiveId,operation:playbackPrerequisite?MEDIA_NAVIGATION_OPERATION:ZOOM_SETTINGS_OPERATION,
     objectives:state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}))};
    await setupJournal({...event,phase:'dispatching'});
    emit({action:kind,stage:'execution',verification:'not_attempted',dispatchState:'dispatching',objectiveId},'deterministic');
    let phase:AuxiliaryDispatch='not_dispatched';
    const started=performance.now();
    try{if(!input.signal.aborted){phase='uncertain';phase=await effect()}}
    finally{
     await setupJournal({...event,phase});
     emit({action:kind,stage:'execution',objectiveId,dispatchState:phase,durationMs:elapsed(started),
      verification:phase==='verified'?'verified':phase==='uncertain'?'uncertain':'stopped',
      sideEffect:phase==='verified'?'confirmed':phase==='uncertain'?'possible':'none'},'deterministic');
     sequence++;
    }
    transitionedToPlayer=!!playbackPrerequisite&&phase==='verified';
    return phase;
   };
   const setup=decision.kind==='play_media'?await input.preparePlayback!(decision,dispatchPrerequisite):
    await input.prepareZoom!(decision as Extract<AgentDecision,{kind:'tab'}>,dispatchPrerequisite);
   if(setup){
    await input.checkpoint({history,inFlight:setup.status==='uncertain'});
    return result(setup.summary,setup.status==='uncertain'?'UNVERIFIED':'POLICY_BLOCKED');
   }
  }
  const actionId=sequence;
  const operation=decision.kind==='navigate'&&deterministic&&decision.candidate===sectionCandidate?SECTION_LINK_OPERATION:kind;
  const journalScope=input.journal&&input.taskId?{taskId:input.taskId,actionId,operation,objectiveId,objectives:
   state.objectives.map(({id,requirement,dependsOn})=>({id,requirement,dependsOn}))}:undefined;
  let dispatchStarted:number|undefined;
  const journalPhase=async(phase:JournalEvent['phase'],objectiveVerified?:true)=>{
   if(journalScope)await input.journal?.({...journalScope,phase,objectiveVerified});
   if(phase==='verified'||phase==='not_dispatched'||phase==='uncertain')emit({action:kind,stage:'execution',objectiveId,dispatchState:phase,verification:phase==='verified'?'verified':phase==='not_dispatched'?'stopped':'uncertain',
    ...(dispatchStarted===undefined?{}:{durationMs:elapsed(dispatchStarted)}),
    sideEffect:phase==='uncertain'?'possible':phase==='not_dispatched'?'none':
     ['resolve_item','mail_find','mail_preview','wait'].includes(kind)?'none':undefined});
  };
  if(!transitionedToPlayer&&!await validateScheduledInputs()){
   await input.checkpoint({history,inFlight:false});
   return result('The verified tab or page changed before dispatch. No dependent action ran.','BROWSER_CONTEXT_CHANGED');
  }
  input.signal.throwIfAborted();
  await journalPhase('dispatching');
  emit({action:kind,stage:'execution',verification:'not_attempted',dispatchState:'dispatching',objectiveId});
  if(input.signal.aborted){await journalPhase('not_dispatched');input.signal.throwIfAborted()}
  // Reserving the attempt may yield to browser changes or revoked access.
  // Nothing reached the handler yet: settle a failed recheck as no dispatch.
  if(schedule.length&&!transitionedToPlayer){
   let current=false;
   try{current=await validateScheduledInputs()}catch{/* Invalid input never reaches the executor. */}
   if(!current||input.signal.aborted){
    await journalPhase('not_dispatched');
    await input.checkpoint({history,inFlight:false});
    input.signal.throwIfAborted();
    return result('The verified resource changed while reserving the browser action. No dependent action ran.','BROWSER_CONTEXT_CHANGED');
   }
  }
  let outcome:Outcome;
  dispatchStarted=performance.now();
  try{outcome=await invocation.execute()}
  catch(error){
   if(input.signal.aborted){
    await journalPhase(error instanceof BrowserPreflightFailure?'not_dispatched':'uncertain');
    await input.checkpoint({history,inFlight:!(error instanceof BrowserPreflightFailure)});
    input.signal.throwIfAborted();
   }
   if(error instanceof BrowserPreflightFailure){
    await journalPhase('not_dispatched');
    await input.checkpoint({history,inFlight:false});
    if(error.code==='OBSERVATION_TRANSIENT'){
     if(!recover(kind,'execution',error.code,error.message))break;
     continue;
    }
    emit({action:kind,stage:'authorization',code:error.code,verification:'stopped',sideEffect:'none',correlationId});
    return result(error.message,error.code);
   }
   await journalPhase('uncertain');
   terminalCode='UNVERIFIED';
   emit({action:kind,stage:'execution',code:terminalCode,verification:'uncertain',sideEffect:'possible',correlationId});
   throw error;
  }
  if(outcome.status==='stale'){
   await journalPhase('not_dispatched');
   if(kind==='draft')lastDraftStale=true;
   await input.checkpoint({history,inFlight:false});
   if(!recover(kind,'execution',outcome.code??'STALE_TARGET',outcome.summary))break;
   continue;
  }
  if(outcome.status==='verified'&&decision.kind==='tab'&&decision.operation==='new'&&
    (!Number.isInteger(outcome.browserTabId)||state.receipts.some(r=>r.browserTabId===outcome.browserTabId)))
   outcome={status:'uncertain',summary:'A distinct new tab could not be verified. The operation was not repeated.'};
  const verified=outcome.status==='verified';
  if(verified&&(kind===input.contextualAction||state.active===kind&&(kind==='open_link'||kind==='play_media'))&&!outcome.contextualTargetVerified){
   await journalPhase('uncertain');
   if(state.current)outcomeOverrides.set(state.current.id,{status:'uncertain',code:'OUTCOME_UNVERIFIED'});
   emit({action:kind,stage:'verification',verification:'uncertain',code:'OUTCOME_UNVERIFIED',sideEffect:'possible',correlationId});
   await input.checkpoint({history,inFlight:true});
   return result('The browser action did not verify the originally listed item. It was not repeated.','OUTCOME_UNVERIFIED');
  }
  if(verified&&outcome.handoff){
   // The reviewed workflow was handed off, not verified as a browser outcome.
   // Never credit an objective or unlock a dependent tool on the handoff acknowledgment.
   await journalPhase('verified');
   await input.checkpoint({history,inFlight:false});
   state.complete('partial');
   emit({action:kind,stage:'completion',verification:'stopped',terminalReason:'partial',durationMs:elapsed(startedAt)});
   return {kind:'handoff' as const};
  }
  emit({action:kind,stage:verified||outcome.status==='uncertain'?'verification':'authorization',
   code:outcome.code??(outcome.status==='uncertain'?'UNVERIFIED':outcome.status==='blocked'?'POLICY_BLOCKED':undefined),
   verification:verified?'verified':outcome.status==='uncertain'?'uncertain':'stopped',sideEffect:verified?'confirmed':outcome.status==='uncertain'?'possible':'none',correlationId});
  if(!verified){
   await journalPhase(outcome.status==='uncertain'?'uncertain':'not_dispatched');
   await input.checkpoint({history,inFlight:outcome.status==='uncertain'});
   if(outcome.status==='blocked'&&outcome.question){
    if(await clarifyTask(outcome.question))continue;
    state.complete('partial');
    return {kind:'question' as const,message:outcome.question};
   }
   if(kind==='send_prompt'&&outcome.status==='uncertain')return reconcileSend(outcome.summary,observation.id);
   if(decision.kind==='navigate'&&outcome.status==='blocked'&&outcome.code==='NAVIGATION_NOT_DISPATCHED')
    return offerNavigationCorrection(outcome,decision.candidate);
   return result(outcome.summary,outcome.code??(outcome.status==='uncertain'?'UNVERIFIED':'POLICY_BLOCKED'));
  }
  const receipt=state.verify(kind,observation.id,sequence,decision.kind==='navigate'?decision.candidate:undefined,outcome.contextualTargetVerified===true,false,outcome.browserTabId);
  await journalPhase('verified',objectiveId&&state.objectives.find(o=>o.id===objectiveId)?.status==='verified'?true:undefined);
  history.push({kind,status:'verified',summary:outcome.summary});
  await input.checkpoint({history,inFlight:false,receipt:{actionId:sequence,kind,objectiveId:receipt.objectiveId}});
  const outputKey=input.modelObjectives?.flatMap(objectiveInputs).find(ref=>ref.objectiveId===objectiveId)?.outputKey;
  if(objectiveId&&verifiedIds().has(objectiveId)&&outputKey&&outputKey!=='collection'){
   const captured=BrowserResourceOutput.safeParse(await input.captureResourceOutput?.(outputKey,outcome.browserTabId));
   if(!captured.success||captured.data.outputKey!==outputKey)return result('The action was verified, but its resource could not be bound. No dependent action ran.','OUTCOME_UNVERIFIED');
   if(captured.data.outputKey==='page'&&!matchesAllocatedTab(captured.data.page,dependencyOutputs))
    return result('The action was verified, but its page did not belong to the allocated tab. No dependent action ran.','BROWSER_CONTEXT_CHANGED');
   outputs.publish({...captured.data,taskId:outputTaskId,objectiveId,revision:outputs.revision(objectiveId)??1,actionId:sequence,observationId:observation.id},verifiedIds());
  }
  if(kind==='send_prompt'&&input.verifyPromptResponse)return await verifyAfterSend(receipt);
  input.signal.throwIfAborted();
  nextRecovery=undefined;
  lastFailure=undefined;terminalCode=undefined;
  if(repeatableKey)performed.add(repeatableKey);
  if(outcome.question||outcome.mailQuestion){
   state.complete('partial');
   emit({action:kind,stage:'completion',verification:'stopped',terminalReason:'partial',durationMs:elapsed(startedAt)});
   return outcome.mailQuestion?{kind:'question' as const,message:outcome.summary,...outcome.mailQuestion}:{kind:'question' as const,message:outcome.question!};
  }
  if(kind==='tab')emit({action:'tab',stage:'verification',verification:'verified',objectiveId:receipt.objectiveId,
   requestedCount:approvedTabSteps.length,verifiedCount:tabStep+1});
  if(!state.current&&kind==='tab'&&!canReviewTab){
   const count=approvedTabSteps.length;
   return result(decision.operation==='new'&&approvedTabSteps.every(op=>op==='new')&&count>1?
    'Opened '+count+' new tabs':outcome.summary);
  }
  if(!state.current&&input.modelObjectives)return result(kind==='draft'?'Draft verified, not sent.':outcome.summary);
  if(!state.current&&kind==='draft'&&input.composer?.(activeBound)?.literal!==undefined)
   return result('Draft verified, not sent.');
  if(!state.current&&input.authorizedSearch&&(kind==='search'||kind==='youtube_search'||kind==='open_link'||kind==='play_media'))return result(outcome.summary);
  if(!state.current&&input.standaloneNavigation)
   return result('Opened the verified website in '+(input.navigationPlacement==='current'?'this tab.':'a new tab.'));
  if(outcome.finalResult!==undefined&&(!input.modelObjectives||!state.current))return result(outcome.finalResult);
  if(outcome.privateResult!==undefined)return {...result(outcome.privateResult,state.current?'OUTCOME_UNVERIFIED':undefined),private:true as const};
  if(kind==='draft'){draftPending=true;lastDraftStale=false}
  if(kind==='send_prompt'){
   draftPending=false;sent=true;
   if(state.required.includes('send_prompt'))return result('Prompt submission verified. Check the AI tab for its response.');
  }
 }}catch(error){
  state.complete(input.signal.aborted?'cancelled':'blocked');
  if(input.signal.aborted)emit({action:'finish',stage:'completion',code:input.signal.reason==='timeout'?'BUDGET_EXHAUSTED':'TASK_CANCELLED',verification:'stopped',terminalReason:'cancelled',durationMs:elapsed(startedAt)});
  else emit({action:'finish',stage:'completion',code:terminalCode??'EXECUTION_STOPPED',verification:terminalCode==='UNVERIFIED'?'uncertain':'stopped',terminalReason:terminalCode==='UNVERIFIED'?'uncertain':'blocked',durationMs:elapsed(startedAt)});
  throw error;
 }
 const partial=state.partial();
 return result(lastFailure?(draftPending?'Draft verified, not sent. ':state.has('navigate')?'The site is open. ':'')+lastFailure+' No later action ran.':
  partial??(draftPending?'Draft verified, not sent. No later steps ran.':'Reached the browser task limit or could not verify the next action. No later steps ran.'),terminalCode??'BUDGET_EXHAUSTED');
}
