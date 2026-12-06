import type {Diagnostic} from './diagnostics';

type Event=Pick<Diagnostic,'taskId'|'actionId'|'stage'|'dispatchState'|'terminalReason'|'durationMs'|'endToEndMs'|
 'providerDecisions'|'deterministicDecisions'|'recovery'|'observedItemCount'|'eligibleControls'|'objectiveRevision'|'outcomeAttempt'|
 'candidateCount'|'requestedPosition'|'authorization'|'provider'|'plannerRequest'|'processorRequest'|'contextBytes'|'code'|'objectiveId'|'discoveryKind'|'verification'>&{action:string};

/** Measures only the bounded retained diagnostic stream, not an entire session. */
export function diagnosticMetrics(events:readonly Event[]){
 const attempts=new Map<string,Event>();
 const conflictingAttempts=new Set<string>();
 const started=new Set<string>(),identities=new Map<string,Set<string>>();
 const repeatedReservations=new Set<string>(),reservationAfterTerminal=new Set<string>();
 let unboundDispatchEvents=0;
 for(const event of events){
  if(!event.dispatchState||event.stage!=='execution')continue;
  if(!event.taskId||event.actionId===undefined){unboundDispatchEvents++;continue}
  const key=[event.taskId,event.actionId,event.objectiveId??'-',event.objectiveRevision??'-',event.action].join(':');
  const actionKey=[event.taskId,event.actionId].join(':');
  const keys=identities.get(actionKey)??new Set<string>();keys.add(key);identities.set(actionKey,keys);
  const prior=attempts.get(key);
  if(event.dispatchState==='dispatching'){
   if(started.has(key))repeatedReservations.add(key);
   if(prior&&prior.dispatchState!=='dispatching')reservationAfterTerminal.add(key);
   started.add(key);
  }
  if(!prior||prior.dispatchState==='dispatching')attempts.set(key,event);
  else if(event.dispatchState!=='dispatching'&&event.dispatchState!==prior.dispatchState)conflictingAttempts.add(key);
 }
 // A single attempt identity cannot change its objective, revision or capability.
 // Retained logs may be truncated; missing reservation evidence is not proof
 // that dispatch lacked authorization.
 // A second reservation is contradictory even when its later terminal
 // phase repeats. Count these as retained evidence conflicts, not proof
 // that a second physical browser effect occurred.
 for(const key of [...repeatedReservations,...reservationAfterTerminal])conflictingAttempts.add(key);
 const identityConflicts=[...identities.values()].filter(keys=>keys.size>1);
 for(const keys of identityConflicts)for(const key of keys)conflictingAttempts.add(key);
 const terminalAttempts=[...attempts].flatMap(([key,event])=>conflictingAttempts.has(key)?[]:[event]);
 const terminalWithoutReservation=[...attempts].filter(([key,event])=>
  !conflictingAttempts.has(key)&&event.dispatchState!=='dispatching'&&!started.has(key)).length;
 const counts={verified:0,uncertain:0,not_dispatched:0,dispatching:0};
 for(const {dispatchState:phase} of terminalAttempts)if(phase)counts[phase]++;
 const durations=(samples:readonly Event[])=>{
  const sorted=samples.flatMap(event=>event.durationMs===undefined?[]:[event.durationMs]).sort((a,b)=>a-b);
  const at=(fraction:number)=>sorted[Math.ceil(sorted.length*fraction)-1]??null;
  return {samples:sorted.length,p50:at(.50),p95:at(.95),max:sorted.at(-1)??null};
 };
 const discovery=(kind:NonNullable<Event['discoveryKind']>)=>{
  const rows=terminalAttempts.filter(event=>event.discoveryKind===kind);
  return {attempts:rows.length,verified:rows.filter(e=>e.dispatchState==='verified').length,
   uncertain:rows.filter(e=>e.dispatchState==='uncertain').length,
   notDispatched:rows.filter(e=>e.dispatchState==='not_dispatched').length,
   inFlight:rows.filter(e=>e.dispatchState==='dispatching').length,durationMs:durations(rows)};
 };
 const measuredPublic=events.filter(e=>e.provider==='cloud'&&e.stage==='planning'&&(e.plannerRequest==='cloud_step'||e.plannerRequest==='cloud_objectives'));
 const measuredLocal=events.filter(e=>e.provider==='on-device'&&e.stage==='planning'&&(e.plannerRequest==='on_device_step'||e.plannerRequest==='on_device_objectives'));
 const summaryPublic=events.filter(e=>e.provider==='cloud'&&e.stage==='execution'&&e.processorRequest==='cloud_summary');
 const summaryLocal=events.filter(e=>e.provider==='on-device'&&e.stage==='execution'&&e.processorRequest==='on_device_summary');
 const sizedLocal=measuredLocal.filter(e=>e.contextBytes!==undefined);
 const sizedLocalSummary=summaryLocal.filter(e=>e.contextBytes!==undefined);
 const sized=measuredPublic.filter(e=>e.contextBytes!==undefined);
 const sizedSummary=summaryPublic.filter(e=>e.contextBytes!==undefined);
 const sizes=(requests:typeof sized)=>requests.length?{samples:requests.length,
  total:requests.reduce((n,e)=>n+e.contextBytes!,0),max:Math.max(...requests.map(e=>e.contextBytes!))}:null;
 const last=events.findLast(e=>e.stage==='completion'&&e.terminalReason);
 const max=(select:(e:Event)=>number|undefined)=>events.reduce<number|null>((acc,e)=>{
  const next=select(e);
  return next===undefined?acc:Math.max(acc??next,next);
 },null);
 return {
  scope:'retained_events' as const,eventCount:events.length,terminal:last?.terminalReason??null,durationMs:last?.durationMs??null,
  endToEndMs:events.findLast(e=>e.endToEndMs!==undefined)?.endToEndMs??null,
  dispatchAttempts:counts,unboundDispatchEvents,conflictingDispatchAttempts:conflictingAttempts.size,
  conflictingActionIdentities:identityConflicts.length,terminalWithoutRetainedReservation:terminalWithoutReservation,
  repeatedReservationIdentities:repeatedReservations.size,reservationAfterTerminal:reservationAfterTerminal.size,
  timingMs:{
   observation:durations(events.filter(e=>e.stage==='observation')),
   deterministicPlanning:durations(events.filter(e=>e.stage==='planning'&&e.provider==='deterministic')),
   onDevicePlanning:durations(events.filter(e=>e.stage==='planning'&&e.provider==='on-device')),
   cloudPlanning:durations(events.filter(e=>e.stage==='planning'&&e.provider==='cloud')),
   invocation:durations(terminalAttempts.filter(e=>e.dispatchState!=='dispatching')),
   deterministicInvocation:durations(terminalAttempts.filter(e=>e.provider==='deterministic'&&e.dispatchState!=='dispatching')),
  },
  discovery:{scroll:discovery('scroll'),loadMore:discovery('load_more'),catalogPage:discovery('catalog_page')},
  authorizationEvidence:{
   admitted:events.filter(e=>e.authorization==='admitted').length,
   blocked:events.filter(e=>e.authorization==='blocked').length,
  },
  maxCandidates:max(e=>e.candidateCount),maxRequestedPosition:max(e=>e.requestedPosition),
  retainedAuthorizationStops:events.filter(e=>e.stage==='authorization'&&e.verification==='stopped').length,
  retainedVerificationStops:events.filter(e=>e.stage==='verification'&&e.verification==='stopped').length,
  retainedPlannerRequestEvents:{cloud:measuredPublic.length,onDevice:measuredLocal.length},
  retainedSummaryRequestEvents:{cloud:summaryPublic.length,onDevice:summaryLocal.length},
  publicPlannerBodyBytes:sizes(sized),publicSummaryBodyBytes:sizes(sizedSummary),
  onDevicePlannerBodyBytes:sizes(sizedLocal),onDeviceSummaryBodyBytes:sizes(sizedLocalSummary),
  providerDecisions:max(e=>e.providerDecisions),deterministicDecisions:max(e=>e.deterministicDecisions),
  recoveryBudgetUsed:max(e=>e.recovery),maxObservedItems:max(e=>e.observedItemCount),
  maxEligibleControls:max(e=>e.eligibleControls),maxObjectiveRevision:max(e=>e.objectiveRevision),
  maxOutcomeAttempt:max(e=>e.outcomeAttempt),
 };
}
