import type {AgentContext,AgentDecision} from '@browser-assistant/shared';

import {PlannerFailure,type Diagnostic,type PlannerProvider} from './diagnostics';
import type {ChatNote} from '../working-chat';

export class InvalidAgentDecision extends Error {}
type Action=Exclude<AgentDecision,{kind:'ask'|'finish'}>;
type Outcome={code?:Diagnostic['code'];status:'verified'|'stale'|'uncertain'|'blocked';summary:string;privateResult?:string;finalResult?:string;handoff?:true;question?:string;mailQuestion?:{page:NonNullable<ChatNote['page']>;mail:NonNullable<ChatNote['mail']>}};
type Input={
 signal:AbortSignal;goal:string;previous?:string;
 observe():Promise<AgentContext['observation']>;
 candidates():AgentContext['candidates'];
 decide(context:AgentContext,signal:AbortSignal):Promise<AgentDecision>;
 tools:{[K in Action['kind']]:(decision:Extract<Action,{kind:K}>)=>Promise<Outcome>};
 progress(message:string):void;
 provider?:PlannerProvider;
 diagnostic?(event:Diagnostic):void;
 correlation?():string|undefined;
 pause?(ms:number):Promise<void>;
 checkpoint(record:{history:AgentContext['history'];inFlight:boolean}):Promise<void>;
};
export type AgentRunResult=
 |{kind:'handoff';message?:never}
 |{kind:'result';message:string;private?:true}
 |{kind:'question';message:string;mail?:NonNullable<ChatNote['mail']>;page?:NonNullable<ChatNote['page']>};
export async function runBrowserAgent(input:Input):Promise<AgentRunResult>{
 const history:AgentContext['history']=[];
 const performed=new Set<string>();
 const emit=(event:Omit<Diagnostic,'provider'|'recovery'>)=>input.diagnostic?.({provider:input.provider??'on-device',recovery,...event});
 let stale=0,recovery=0,plannerFailures=0,draftPending=false,sent=false,actions=0;
 let lastFailure:string|undefined;
 let nextRecovery:AgentContext['recovery'];
 for(let i=0;i<13&&actions<10;i++){
  input.signal.throwIfAborted();
  let observation:AgentContext['observation'];
  try{observation=await input.observe()}
  catch(error){
   if(!input.signal.aborted)emit({action:'observe',stage:'observation',code:'EXECUTION_STOPPED',verification:'stopped'});
   throw error;
  }
  input.signal.throwIfAborted();
  let decision:AgentDecision;
  try{decision=await input.decide({goal:input.goal,observation,candidates:input.candidates(),history:history.slice(-6),previous:input.previous,draftPending,recovery:nextRecovery},input.signal)}
  catch(error){
   input.signal.throwIfAborted();
   if(sent)return {kind:'result' as const,message:'Prompt submission verified. No further action ran.'};
   if(!(error instanceof InvalidAgentDecision)&&!(error instanceof PlannerFailure)){
    emit({action:'plan',stage:'planning',code:'EXECUTION_STOPPED',verification:'stopped'});
    throw error;
   }
   const failure=error instanceof PlannerFailure?error:new PlannerFailure('INVALID_DECISION',true,error.message);
   const willRetry=failure.retryable&&plannerFailures<2;
   if(willRetry){
    plannerFailures++;recovery++;
    if(failure.code==='INVALID_DECISION'||failure.code==='TRANSIENT_INFERENCE'||failure.code==='PLANNER_BUSY')
     nextRecovery={code:failure.code,attempt:plannerFailures};
   }
   emit({action:'plan',stage:failure.code==='INVALID_DECISION'?'validation':'planning',code:failure.code,
    verification:willRetry?'not_attempted':'stopped',correlationId:failure.correlationId,validationStage:failure.validationStage,validationRule:failure.validationRule});
   lastFailure=failure.message;
   if(!willRetry)break;
   history.push({kind:'plan',status:'stale',summary:'Planning failed before any browser action. Continue from the last verified step with the fresh observation; never repeat completed actions.'});
   input.progress('Rechecking the current step ('+plannerFailures+'/2)…');
   if(failure.code!=='INVALID_DECISION')await (input.pause??(ms=>new Promise<void>(resolve=>setTimeout(resolve,ms))))(plannerFailures*220);
   continue;
  }
  input.signal.throwIfAborted();
  lastFailure=undefined;
  emit({action:decision.kind,stage:'planning',verification:'not_attempted',correlationId:input.correlation?.()});
  if(sent&&decision.kind!=='finish'&&decision.kind!=='wait')return {kind:'result' as const,message:'Prompt submission verified. No further action ran.'};
  if(decision.kind==='ask'){
   if(/\?\s*$/.test(decision.message)&&!/^\s*(?:(?:please|can you|could you|would you)\s+)*(?:write|draft|compose|generate|create|tell me|explain|summari[sz]e)\b/i.test(decision.message))
    return {kind:'question' as const,message:decision.message};
   emit({action:'ask',stage:'validation',code:'INVALID_TARGET',verification:'not_attempted'});
   history.push({kind:'plan',status:'stale',summary:'That is not a question for the user. Draft the intended prompt in the observed composer, or report what is unsupported.'});
   if(++stale>=3)break;
   continue;
  }
  if(decision.kind==='finish'&&history.findLast(step=>step.kind==='draft')?.status==='stale'){
   // A model's finish text is not evidence that a stale editor was written.
   emit({action:'finish',stage:'validation',code:'STALE_TARGET',verification:'stopped',correlationId:input.correlation?.()});
   return {kind:'result' as const,message:'The editable field changed. No text was entered into the replacement.'};
  }
  if(decision.kind==='finish')return {kind:'result' as const,message:
   !history.some(x=>x.status==='verified')&&!observation.text?.length?'No browser action or page evidence was verified. '+decision.message:
   draftPending?'Draft verified, not sent. '+(decision.status==='partial'?decision.message:''):decision.status==='partial'?'Partially completed: '+decision.message:decision.message};
  if(decision.kind==='navigate'&&!input.candidates().some(x=>x.id===decision.candidate))
   return {kind:'result' as const,message:'The proposed website did not match a verified candidate.'};
  if(decision.kind==='resolve_item'&&decision.observation!==observation.id){
   history.push({kind:'plan',status:'stale',summary:'Resolve against the current catalog.'});
   if(++stale>=3)break;
   continue;
  }
  if('element' in decision&&(decision.observation!==observation.id||
    !observation.elements.some(x=>x.id===decision.element&&x.kind===({draft:'editable',send_prompt:'button',play_media:'link',select_option:'select',open_link:'link',expand:'disclosure'} as const)[decision.kind]))){
   history.push({kind:decision.kind,status:'stale',summary:'Choose a supported control from the fresh observation.'});
   if(++stale>=3)break;
   continue;
  }
  const key=decision.kind==='navigate'||decision.kind==='resolve'||decision.kind==='resolve_site'?JSON.stringify(decision):undefined;
  if(key&&performed.has(key)||nextRecovery&&history.some(step=>step.kind==='navigate'&&step.status==='verified')&&
   (decision.kind==='navigate'||decision.kind==='resolve'||decision.kind==='resolve_site')){
   if(!nextRecovery)return {kind:'result' as const,message:'Stopped rather than repeating a verified navigation step.'};
   emit({action:decision.kind,stage:'validation',code:'INVALID_TARGET',verification:'not_attempted',correlationId:input.correlation?.()});
   if(++stale>=3)break;
   continue;
  }
  actions++;
  input.progress('Working on step '+actions+': '+decision.kind.replace('_',' '));
  await input.checkpoint({history,inFlight:true});
  input.signal.throwIfAborted();
  // Dispatch only an already parsed operation, never a selector or arbitrary executable script.
  const tool=input.tools[decision.kind] as (action:Action)=>Promise<Outcome>;
  let result:Outcome;
  try{result=await tool(decision)}
  catch(error){
   if(!input.signal.aborted)emit({action:decision.kind,stage:'execution',code:'EXECUTION_STOPPED',verification:'stopped'});
   throw error;
  }
  if(result.status==='stale')recovery++;
  emit({action:decision.kind,stage:result.status==='verified'||result.status==='uncertain'?'verification':'execution',
   code:result.code??(result.status==='stale'?'STALE_TARGET':result.status==='uncertain'?'UNVERIFIED':result.status==='blocked'?'POLICY_BLOCKED':undefined),
   verification:result.status==='verified'?'verified':result.status==='uncertain'?'uncertain':result.status==='blocked'?'stopped':'not_attempted',
   correlationId:input.correlation?.()});
  if(result.status==='uncertain'||result.status==='blocked'){
   await input.checkpoint({history,inFlight:result.status==='uncertain'});
   return {kind:'result' as const,message:result.summary};
  }
  history.push({kind:decision.kind,status:result.status,summary:result.summary});
  await input.checkpoint({history,inFlight:false});
  input.signal.throwIfAborted();
  if(result.status==='verified'&&result.question)return {kind:'question' as const,message:result.question};
  if(result.status==='verified'&&result.mailQuestion)return {kind:'question' as const,message:result.summary,...result.mailQuestion};
  if(result.status==='verified'&&result.handoff)return {kind:'handoff' as const};
  if(result.status==='verified'&&result.finalResult!==undefined)return {kind:'result' as const,message:result.finalResult};
  if(result.status==='verified'&&result.privateResult!==undefined)
   return {kind:'result' as const,message:result.privateResult,private:true as const};
  if(decision.kind==='draft'&&result.status==='verified')draftPending=true;
  if(decision.kind==='send_prompt'&&result.status==='verified'){draftPending=false;sent=true}
  if(result.status==='stale'){
   if(++stale>=3)break;
   nextRecovery={code:'STALE_TARGET',attempt:stale};
  }else{
   nextRecovery=undefined;
   if(key)performed.add(key);
   stale=0;
  }
 }
 return {kind:'result' as const,message:lastFailure?(draftPending?'Draft verified, not sent. ':history.some(h=>h.kind==='navigate'&&h.status==='verified')?'The site is open. ':'')+lastFailure+' No later action ran.':draftPending?'Draft verified, not sent. No later steps ran.':'Reached the browser task limit or could not verify the next action. No later steps ran.'};
}
