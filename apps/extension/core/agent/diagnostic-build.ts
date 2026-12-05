import {TurnIntentKind,agentActionKinds,plannerErrorCodes,plannerErrorStages,plannerValidationRules} from '@browser-assistant/shared';
import {z} from 'zod';
import {capabilityRegistry} from './capabilities';
import {diagnosticMetrics} from './diagnostic-metrics';
import {inferenceReasons,localDiagnosticCodes,outcomeCodes,safeCorrelation,type Diagnostic} from './diagnostics';

export function buildCommitIdentity(value:unknown){
 return typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value)?value.toLowerCase():undefined;
}

const capabilities=new Set<string>(Object.keys(capabilityRegistry));
const requirements=new Set<string>([...capabilities,...Object.values(capabilityRegistry).map(entry=>entry.requirement),'response_generation_completed','ai_prompt','navigation','page_task']);
const optional=<T extends z.ZodTypeAny>(schema:T)=>schema.optional().catch(undefined);
const count=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const id=z.string().refine(value=>!!safeCorrelation(value));
const objectiveId=z.string().regex(/^o[1-9][0-9]?$/);
const diagnosticEvent=z.object({
 provider:z.enum(['on-device','cloud','deterministic']),
 action:z.string().refine(value=>[...agentActionKinds,'plan','observe','list_items','mail_applications','summarize_page'].includes(value)),
 stage:z.enum(['planning','validation','execution','verification','observation','authorization','completion']),
 verification:z.enum(['verified','not_attempted','uncertain','stopped']),
 recovery:count,
 backendContractVersion:optional(z.literal(1)),
 backendBuildCommit:optional(z.string().refine(value=>!!buildCommitIdentity(value))),
 code:optional(z.enum([...plannerErrorCodes,...outcomeCodes,...localDiagnosticCodes])),
 resolutionSource:optional(z.enum(['explicit','saved','conversation','known_origin','model_proposal','search'])),
 taskId:optional(id),
 actionId:optional(count),
 objective:optional(z.string().refine(value=>requirements.has(value))),
 objectiveId:optional(objectiveId),
 requirementId:optional(z.string().refine(value=>requirements.has(value))),
 outcomeAttempt:optional(count),
 eligibleControls:optional(count),
 requestedCount:optional(count),
 verifiedCount:optional(count),
 durationMs:optional(z.number().finite().nonnegative()),
 endToEndMs:optional(z.number().finite().nonnegative()),
 objectiveRevision:optional(count),
 referenceScope:optional(z.enum(['none','current_page','historical_collection','previous_resource','task_output','user_presented','unresolved'])),
 requestedPosition:optional(count),
 observedItemCount:optional(count),
 candidateCount:optional(count),
 planningMode:optional(z.enum(['deterministic','on-device','cloud'])),
 authorization:optional(z.enum(['admitted','blocked'])),
 discoveryKind:optional(z.enum(['scroll','load_more','catalog_page'])),
 taskRelationship:optional(TurnIntentKind),
 plannerRequest:optional(z.enum(['cloud_step','cloud_objectives','on_device_step','on_device_objectives'])),
 processorRequest:optional(z.enum(['cloud_summary','on_device_summary'])),
 contextBytes:optional(z.number().int().min(1).max(128_000)),
 inferenceReason:optional(z.enum(inferenceReasons)),
 providerDecisions:optional(count),
 deterministicDecisions:optional(count),
 dispatchState:optional(z.enum(['dispatching','not_dispatched','verified','uncertain'])),
 clientContractVersion:optional(z.literal(1)),
 terminalReason:optional(z.enum(['verified','partial','blocked','cancelled','uncertain'])),
 sideEffect:optional(z.enum(['none','possible','confirmed'])),
 correlationId:optional(id),
 validationStage:optional(z.enum([...plannerErrorStages,'transport','validation'])),
 validationRule:optional(z.enum(plannerValidationRules)),
}).strip();

export function diagnosticBuildReport(extensionVersion:string,buildCommit:unknown,events:readonly Diagnostic[],runElapsedMs?:number){
 const commit=buildCommitIdentity(buildCommit);
 const elapsed=z.number().finite().nonnegative().safeParse(runElapsedMs);
 // TypeScript's structural types do not remove extra runtime fields. Copy only validated metadata.
 const safeEvents=events.flatMap(event=>{
  const result=diagnosticEvent.safeParse(event);
  return result.success?[result.data]:[];
 });
 return {extensionVersion,buildCommit:commit??null,buildCommitStatus:commit?'verified_checkout':'unavailable',
  clientContractVersion:1 as const,events:safeEvents,metrics:{...diagnosticMetrics(safeEvents),...(elapsed.success?{endToEndMs:elapsed.data}:{})}};
}
