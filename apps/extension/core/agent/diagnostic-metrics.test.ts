import {describe,expect,it} from 'vitest';
import {diagnosticBuildReport} from './diagnostic-build';
import type {Diagnostic} from './diagnostics';

const base={taskId:'beea8f48-acb4-4d25-9f9d-6db42b3f11cd',provider:'deterministic',action:'tab',
 stage:'execution',recovery:0,verification:'not_attempted'} as const satisfies Diagnostic;

describe('bounded diagnostic metrics',()=>{
 it('deduplicates attempt phases and does not turn uncertainty or an unfinished dispatch into success',()=>{
  const report=diagnosticBuildReport('1.0','a'.repeat(40),[
   {...base,actionId:1,dispatchState:'dispatching'},
   {...base,actionId:1,dispatchState:'verified',verification:'verified'},
   {...base,actionId:1,dispatchState:'verified',verification:'verified'},
   {...base,actionId:2,dispatchState:'dispatching'},
   {...base,actionId:2,dispatchState:'uncertain',verification:'uncertain'},
   {...base,actionId:3,dispatchState:'dispatching'},
   {...base,action:'finish',stage:'completion',terminalReason:'uncertain',durationMs:27,providerDecisions:0,deterministicDecisions:2},
  ]);
  expect(report.metrics).toMatchObject({
   scope:'retained_events',eventCount:7,terminal:'uncertain',durationMs:27,providerDecisions:0,deterministicDecisions:2,
   dispatchAttempts:{verified:1,uncertain:1,not_dispatched:0,dispatching:1},unboundDispatchEvents:0,
   maxObservedItems:null,maxOutcomeAttempt:null,
  });
 });

 it('leaves unavailable metrics null and does not retain raw page text or malformed diagnostic identifiers',()=>{
  const report=diagnosticBuildReport('1.0',null,[{
   ...base,taskId:'https://PRIVATE-DOCUMENT.invalid/',dispatchState:'uncertain',
   untrustedPageText:'NEVER-EXPORT-PAGE-TEXT',
  } as Diagnostic]);
  expect(report.metrics).toMatchObject({
   terminal:null,durationMs:null,providerDecisions:null,deterministicDecisions:null,unboundDispatchEvents:1,
   dispatchAttempts:{verified:0,uncertain:0,not_dispatched:0,dispatching:0},
  });
  expect(JSON.stringify(report)).not.toMatch(/PRIVATE-DOCUMENT|NEVER-EXPORT/);
 });
});

it('counts only instrumented payload sizes and keeps request classes separate',()=>{
 const report=diagnosticBuildReport('1.0','a'.repeat(40),[
  {...base,provider:'cloud',action:'plan',stage:'planning',plannerRequest:'cloud_step',contextBytes:35,taskRelationship:'new_task'},
  {...base,provider:'cloud',action:'plan',stage:'planning',plannerRequest:'cloud_objectives',contextBytes:60},
  {...base,provider:'cloud',action:'plan',stage:'planning',plannerRequest:'cloud_step',contextBytes:129_000},
  {...base,provider:'on-device',action:'plan',stage:'planning',plannerRequest:'on_device_step'},
  {...base,provider:'deterministic',stage:'verification',contextBytes:400},
 ]);
 expect(report.metrics.retainedPlannerRequestEvents).toEqual({cloud:3,onDevice:1});
 expect(report.metrics.publicPlannerBodyBytes).toEqual({samples:2,total:95,max:60});
 expect(report.events[0]).toMatchObject({taskRelationship:'new_task'});
 expect(report.events[2].contextBytes).toBeUndefined();
});

it('attributes public summarization only to its own provider and request type without exporting excerpts',()=>{
 const report=diagnosticBuildReport('1.0','a'.repeat(40),[
  {...base,provider:'cloud',action:'summarize_page',processorRequest:'cloud_summary',contextBytes:85,
   wireBody:'NEVER-EXPORT-APPROVED-EXCERPTS'} as Diagnostic,
  {...base,provider:'on-device',action:'summarize_page',processorRequest:'on_device_summary'},
  {...base,provider:'cloud',action:'plan',stage:'planning',plannerRequest:'cloud_step',contextBytes:43},
  {...base,provider:'deterministic',action:'summarize_page',processorRequest:'cloud_summary',contextBytes:1000},
 ]);
 expect(report.metrics.retainedSummaryRequestEvents).toEqual({cloud:1,onDevice:1});
 expect(report.metrics.publicSummaryBodyBytes).toEqual({samples:1,total:85,max:85});
 expect(report.metrics.publicPlannerBodyBytes).toEqual({samples:1,total:43,max:43});
 expect(JSON.stringify(report)).not.toMatch(/NEVER-EXPORT-APPROVED-EXCERPTS|wireBody/);
});

it('scopes stage timings, discovery costs and contradictory terminal states to measured events',()=>{
 const report=diagnosticBuildReport('1.0','a'.repeat(40),[
  {...base,stage:'observation',action:'observe',durationMs:2},
  {...base,stage:'planning',action:'plan',durationMs:4},
  {...base,stage:'planning',provider:'on-device',action:'plan',plannerRequest:'on_device_objectives',contextBytes:60},
  {...base,action:'scroll',actionId:2,discoveryKind:'scroll',dispatchState:'dispatching'},
  {...base,action:'scroll',actionId:2,discoveryKind:'scroll',dispatchState:'verified',durationMs:10},
  {...base,action:'scroll',actionId:2,discoveryKind:'scroll',dispatchState:'verified',durationMs:10},
  {...base,action:'expand',actionId:3,discoveryKind:'load_more',dispatchState:'uncertain',durationMs:20},
  {...base,action:'expand',actionId:4,discoveryKind:'load_more',dispatchState:'not_dispatched'},
  {...base,action:'scroll',actionId:5,dispatchState:'verified',durationMs:100},
  {...base,action:'scroll',actionId:5,dispatchState:'uncertain',durationMs:101},
  {...base,stage:'authorization',verification:'stopped'},
 ]);
 expect(report.metrics).toMatchObject({
  conflictingDispatchAttempts:1,retainedAuthorizationStops:1,retainedVerificationStops:0,
  dispatchAttempts:{verified:1,uncertain:1,not_dispatched:1,dispatching:0},
  timingMs:{observation:{samples:1,p50:2},deterministicPlanning:{samples:1,p50:4},
   onDevicePlanning:{samples:0,p50:null},invocation:{samples:2,p50:10,p95:20}},
  discovery:{scroll:{attempts:1,verified:1},loadMore:{attempts:2,uncertain:1,notDispatched:1}},
  onDevicePlannerBodyBytes:{samples:1,total:60,max:60},
 });
});


it('does not count one action ID as two successes when its objective or revision changes',()=>{
 const report=diagnosticBuildReport('1.0','a'.repeat(40),[
  {...base,actionId:1,objectiveId:'o1',objectiveRevision:1,dispatchState:'dispatching'},
  {...base,actionId:1,objectiveId:'o1',objectiveRevision:1,dispatchState:'verified'},
  {...base,actionId:1,objectiveId:'o2',objectiveRevision:2,dispatchState:'verified'},
  {...base,actionId:2,objectiveId:'o2',objectiveRevision:2,dispatchState:'verified'},
  {...base,actionId:3,objectiveId:'o3',objectiveRevision:1,dispatchState:'dispatching'},
 ]);
 expect(report.metrics).toMatchObject({conflictingActionIdentities:1,conflictingDispatchAttempts:2,
  terminalWithoutRetainedReservation:1,dispatchAttempts:{verified:1,uncertain:0,not_dispatched:0,dispatching:1}});
});

it('does not credit duplicate reservations or a reservation after the terminal phase as verified effects',()=>{
 const report=diagnosticBuildReport('1.0','a'.repeat(40),[
  {...base,actionId:1,dispatchState:'dispatching'},
  {...base,actionId:1,dispatchState:'dispatching'},
  {...base,actionId:1,dispatchState:'verified'},
  {...base,actionId:2,dispatchState:'verified'},
  {...base,actionId:2,dispatchState:'dispatching'},
  {...base,actionId:3,dispatchState:'dispatching'},
  {...base,actionId:3,dispatchState:'verified'},
  {...base,actionId:3,dispatchState:'verified'},
 ]);
 expect(report.metrics).toMatchObject({repeatedReservationIdentities:1,reservationAfterTerminal:1,
  conflictingDispatchAttempts:2,dispatchAttempts:{verified:1,uncertain:0,not_dispatched:0,dispatching:0}});
});

it('separates end-to-end, deterministic invocation and authorization evidence',()=>{
 const taskId='12345678-1234-1234-1234-1234567890ab';
 const base={provider:'deterministic',action:'tab',recovery:0,taskId} as const;
 const report=diagnosticBuildReport('1.0',null,[
  {...base,stage:'planning',verification:'not_attempted',planningMode:'deterministic',candidateCount:0},
  {...base,stage:'execution',verification:'not_attempted',dispatchState:'dispatching',actionId:1,authorization:'admitted'},
  {...base,stage:'execution',verification:'verified',dispatchState:'verified',actionId:1,durationMs:18},
  {...base,stage:'completion',verification:'not_attempted',endToEndMs:121},
 ]);
 expect(report.metrics).toMatchObject({endToEndMs:121,maxCandidates:0,authorizationEvidence:{admitted:1,blocked:0},
  timingMs:{deterministicInvocation:{samples:1,p95:18}}});
});
