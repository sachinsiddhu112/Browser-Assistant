import type {AgentDecision,PlannerErrorCode,PlannerErrorStage,PlannerValidationRule,PlannerRecoveryCode} from '@browser-assistant/shared';

export type PlannerProvider='on-device'|'cloud';
export type PlannerCode=PlannerErrorCode;
export type OutcomeCode='OUTCOME_MISMATCH'|'OUTCOME_UNVERIFIED'|'RESPONSE_GENERATION_FAILED'|'RESPONSE_GENERATION_TIMEOUT'|'USER_REVIEW_REQUIRED'|'DEPENDENCY_INVALIDATED';
type Stage=PlannerErrorStage|'transport'|'validation';
export type Diagnostic={
 provider:PlannerProvider;
 action:AgentDecision['kind']|'plan'|'observe';
 stage:'planning'|'validation'|'execution'|'verification'|'observation'|'authorization'|'completion';
 code?:PlannerCode|OutcomeCode|'STALE_TARGET'|'POLICY_BLOCKED'|'UNVERIFIED'|'EXECUTION_STOPPED'|'INVALID_TARGET'|'INVALID_ELEMENT_REFERENCE'|'OBSERVATION_MISMATCH'|'WRONG_ELEMENT_KIND'|'OBJECTIVE_ALREADY_COMPLETE'|'ACTION_UNAVAILABLE'|'PREMATURE_FINISH'|'PAGE_NOT_READY'|'TASK_CANCELLED'|'BUDGET_EXHAUSTED'|'WRONG_TARGET_PURPOSE'|'OBSERVATION_TRANSIENT'|'BROWSER_CONTEXT_CHANGED';
 verification:'verified'|'not_attempted'|'uncertain'|'stopped';
 recovery:number;
 taskId?:string;
 actionId?:number;
 objective?:string;
 objectiveId?:string;
 requirementId?:string;
 outcomeAttempt?:number;
 eligibleControls?:number;
 durationMs?:number;
 sideEffect?:'none'|'possible'|'confirmed';
 correlationId?:string;
 validationStage?:Stage;
 validationRule?:PlannerValidationRule;
};

export class PlannerFailure extends Error{
 constructor(readonly code:PlannerCode,readonly retryable:boolean,message:string,readonly correlationId?:string,readonly validationStage?:Stage,readonly validationRule?:PlannerValidationRule,readonly recoveryCode?:PlannerRecoveryCode){
  super(message);
 }
}

// Never render or persist arbitrary response values or browser observations.
export function safeCorrelation(value:unknown){
 return typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)?value:undefined;
}
