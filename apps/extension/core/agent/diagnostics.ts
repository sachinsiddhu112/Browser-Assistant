import type {AgentDecision,PlannerErrorCode,PlannerErrorStage,PlannerValidationRule} from '@browser-assistant/shared';

export type PlannerProvider='on-device'|'cloud';
export type PlannerCode=PlannerErrorCode;
type Stage=PlannerErrorStage|'transport'|'validation';
export type Diagnostic={
 provider:PlannerProvider;
 action:AgentDecision['kind']|'plan'|'observe';
 stage:'planning'|'validation'|'execution'|'verification'|'observation';
 code?:PlannerCode|'STALE_TARGET'|'POLICY_BLOCKED'|'UNVERIFIED'|'EXECUTION_STOPPED'|'INVALID_TARGET';
 verification:'verified'|'not_attempted'|'uncertain'|'stopped';
 recovery:number;
 correlationId?:string;
 validationStage?:Stage;
 validationRule?:PlannerValidationRule;
};

export class PlannerFailure extends Error{
 constructor(readonly code:PlannerCode,readonly retryable:boolean,message:string,readonly correlationId?:string,readonly validationStage?:Stage,readonly validationRule?:PlannerValidationRule){
  super(message);
 }
}

// Never render or persist arbitrary response values or browser observations.
export function safeCorrelation(value:unknown){
 return typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)?value:undefined;
}
