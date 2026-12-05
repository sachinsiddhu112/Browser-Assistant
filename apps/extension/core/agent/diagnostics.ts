import type {TurnIntentKind} from '@browser-assistant/shared';
import type {AgentDecision,PlannerErrorCode,PlannerErrorStage,PlannerValidationRule,PlannerRecoveryCode} from '@browser-assistant/shared';

export type PlannerProvider='on-device'|'cloud'|'deterministic';
export const inferenceReasons=['intent_interpretation','semantic_reference_resolution','semantic_destination_resolution',
 'semantic_discovery','summarization','draft_generation','derived_argument','bounded_replanning','legacy_semantic_step'] as const;
export type InferenceReason=typeof inferenceReasons[number];
export type PlannerCode=PlannerErrorCode;
export const outcomeCodes=['OUTCOME_MISMATCH','OUTCOME_UNVERIFIED','RESPONSE_GENERATION_FAILED','RESPONSE_GENERATION_CANCELLED','RESPONSE_GENERATION_TIMEOUT','USER_REVIEW_REQUIRED','DEPENDENCY_INVALIDATED','EXPECTED_COUNT_MISMATCH','RECONCILIATION_REQUIRED','NAVIGATION_NOT_DISPATCHED','REFERENCE_NOT_GROUNDED','REFERENCE_AMBIGUOUS','REFERENCE_COLLECTION_MISSING','REFERENCE_COLLECTION_STALE','REFERENCE_ITEM_MISSING','REFERENCE_TARGET_CHANGED','REFERENCE_CONTEXT_UNAVAILABLE','REFERENCE_REQUIRES_APPROVAL'] as const;
export type OutcomeCode=typeof outcomeCodes[number];
export const localDiagnosticCodes=['STALE_TARGET','POLICY_BLOCKED','UNVERIFIED','EXECUTION_STOPPED','PRIVATE_PROCESSING_UNAVAILABLE','INVALID_TARGET','INVALID_ELEMENT_REFERENCE','OBSERVATION_MISMATCH','WRONG_ELEMENT_KIND','OBJECTIVE_ALREADY_COMPLETE','OBJECTIVE_COUNT_EXCEEDED','ACTION_UNAVAILABLE','PREMATURE_FINISH','PAGE_NOT_READY','TASK_CANCELLED','BUDGET_EXHAUSTED','WRONG_TARGET_PURPOSE','OBSERVATION_TRANSIENT','BROWSER_CONTEXT_CHANGED'] as const;
type Stage=PlannerErrorStage|'transport'|'validation';
export type PlannerResponseMetadata={backendContractVersion:1;backendBuildCommit?:string;correlationId?:string};
export type Diagnostic={
 backendContractVersion?:1;
 backendBuildCommit?:string;
 provider:PlannerProvider;
 action:AgentDecision['kind']|'plan'|'observe'|'list_items'|'mail_applications'|'summarize_page';
 stage:'planning'|'validation'|'execution'|'verification'|'observation'|'authorization'|'completion';
 code?:PlannerCode|OutcomeCode|typeof localDiagnosticCodes[number];
 verification:'verified'|'not_attempted'|'uncertain'|'stopped';
 resolutionSource?:'explicit'|'saved'|'conversation'|'known_origin'|'model_proposal'|'search';
 recovery:number;
 taskId?:string;
 actionId?:number;
 objective?:string;
 objectiveId?:string;
 requirementId?:string;
 outcomeAttempt?:number;
 eligibleControls?:number;
 requestedCount?:number;
 verifiedCount?:number;
 durationMs?:number;
 endToEndMs?:number;
 objectiveRevision?:number;
 referenceScope?:'none'|'current_page'|'historical_collection'|'previous_resource'|'task_output'|'user_presented'|'unresolved';
 requestedPosition?:number;
 observedItemCount?:number;
 candidateCount?:number;
 planningMode?:'deterministic'|'on-device'|'cloud';
 authorization?:'admitted'|'blocked';
 discoveryKind?:'scroll'|'load_more'|'catalog_page';
 taskRelationship?:TurnIntentKind;
 plannerRequest?:'cloud_step'|'cloud_objectives'|'on_device_step'|'on_device_objectives';
 processorRequest?:'cloud_summary'|'on_device_summary';
 contextBytes?:number;
 inferenceReason?:InferenceReason;
 providerDecisions?:number;
 deterministicDecisions?:number;
 dispatchState?:'dispatching'|'not_dispatched'|'verified'|'uncertain';
 clientContractVersion?:1;
 terminalReason?:'verified'|'partial'|'blocked'|'cancelled'|'uncertain';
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
