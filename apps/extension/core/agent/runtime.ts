import type {AgentContext,AgentDecision} from '@browser-assistant/shared';

export class InvalidAgentDecision extends Error {}
type Action=Exclude<AgentDecision,{kind:'ask'|'finish'}>;
type Outcome={status:'verified'|'stale'|'uncertain'|'blocked';summary:string};
type Input={
 signal:AbortSignal;goal:string;previous?:string;
 observe():Promise<AgentContext['observation']>;
 candidates():AgentContext['candidates'];
 decide(context:AgentContext,signal:AbortSignal):Promise<AgentDecision>;
 tools:{[K in Action['kind']]:(decision:Extract<Action,{kind:K}>)=>Promise<Outcome>};
 progress(message:string):void;
 checkpoint(record:{history:AgentContext['history'];inFlight:boolean}):Promise<void>;
};
export async function runBrowserAgent(input:Input){
 const history:AgentContext['history']=[];
 const performed=new Set<string>();
 let stale=0;
 for(let i=0;i<10;i++){
  input.signal.throwIfAborted();
  const observation=await input.observe();
  input.signal.throwIfAborted();
  let decision:AgentDecision;
  try{decision=await input.decide({goal:input.goal,observation,candidates:input.candidates(),history:history.slice(-6),previous:input.previous},input.signal)}
  catch(error){
   input.signal.throwIfAborted();
   if(!(error instanceof InvalidAgentDecision))throw error;
   history.push({kind:'plan',status:'stale',summary:'Invalid output. Return one supported decision.'});
   if(++stale>=3)break;
   continue;
  }
  input.signal.throwIfAborted();
  if(decision.kind==='ask')return {kind:'question' as const,message:decision.message};
  if(decision.kind==='finish')return {kind:'result' as const,message:
   !history.some(x=>x.status==='verified')&&!observation.text?.length?'No browser action or page evidence was verified. '+decision.message:
   decision.status==='partial'?'Partially completed: '+decision.message:decision.message};
  if(decision.kind==='navigate'&&!input.candidates().some(x=>x.id===decision.candidate))
   return {kind:'result' as const,message:'The proposed website did not match a verified candidate.'};
  if('element' in decision&&(decision.observation!==observation.id||
    !observation.elements.some(x=>x.id===decision.element&&x.kind===({draft:'editable',open_link:'link',expand:'disclosure'} as const)[decision.kind]))){
   history.push({kind:decision.kind,status:'stale',summary:'Choose a supported control from the fresh observation.'});
   if(++stale>=3)break;
   continue;
  }
  const key=decision.kind==='navigate'||decision.kind==='resolve'?JSON.stringify(decision):undefined;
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
  if(decision.kind==='draft'&&result.status==='verified')
   return {kind:'result' as const,message:'Draft entered and verified. Browser Assistant did not submit it. Review it on the page and send it yourself.'};
  if(result.status==='stale'){
   if(++stale>=3)break;
  }else{
   if(key)performed.add(key);
   stale=0;
  }
 }
 return {kind:'result' as const,message:'Reached the browser task limit. No later steps ran.'};
}
