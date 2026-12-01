import type {OrderedOperation,PreparedStep,prepareOrderedPlan} from './ordered-plan';

export type PlanView='gmail'|'web'|'blank'|'restricted';
type Deviation='tab_changed'|'destination_changed'|'invalid_plan';
export type PlanProgress={action:OrderedOperation|'plan';outcome:'verified'|Deviation};
export type AdaptiveState={view:PlanView;completed:PlanProgress[];remaining:OrderedOperation[];pendingMail:boolean};
export class Replan extends Error{
 constructor(readonly reason:Deviation,message:string,readonly actionCompleted=false){super(message)}
}
type Plan=ReturnType<typeof prepareOrderedPlan>;
type Dependencies={
 plan:(state:AdaptiveState)=>Promise<Plan>;
 view:()=>Promise<PlanView>;
 pendingMail:boolean;
 ask:(question:string,resume:boolean)=>Promise<void>;
 perform:(step:PreparedStep,next:PreparedStep|undefined)=>Promise<'verified'|'needs-input'>;
 signal:AbortSignal;
};
/** Replan only on a classified deviation, never on an opaque executor error. */
export async function runAdaptive(d:Dependencies){
 const completed:PlanProgress[]=[];
 const committed=new Set<string>();
 let remaining:{step:PreparedStep;action:OrderedOperation}[]=[],calls=0,attempts=0;
 while(calls<3){
  d.signal.throwIfAborted();
  calls++;
  let plan:Plan;
  try{
   const state:AdaptiveState={view:await d.view(),completed:completed.slice(-8),remaining:remaining.map(x=>x.action),pendingMail:d.pendingMail};
   plan=await d.plan(state);
  }catch(e){
   if(!(e instanceof Replan)||e.reason!=='invalid_plan'||calls>=3)throw e;
   completed.push({action:'plan',outcome:e.reason});continue;
  }
  if(plan.question){await d.ask(plan.question,plan.resume);return}
  if(!plan.steps.length)return;
  const previouslyPending=new Set(remaining.map(x=>JSON.stringify(x.step)));
  remaining=plan.steps.flatMap((step,i)=>plan.operations?.[i]?[{step,action:plan.operations[i]}]:[]);
  if(remaining.length!==plan.steps.length)throw new Error('The validated plan has no operation identifiers.');
  while(remaining.length){
   d.signal.throwIfAborted();
   if(++attempts>8)throw new Error('The task reached its browser-step limit. No later action was taken.');
   const {step,action}=remaining[0];
   const identity=JSON.stringify(step);
   try{
    if(calls>1&&committed.has(identity)&&!previouslyPending.has(identity))
     throw new Replan('invalid_plan','The replacement plan tried to repeat a completed action.');
    if(await d.perform(step,remaining[1]?.step)==='needs-input')return;
    committed.add(identity);
    completed.push({action,outcome:'verified'});
    remaining.shift();
   }catch(e){
    if(!(e instanceof Replan)||calls>=3)throw e;
    completed.push({action,outcome:e.reason});
    if(e.actionCompleted){committed.add(identity);remaining.shift()}
    else if(e.reason==='invalid_plan')remaining.shift();
    break;
   }
  }
  // A deviation after the last action still needs a fresh decision.
  if(!remaining.length&&completed.at(-1)?.outcome==='verified')return;
 }
}
