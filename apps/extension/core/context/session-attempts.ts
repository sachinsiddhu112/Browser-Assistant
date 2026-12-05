import {MAX_ACTIONS,MAX_SECTION_LINKS,SECTION_LINK_OPERATION,ZOOM_SETTINGS_OPERATION,MEDIA_NAVIGATION_OPERATION,canTransition,validateJournalEvent,type JournalEvent,type TaskScope} from './contracts';

type SessionAttempt=Pick<JournalEvent,'taskId'|'objectiveId'|'actionId'|'operation'|'phase'> & {
 objectiveRevision:number;objectiveVerified?:true;
};
const singleDispatch=new Set(['tab','undo_tab','navigate','search','youtube_search','draft','send_prompt','open_link','play_media',
 'select_option','expand','return_resource','tab_close','research','application_lookup','youtube_play','mail_next','mail_thread_open','reviewed_video_navigate','reviewed_media_play']);
// These mutations must not repeat for the same objective simply because it was revised.
const neverReplayAcrossRevision=new Set(['tab','undo_tab','draft','send_prompt','select_option','expand','tab_close','mail_next','mail_thread_open','reviewed_video_navigate','reviewed_media_play']);
// These receipts account for intermediate browser effects, not the enclosing read.
const auxiliaryDispatch=new Map<string,{requirements:readonly string[];limit:number}>([
 [MEDIA_NAVIGATION_OPERATION,{requirements:['play_media'],limit:1}],
 [ZOOM_SETTINGS_OPERATION,{requirements:['tab'],limit:1}],
 [SECTION_LINK_OPERATION,{requirements:['summarize_page'],limit:MAX_SECTION_LINKS}],
 ['discovery_scroll',{requirements:['list_items','summarize_page'],limit:2}],
 ['mail_page_advance',{requirements:['mail_applications'],limit:2}],
 ['mail_native_search',{requirements:['mail_applications'],limit:1}],
]);
export const sessionAttemptsKey=(windowId:number)=>'assistant.dispatch.attempts.'+windowId;
// The legacy background and the side-panel agent own separate task identities.
// Keep the latest scoped snapshot for each lane rather than racing to overwrite it.
export const guidedSessionAttemptsKey=(windowId:number)=>'assistant.dispatch.attempts.guided.'+windowId;

export const routerSessionAttemptsKey=(windowId:number)=>'assistant.dispatch.attempts.router.'+windowId;
export const routerEffects=['router_tab_new','router_mute','router_zoom_settings','router_zoom','router_navigate','router_history','router_switch','router_type','router_scroll'] as const;
export type RouterEffect=typeof routerEffects[number];
export const playbackDispatchKey=(windowId:number)=>'assistant.dispatch.attempts.playback.'+windowId;
export const playbackEffects=['reviewed_video_navigate','reviewed_media_play'] as const;
export const siteLookupDispatchKey=(windowId:number)=>'assistant.dispatch.attempts.site-lookup.'+windowId;
const siteLookupEffects=['site_lookup_open','site_lookup_close'] as const;
export const researchDispatchKey=(windowId:number)=>'assistant.dispatch.attempts.research.'+windowId;
export const applicationDispatchKey=(windowId:number)=>'assistant.dispatch.attempts.application.'+windowId;
const researchEffects=['research_tab_create','research_navigate'] as const;
const applicationEffects=['application_tab_create','application_navigate'] as const;
export type ApplicationEffect=typeof applicationEffects[number];
export type ResearchEffect=typeof researchEffects[number];
const guidedEffects=['guided_scroll','guided_expand','guided_fill','guided_profile_fill','guided_open_link'] as const;
export type GuidedEffect=typeof guidedEffects[number];
// Standalone lanes allocate one objective per physical operation. Enforce
// at-most-once here as well as in the UI/router-specific guards.
for(const operation of [...routerEffects,...siteLookupEffects,...researchEffects,...applicationEffects,...guidedEffects]){
 singleDispatch.add(operation);
 neverReplayAcrossRevision.add(operation);
}
/** Recover only the bounded, trusted-format metadata of an interrupted guided
 * run. Never rehydrate a review, target, or executable action from storage. */
export function interruptedGuidedAttempts(value:unknown,taskId:string,lane:'guided'|'router'|'research'|'application'|'playback'|'site_lookup'='guided'){
 if(!value||typeof value!=='object'||!('taskId' in value)||value.taskId!==taskId||
    !('attempts' in value)||!Array.isArray(value.attempts)||value.attempts.length>MAX_ACTIONS)return;
 const effects:readonly string[]=lane==='guided'?guidedEffects:lane==='research'?researchEffects:lane==='application'?applicationEffects:lane==='playback'?playbackEffects:lane==='site_lookup'?siteLookupEffects:routerEffects;
 const attempts:SessionAttempt[]=[];
 let interrupted=false;
 for(const row of value.attempts){
  if(!row||row.actionId<=(attempts.at(-1)?.actionId??0)||row.taskId!==taskId||!Number.isInteger(row.actionId)||row.actionId<1||row.actionId>MAX_ACTIONS||
     lane==='playback'&&(row.operation!==playbackEffects[row.actionId-1]||
      row.actionId===2&&!(attempts[0]?.phase==='verified'&&attempts[0].objectiveVerified))||
     row.objectiveId!=='o'+row.actionId||row.objectiveRevision!==1||!effects.includes(row.operation)||
     !['dispatching','verified','not_dispatched','uncertain'].includes(row.phase))return;
  if(row.phase==='dispatching')interrupted=true;
  attempts.push({taskId,actionId:row.actionId,objectiveId:row.objectiveId,objectiveRevision:1,
   operation:row.operation,phase:row.phase==='dispatching'?'uncertain':row.phase,
   ...(row.phase==='verified'&&row.objectiveVerified===true?{objectiveVerified:true as const}:{})});
 }
 if(interrupted)return {taskId,attempts};
}
/** Mandatory accounting for the unified tool loop, independent of history retention.
 * Does not authorize arguments by itself: the runtime and browser preflights still
 * check target, approval and capability. Only bounded execution metadata is saved. */
export class SessionAttempts {
 private readonly attempts=new Map<number,SessionAttempt>();
 constructor(private readonly scope:TaskScope,private readonly inheritedVerified:readonly string[]=[]){ }
 record(event:JournalEvent){
  validateJournalEvent(this.scope,event);
  const revision=event.objectiveRevision??1,prior=this.attempts.get(event.actionId);
  const current=event.objectives.find(o=>o.id===event.objectiveId),auxiliary=auxiliaryDispatch.get(event.operation);
  if(auxiliary&&(!current||!auxiliary.requirements.includes(current.requirement)||event.objectiveVerified))
   throw Error('Invalid auxiliary action scope. The enclosing objective was not verified.');
  if(event.phase==='dispatching'){
   const rows=[...this.attempts.values()];
   const verified=(id:string,seen:ReadonlySet<string>,beforeAction:number):boolean=>{
    if(seen.has(id))return false;
    const spec=event.objectives.find(o=>o.id===id);
    if(!spec)return false;
    const attempts=rows.filter(row=>row.objectiveId===id);
    const latest=Math.max(0,...attempts.map(row=>row.objectiveRevision));
    // Once a local revision has started, inherited or older receipts
    // cannot verify that objective. A safe retry must earn a new receipt.
    if(latest===0)return this.inheritedVerified.includes(id)&&
     spec.dependsOn.every(dep=>verified(dep,new Set([...seen,id]),0));
    const proof=attempts.filter(row=>row.objectiveRevision===latest&&row.phase==='verified'&&row.objectiveVerified&&row.actionId<beforeAction)
     .sort((a,b)=>b.actionId-a.actionId)[0];
    return !!proof&&spec.dependsOn.every(dep=>verified(dep,new Set([...seen,id]),proof.actionId));
   };
   if(current?.dependsOn.some(dep=>!verified(dep,new Set(),event.actionId)))
    throw Error('A required objective has not been verified. No action ran.');
   if(current&&rows.some(row=>row.objectiveId===current.id&&row.objectiveRevision>revision))
    throw Error('An outdated objective revision cannot dispatch. No action ran.');
   if(prior||[...this.attempts.values()].some(row=>row.phase==='dispatching'||row.phase==='uncertain'))
    throw new Error('An earlier action may already have run. No action was repeated.');
   if(rows.some(row=>row.actionId>=event.actionId))
    throw Error('An outdated action identity cannot dispatch. No action ran.');
   if(auxiliary&&[...this.attempts.values()].filter(row=>
    row.operation===event.operation&&row.objectiveId===event.objectiveId&&
    (event.operation==='mail_native_search'||event.operation===ZOOM_SETTINGS_OPERATION||event.operation===MEDIA_NAVIGATION_OPERATION||row.objectiveRevision===revision)).length>=auxiliary.limit)
    throw Error(event.operation===SECTION_LINK_OPERATION?'The section navigation limit was reached. No page was opened.':
     'The auxiliary action limit was reached. No operation was attempted.');
   if((current||event.operation!=='tab'&&event.operation!=='undo_tab')&&singleDispatch.has(event.operation)&&[...this.attempts.values()].some(row=>
    row.phase==='verified'&&row.operation===event.operation&&row.objectiveId===event.objectiveId&&
    (row.objectiveRevision===revision||neverReplayAcrossRevision.has(event.operation))))
    throw new Error('That operation already ran for this objective. No action was repeated.');
  }else if(!prior||prior.objectiveId!==event.objectiveId||prior.operation!==event.operation||prior.objectiveRevision!==revision||
   !canTransition(prior.phase,event.phase))throw new Error('The action outcome does not match this dispatch.');
  this.attempts.set(event.actionId,{taskId:event.taskId,actionId:event.actionId,operation:event.operation,
   objectiveId:event.objectiveId,objectiveRevision:revision,phase:event.phase,...(event.phase==='verified'&&event.objectiveVerified?{objectiveVerified:true as const}:{})});
 }
 /** Chrome may terminate a worker after it issued a browser call. */
 interrupt(){
  for(const [id,attempt] of this.attempts)if(attempt.phase==='dispatching')
   this.attempts.set(id,{...attempt,phase:'uncertain'});
  return this.snapshot();
 }
 snapshot(){
  return {taskId:this.scope.taskId,attempts:[...this.attempts.values()].map(attempt=>({...attempt}))};
 }
}
