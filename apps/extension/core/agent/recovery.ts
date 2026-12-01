import type {AgentContext} from '@browser-assistant/shared';
import type {Diagnostic} from './diagnostics';

type Failure={stage:Diagnostic['stage'];code:NonNullable<Diagnostic['code']>;sideEffect:'none'|'possible'|'confirmed';retryable:boolean};
export class RecoveryBudget {
 total=0;
 private byObjective=new Map<string,number>();
 constructor(private readonly perObjective=2,private readonly maximum=5){}
 try(failure:Failure,objective:string):AgentContext['recovery']|undefined{
  const count=this.byObjective.get(objective)??0;
  if(!failure.retryable||failure.sideEffect!=='none'||count>=this.perObjective||this.total>=this.maximum)return;
  const attempt=count+1;
  this.byObjective.set(objective,attempt);this.total++;
  const code=failure.code==='TRANSIENT_INFERENCE'||failure.code==='PLANNER_BUSY'||failure.code==='INVALID_DECISION'?failure.code:'STALE_TARGET';
  return {code,attempt};
 }
}
