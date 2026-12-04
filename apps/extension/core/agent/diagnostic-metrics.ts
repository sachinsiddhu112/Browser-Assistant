import type {Diagnostic} from './diagnostics';

type Event=Pick<Diagnostic,'taskId'|'actionId'|'stage'|'dispatchState'|'terminalReason'|'durationMs'|
 'providerDecisions'|'deterministicDecisions'|'recovery'|'observedItemCount'|'eligibleControls'|'objectiveRevision'|'outcomeAttempt'|'plannerRequest'|'contextBytes'>&{action:string};

/** Measures only the bounded retained diagnostic stream, not an entire session. */
export function diagnosticMetrics(events:readonly Event[]){
 const attempts=new Map<string,NonNullable<Event['dispatchState']>>();
 let unboundDispatchEvents=0;
 for(const event of events){
  if(!event.dispatchState)continue;
  if(!event.taskId||event.actionId===undefined){unboundDispatchEvents++;continue}
  const key=event.taskId+':'+event.actionId+':'+event.action;
  const prior=attempts.get(key);
  if(!prior||prior==='dispatching')attempts.set(key,event.dispatchState);
 }
 const counts={verified:0,uncertain:0,not_dispatched:0,dispatching:0};
 for(const phase of attempts.values())counts[phase]++;
 const measuredPublic=events.filter(e=>e.stage==='planning'&&(e.plannerRequest==='cloud_step'||e.plannerRequest==='cloud_objectives'));
 const measuredLocal=events.filter(e=>e.stage==='planning'&&(e.plannerRequest==='on_device_step'||e.plannerRequest==='on_device_objectives'));
 const sized=measuredPublic.filter(e=>e.contextBytes!==undefined);
 const last=events.findLast(e=>e.stage==='completion'&&e.terminalReason);
 const max=(select:(e:Event)=>number|undefined)=>events.reduce<number|null>((acc,e)=>{
  const next=select(e);
  return next===undefined?acc:Math.max(acc??next,next);
 },null);
 return {
  scope:'retained_events' as const,eventCount:events.length,terminal:last?.terminalReason??null,durationMs:last?.durationMs??null,
  dispatchAttempts:counts,unboundDispatchEvents,
  retainedPlannerRequestEvents:{cloud:measuredPublic.length,onDevice:measuredLocal.length},
  publicPlannerBodyBytes:sized.length?{samples:sized.length,total:sized.reduce((n,e)=>n+e.contextBytes!,0),
   max:Math.max(...sized.map(e=>e.contextBytes!))}:null,
  providerDecisions:max(e=>e.providerDecisions),deterministicDecisions:max(e=>e.deterministicDecisions),
  recoveryBudgetUsed:max(e=>e.recovery),maxObservedItems:max(e=>e.observedItemCount),
  maxEligibleControls:max(e=>e.eligibleControls),maxObjectiveRevision:max(e=>e.objectiveRevision),
  maxOutcomeAttempt:max(e=>e.outcomeAttempt),
 };
}
