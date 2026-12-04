import {MAX_SECTION_LINKS,SECTION_LINK_OPERATION,canTransition,validateJournalEvent,type JournalEvent,type TaskScope} from './contracts';

type SessionAttempt=Pick<JournalEvent,'taskId'|'objectiveId'|'actionId'|'operation'|'phase'> & {
 objectiveRevision:number;objectiveVerified?:true;
};
const singleDispatch=new Set(['navigate','search','youtube_search','draft','send_prompt','open_link','play_media',
 'select_option','expand','return_resource','tab_close','research','application_lookup','youtube_play','mail_next','mail_thread_open']);
export const sessionAttemptsKey=(windowId:number)=>'assistant.dispatch.attempts.'+windowId;

/** Mandatory accounting for the unified tool loop, independent of history retention.
 * Does not authorize arguments by itself: the runtime and browser preflights still
 * check target, approval and capability. Only bounded execution metadata is saved. */
export class SessionAttempts {
 private readonly attempts=new Map<number,SessionAttempt>();
 constructor(private readonly scope:TaskScope,private readonly inheritedVerified:readonly string[]=[]){ }
 record(event:JournalEvent){
  validateJournalEvent(this.scope,event);
  const revision=event.objectiveRevision??1,prior=this.attempts.get(event.actionId);
  if(event.phase==='dispatching'){
   const current=event.objectives.find(o=>o.id===event.objectiveId);
   if(current?.dependsOn.some(dep=>!this.inheritedVerified.includes(dep)&&![...this.attempts.values()].some(a=>a.objectiveId===dep&&a.phase==='verified'&&a.objectiveVerified)))
    throw Error('A required objective has not been verified. No action ran.');
   if(prior||[...this.attempts.values()].some(row=>row.phase==='dispatching'||row.phase==='uncertain'))
    throw new Error('An earlier action may already have run. No action was repeated.');
   if(event.operation===SECTION_LINK_OPERATION&&[...this.attempts.values()].filter(row=>
    row.operation===event.operation&&row.objectiveId===event.objectiveId&&row.objectiveRevision===revision).length>=MAX_SECTION_LINKS)
    throw Error('The section navigation limit was reached. No page was opened.');
   if(singleDispatch.has(event.operation)&&[...this.attempts.values()].some(row=>
    row.phase==='verified'&&row.operation===event.operation&&row.objectiveId===event.objectiveId&&row.objectiveRevision===revision))
    throw new Error('That operation already ran for this objective. No action was repeated.');
  }else if(!prior||prior.objectiveId!==event.objectiveId||prior.operation!==event.operation||prior.objectiveRevision!==revision||
   !canTransition(prior.phase,event.phase))throw new Error('The action outcome does not match this dispatch.');
  this.attempts.set(event.actionId,{taskId:event.taskId,actionId:event.actionId,operation:event.operation,
   objectiveId:event.objectiveId,objectiveRevision:revision,phase:event.phase,...(event.phase==='verified'&&event.objectiveVerified?{objectiveVerified:true as const}:{})});
 }
 snapshot(){
  return {taskId:this.scope.taskId,attempts:[...this.attempts.values()].map(attempt=>({...attempt}))};
 }
}
