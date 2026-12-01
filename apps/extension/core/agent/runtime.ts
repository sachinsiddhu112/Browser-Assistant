import type {AgentContext,AgentDecision} from '@browser-assistant/shared';

import type {ChatNote} from '../working-chat';

export class InvalidAgentDecision extends Error {}
type Action=Exclude<AgentDecision,{kind:'ask'|'finish'}>;
type Outcome={status:'verified'|'stale'|'uncertain'|'blocked';summary:string;privateResult?:string;finalResult?:string;handoff?:true;question?:string;mailQuestion?:{page:NonNullable<ChatNote['page']>;mail:NonNullable<ChatNote['mail']>}};
type Input={
 signal:AbortSignal;goal:string;previous?:string;
 observe():Promise<AgentContext['observation']>;
 candidates():AgentContext['candidates'];
 decide(context:AgentContext,signal:AbortSignal):Promise<AgentDecision>;
 tools:{[K in Action['kind']]:(decision:Extract<Action,{kind:K}>)=>Promise<Outcome>};
 progress(message:string):void;
 checkpoint(record:{history:AgentContext['history'];inFlight:boolean}):Promise<void>;
};
export type AgentRunResult=
 |{kind:'handoff';message?:never}
 |{kind:'result';message:string;private?:true}
 |{kind:'question';message:string;mail?:NonNullable<ChatNote['mail']>;page?:NonNullable<ChatNote['page']>};
export async function runBrowserAgent(input:Input):Promise<AgentRunResult>{
 const history:AgentContext['history']=[];
 const performed=new Set<string>();
 let stale=0,draftPending=false,sent=false;
 for(let i=0;i<10;i++){
  input.signal.throwIfAborted();
  const observation=await input.observe();
  input.signal.throwIfAborted();
  let decision:AgentDecision;
  try{decision=await input.decide({goal:input.goal,observation,candidates:input.candidates(),history:history.slice(-6),previous:input.previous,draftPending},input.signal)}
  catch(error){
   input.signal.throwIfAborted();
   if(!(error instanceof InvalidAgentDecision))throw error;
   history.push({kind:'plan',status:'stale',summary:'Invalid output. Return one supported decision.'});
   if(++stale>=3)break;
   continue;
  }
  input.signal.throwIfAborted();
  if(sent&&decision.kind!=='finish'&&decision.kind!=='wait')return {kind:'result' as const,message:'Prompt submission verified. No further action ran.'};
  if(decision.kind==='ask'){
   if(/\?\s*$/.test(decision.message)&&!/^\s*(?:(?:please|can you|could you|would you)\s+)*(?:write|draft|compose|generate|create|tell me|explain|summari[sz]e)\b/i.test(decision.message))
    return {kind:'question' as const,message:decision.message};
   history.push({kind:'plan',status:'stale',summary:'That is not a question for the user. Draft the intended prompt in the observed composer, or report what is unsupported.'});
   if(++stale>=3)break;
   continue;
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
  if(key&&performed.has(key))return {kind:'result' as const,message:'Stopped rather than repeating a verified navigation step.'};
  input.progress('Working on step '+(i+1)+': '+decision.kind.replace('_',' '));
  await input.checkpoint({history,inFlight:true});
  input.signal.throwIfAborted();
  // Dispatch only an already parsed operation, never a selector or arbitrary executable script.
  const tool=input.tools[decision.kind] as (action:Action)=>Promise<Outcome>;
  const result=await tool(decision);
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
  }else{
   if(key)performed.add(key);
   stale=0;
  }
 }
 return {kind:'result' as const,message:draftPending?'Draft verified, not sent. No later steps ran.':'Reached the browser task limit or could not verify the next action. No later steps ran.'};
}
