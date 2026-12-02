import {plannerRecoveryCodes,type AgentContext} from '@browser-assistant/shared';
import type {Diagnostic} from './diagnostics';

type Failure={stage:Diagnostic['stage'];code:NonNullable<Diagnostic['code']>;sideEffect:'none'|'possible'|'confirmed';retryable:boolean};
export class BrowserPreflightFailure extends Error{
 constructor(readonly code:'OBSERVATION_TRANSIENT'|'POLICY_BLOCKED'|'BROWSER_CONTEXT_CHANGED'|'PRIVATE_PROCESSING_UNAVAILABLE',message:string){super(message)}
}
export function classifyBrowserPreflight(error:unknown){
 if(error instanceof BrowserPreflightFailure)return error;
 if(!(error instanceof Error))return undefined;
 if(/^(?:The page changed during the safety check|The page catalog changed)\.$|^(?:No frame with id|No document with id|Frame with ID .* was removed)/i.test(error.message))
  return new BrowserPreflightFailure('OBSERVATION_TRANSIENT','The page changed during a read-only check.');
 if(/(?:^This website is blocked|^Browser Assistant does not read or operate|^Browser Assistant can.t verify this tab.s address|missing host permission|cannot access (?:contents of )?(?:the )?(?:page|url|frame))/i.test(error.message))
  return new BrowserPreflightFailure('POLICY_BLOCKED','The browser did not allow this action. No later action ran.');
 return undefined;
}
export class RecoveryBudget {
 total=0;
 private byObjective=new Map<string,number>();
 constructor(private readonly perObjective=2,private readonly maximum=5){}
 try(failure:Failure,objective:string):AgentContext['recovery']|undefined{
  const count=this.byObjective.get(objective)??0;
  const code=plannerRecoveryCodes.find(code=>code===failure.code);
  if(!code||!failure.retryable||failure.sideEffect!=='none'||count>=this.perObjective||this.total>=this.maximum)return;
  const attempt=count+1;
  this.byObjective.set(objective,attempt);this.total++;
  return {code,attempt};
 }
}
