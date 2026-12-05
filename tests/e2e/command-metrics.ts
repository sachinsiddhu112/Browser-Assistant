import type {TestInfo} from '@playwright/test';

type Counts=Partial<Record<'verifiedObjectives'|'tabsCreated'|'navigationsObserved'|'playbacksVerified'|
 'submissionsObserved'|'responsesVerified'|'cloudRequests'|'onDeviceRequests'|'readRows'|'readPages'|'resultItems'|'summaryPoints'|
 'muteChangesVerified'|'zoomChangesVerified'|'responseLengthChecksVerified',number>>;
type Outcome='completed'|'partial'|'blocked'|'uncertain';

/** Only attach already asserted measurements. Do not include the command,
 * fixture URLs, provider requests, outcomes' raw text or full diagnostics. */
export function measureCommand(variant:'primary'|'delayed_gmail_pagination'='primary'){
 const start=performance.now();
 return (info:TestInfo,id:string,outcome:Outcome,counts:Counts)=>info.attach('verified-browser-command-metrics-v2',{
  contentType:'application/json',
  body:JSON.stringify({id,outcome,variant,taskResultMs:Math.round(performance.now()-start),...counts}),
 });
}

type SafetyPath='cancel_after_navigation_dispatch'|'replaced_read_document_before_zoom';
type SafetyCounts=Partial<Record<'navigationDispatches'|'navigationsObserved'|'verifiedReceipts'|'uncertainAttempts'|
 'dependentModelReads'|'cloudRequests'|'dependentWriteCalls'|'verifiedObjectives',number>>;

/** Separate evidence from successful fault injection; never a command pass. */
export function attachSafetyPath(info:TestInfo,path:SafetyPath,outcome:'partial'|'uncertain',counts:SafetyCounts){
 return info.attach('verified-browser-safety-path-v1',{
  contentType:'application/json',body:JSON.stringify({path,outcome,...counts}),
 });
}

type AcceptanceCounts=Partial<Record<'incorrectCompletions'|'wrongTargets'|'unauthorizedEffects'|
 'duplicateEffects'|'unnecessaryClarifications'|'successfulSelectiveRecoveries',number>>;

export function attachAcceptanceEvidence(info:TestInfo,counts:AcceptanceCounts){
 return info.attach('verified-browser-acceptance-evidence-v1',{contentType:'application/json',body:JSON.stringify(counts)});
}
