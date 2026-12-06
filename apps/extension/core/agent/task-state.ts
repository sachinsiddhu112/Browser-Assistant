import {objectiveClauseMask,type AgentContext,type AgentDecision,type AgentTaskState} from '@browser-assistant/shared';
import {validateObjectivePlan,verifiesCapability,type CapabilityRequirement} from './capabilities';
import type {TabObjective} from './browser-objectives';
import type {BoundObjective} from './objective-authority';
import type {PublicSearchAuthority} from './search-authority';
import {destinationFollowUp,groundedDestination} from './site-resolver';
import {parseNamedSite,parseSiteIntent,type SiteIntent} from '../site-intent';

type Action=AgentDecision['kind'];
type Requirement=CapabilityRequirement;
type EvidenceAction=Action|'list_items'|'mail_applications'|'page_summary';
export type TaskScope={ordinalDiscovery?:boolean;modelObjectives?:readonly BoundObjective[];tabPlan?:readonly TabObjective[];standaloneNavigation?:boolean;authorizedSearch?:PublicSearchAuthority;requiredNavigation?:boolean;mailApplications?:boolean;list?:{expectedCount:number;requiresSearch:boolean};contextualAction?:'open_link'|'play_media'};
type Objective={id:string;dependsOn:readonly string[];requirement:Requirement;target?:string;
 status:'pending'|'in_progress'|'verified'|'partial'|'blocked'};
type Receipt={actionId:number;kind:EvidenceAction;observationId:string;objectiveId?:string;read?:true;browserTabId?:number};
type Status='running'|'waiting_approval'|'recovering'|'verified'|'partial'|'blocked'|'cancelled';
const navigation=/^(?:(?:please|could you|can you|would you)\s+)*(?:open(?: up)?|go to|launch|visit|navigate to|(?:pull|bring) up|take me to)\s+/i;
const follow=/\b(?:and(?: then)?|then|after that)\s+(?:please\s+)?(ask|prompt|send|submit|draft|type|enter)\b/i;
// Verification here is a read of the response to the newly approved send,
// not a second browser action or permission to infer a send from draft prose.
function explicitDraftSendChain(tail:string|undefined){
 if(!tail)return false;
 const source=tail.trim().replace(/[.!?]+$/,'');
 const mask=objectiveClauseMask(source);
 if(mask===undefined)return false;
 const separator=/[,;]\s*(?:(?:and\s+)?then\s+|and\s+)?(?=(?:please\s+)?(?:send|submit|verify|check|confirm)\b)|\s+(?:and(?: then)?|then|after that)\s+(?=(?:please\s+)?(?:send|submit|verify|check|confirm)\b)/gi;
 const clauses:string[]=[];
 let start=0;
 for(const match of mask.matchAll(separator)){
  clauses.push(source.slice(start,match.index));
  start=match.index+match[0].length;
 }
 clauses.push(source.slice(start));
 return (clauses.length===2||clauses.length===3)&&
  /^(?:please\s+)?(?:draft|type|enter|write)\s+(?:a|the|this)\s+prompt\b/i.test(clauses[0])&&
  /^(?:please\s+)?(?:send|submit)\s+(?:it|(?:the|this)\s+prompt)$/i.test(clauses[1])&&
  (clauses.length===2||/^(?:please\s+)?(?:verify|check|confirm)\s+(?:that\s+)?(?:a|the|an)\s+(?:new\s+)?response\s+(?:(?:is|was|has been)\s+generated|(?:has\s+)?finished)$/i.test(clauses[2]));
}
const directDraft=/^(?:(?:please|could you|can you|would you)\s+)*(?:draft|type|enter|fill)\b/i;

/** A narrow explicit multi-site case. Each clause must independently authorize
 * a valid literal destination. Do not infer destinations from follow-up text. */
export function explicitDestinationSequence(goal:string):SiteIntent[]{
 const parts=goal.trim().split(/(?:,\s*then\s+|\s+(?:and then|then|and)\s+)/i);
 if(parts.length<2||parts.length>4)return [];
 const sites=parts.map(part=>parseSiteIntent(part));
 if(sites.some(site=>!site||site.goal)||new Set(sites.map(site=>site?.url)).size!==sites.length)return [];
 return sites as SiteIntent[];
}

/** Phase 1: mandatory outcomes for explicit navigation and recognized draft/send.
 * No model output is allowed to create authority or mark an objective verified. */
export class TaskState {
 readonly receipts:Receipt[]=[];
 readonly objectives:Objective[];
 status:Status='running';
 private verifiedCandidates=new Set<string>();
 private deferredReads=new Set<string>();
 private modelDriven=false;
 private ordinalDiscovery=false;
 constructor(goal:string,targets:readonly string[]=[],scope:TaskScope={}){
  this.ordinalDiscovery=scope.ordinalDiscovery===true;
  if(scope.modelObjectives?.length){
   this.modelDriven=true;
   this.objectives=validateObjectivePlan(scope.modelObjectives).map((o,i)=>({...o,status:i?'pending':'in_progress'}));
   return;
  }
  const followUp=groundedDestination(goal)?.follow;
  const approvedPromptChain=explicitDraftSendChain(followUp??goal);
  const next=navigation.test(goal)?follow.exec(goal):null;
  const site=parseSiteIntent(goal);
  const required:Requirement[]=scope.tabPlan?.length?scope.tabPlan.flatMap(({count})=>Array<Requirement>(count).fill('tab')):scope.mailApplications?(scope.standaloneNavigation?['navigate','mail_applications']:['mail_applications']):scope.standaloneNavigation?['navigate']:scope.list?(scope.list.requiresSearch?['catalog_search','list_items']:['list_items']):
   scope.contextualAction?[scope.contextualAction]:targets.length?targets.map(()=> 'navigate' as const):
   approvedPromptChain?(followUp?['navigate','draft','send_prompt']:['draft','send_prompt']):
   next?['navigate','draft',...(/^(?:ask|prompt|send|submit)$/i.test(next[1])?['send_prompt' as const]:[])]:
   directDraft.test(goal)?['draft']:site&&!site.goal||parseNamedSite(goal)?['navigate']:[];
  if(!scope.tabPlan?.length&&!scope.contextualAction&&scope.requiredNavigation&&!required.includes('navigate'))required.unshift('navigate');
  if(scope.authorizedSearch&&!required.includes('catalog_search')){
   const after=required.lastIndexOf('navigate')+1;
   required.splice(after,0,'catalog_search');
  }
  if(scope.authorizedSearch?.result)required.push(scope.authorizedSearch.result.action==='play'?'play_media':'open_link');
  if(scope.authorizedSearch&&!scope.authorizedSearch.result&&!scope.list&&scope.authorizedSearch.hasFollowUp||
   !scope.authorizedSearch&&!scope.mailApplications&&!approvedPromptChain&&required.includes('navigate')&&followUp&&!(targets.length>1)&&
   (destinationFollowUp(followUp)||!scope.mailApplications&&!scope.list&&!scope.contextualAction&&!(next&&required.includes('draft'))))
   required.push('unverified_follow_up');
  this.objectives=validateObjectivePlan(required.map((requirement,i)=>({id:'o'+(i+1),dependsOn:i?['o'+i]:[],requirement,
   ...(targets[i]?{target:targets[i]}:{})}))).map((objective,i)=>({...objective,status:i?'pending':'in_progress'}));
 }
 get required(){return this.objectives.map(o=>o.requirement)}
 get phase():AgentTaskState['phase']{
  return this.has('send_prompt')?'sent':this.has('draft')?'drafted':this.has('navigate')?'navigated':
   this.has('resolve_site')||this.has('resolve')?'resolved':'start';
 }
 has(kind:EvidenceAction){return this.receipts.some(receipt=>receipt.kind===kind)}
 get current(){return this.objectives.find(o=>o.status!=='verified'&&!this.deferredReads.has(o.id)&&o.dependsOn.every(id=>this.objectives.some(dep=>dep.id===id&&dep.status==='verified')))}
 deferReadForIndependentWork(id:string,nextId:string){
  const current=this.current,next=this.objectives.find(o=>o.id===nextId);
  if(current?.id!==id||current.requirement!=='summarize_page'||next?.requirement!=='summarize_page'||next.status!=='pending'||
     !next.dependsOn.every(dep=>this.objectives.some(row=>row.id===dep&&row.status==='verified')))return false;
  const following=this.objectives.find(o=>o.id!==id&&o.status!=='verified'&&!this.deferredReads.has(o.id)&&
   o.dependsOn.every(dep=>this.objectives.some(row=>row.id===dep&&row.status==='verified')));
  if(following?.id!==next.id)return false;
  this.deferredReads.add(id);current.status='partial';next.status='in_progress';
  return true;
 }
 get active(){return this.current?.requirement}
 get objective():AgentTaskState['objective']{
  return this.required.includes('send_prompt')?'ai_prompt':this.active==='navigate'?'navigation':this.required.includes('draft')?'draft':'page_task';
 }
 get navigationComplete(){return this.required.includes('navigate')&&!this.objectives.some(o=>o.requirement==='navigate'&&o.status!=='verified')}
 alreadyNavigated(candidate:string){return this.verifiedCandidates.has(candidate)}
 candidatesFor(candidates:AgentContext['candidates']){
  const target=this.current?.target;
  return candidates.filter(candidate=>!this.alreadyNavigated(candidate.id)&&(!target||candidate.id===target));
 }
 verify(kind:EvidenceAction,observationId:string,actionId:number,candidate?:string,contextualTargetVerified=false,read=false,browserTabId?:number){
  const active=this.current;
  const matches=!!active&&verifiesCapability(active.requirement,kind);
  const fills=active&&matches&&(!active.target||candidate===active.target)&&
   !(kind==='navigate'&&candidate&&this.alreadyNavigated(candidate))&&
   (!(kind==='open_link'||kind==='play_media')||contextualTargetVerified);
  this.receipts.push({actionId,kind,observationId,...(active?{objectiveId:active.id}:{}),...(read?{read:true}:{}),...(browserTabId===undefined?{}:{browserTabId})});
  if(kind==='navigate'&&candidate)this.verifiedCandidates.add(candidate);
  if(fills){active.status='verified';if(this.current)this.current.status='in_progress'}
  return this.receipts.at(-1)!;
 }
 complete(status:'verified'|'partial'|'blocked'|'cancelled'){
  this.status=status==='verified'&&this.current?'partial':status;
  if(this.current)this.current.status=status==='blocked'||status==='cancelled'?'blocked':'partial';
 }
 available(observation:AgentContext['observation'],candidates:AgentContext['candidates'],cloud=false){
  const any=(kind:AgentContext['observation']['elements'][number]['kind'])=>observation.elements.some(element=>element.kind===kind);
  const actions:Action[]=['ask','finish','wait','scroll'];
  if(this.active==='tab')actions.push('tab');
  if(!this.navigationComplete&&!this.current?.target)actions.push('resolve','resolve_site');
  if(this.candidatesFor(candidates).length&&!this.navigationComplete)actions.push('navigate');
  if(any('editable')&&(!this.required.includes('send_prompt')||observation.elements.some(e=>e.kind==='editable'&&e.purpose==='composer'))&&!observation.mailbox&&this.active!=='navigate'&&this.active!=='send_prompt')actions.push('draft');
  if(observation.canSend&&this.has('draft')&&!this.has('send_prompt'))actions.push('send_prompt');
  if(any('select'))actions.push('select_option');
  if(any('disclosure'))actions.push('expand');
  if(any('link'))actions.push('open_link');
  if(observation.items?.length)actions.push('resolve_item');
  if(observation.items?.some(item=>item.kind==='video'))actions.push('play_media');
  actions.push('search','youtube_search','research','youtube_play');
  if(!cloud){
   actions.push('application_lookup');
   if(observation.mailbox)actions.push('mail_preview','mail_find');
   if(observation.mailContinuation)actions.push('mail_next');
  }
  if(this.modelDriven&&this.active){
   const allowed:Record<Requirement,readonly Action[]>={
    navigate:['resolve','resolve_site','navigate'],tab:['tab'],draft:['draft'],send_prompt:['send_prompt'],
    catalog_search:['search','youtube_search'],list_items:[],summarize_page:[],compare_repositories:[],open_link:['resolve_item','open_link'],
    play_media:['resolve_item','play_media'],unverified_follow_up:[],mail_applications:[],
   };
   return actions.filter(kind=>kind==='ask'||kind==='finish'||kind==='wait'||allowed[this.active!].includes(kind)||
    this.ordinalDiscovery&&kind==='scroll'&&(this.active==='open_link'||this.active==='play_media'));
  }
  if(this.active==='navigate')return actions.filter(kind=>kind==='resolve'||kind==='resolve_site'||kind==='navigate'||kind==='wait'||kind==='ask'||kind==='finish');
  if(this.active==='catalog_search')return actions.filter(kind=>['search','youtube_search','ask','finish','wait'].includes(kind));
  if(this.active==='open_link'||this.active==='play_media')return actions.filter(kind=>kind===this.active||kind==='resolve_item'||kind==='ask'||kind==='finish'||kind==='wait'||this.ordinalDiscovery&&kind==='scroll');
  if(this.required.includes('list_items')){
   const allowed:Action[]=['ask','finish','wait'];
   return actions.filter(kind=>allowed.includes(kind));
  }
  if(this.required.includes('open_link')||this.required.includes('play_media')){
   const allowed:Action[]=['resolve_item','ask','finish','wait'];
   return actions.filter(kind=>allowed.includes(kind));
  }
  if(this.active==='tab')return actions.filter(kind=>kind==='tab'||kind==='ask'||kind==='finish');
  if(this.active!=='unverified_follow_up'&&this.required.includes('navigate')&&(this.current||this.required.includes('draft'))){
   const scoped:Action[]=
    this.active==='draft'?['draft','wait','ask','finish']:
    this.active==='send_prompt'?['send_prompt','wait','ask','finish']:['wait','ask','finish'];
   return actions.filter(kind=>scoped.includes(kind));
  }
  return actions;
 }
 projection(observation:AgentContext['observation'],candidates:AgentContext['candidates'],cloud=false):AgentTaskState{
  const availableActions=this.available(observation,candidates,cloud);
  const readiness=this.active==='draft'&&!availableActions.includes('draft')||this.active==='send_prompt'&&!availableActions.includes('send_prompt')?'waiting' as const:'ready' as const;
  return {objective:this.objective,phase:this.phase,readiness,availableActions,
   completedActions:[...new Set(this.receipts.flatMap(r=>r.kind==='list_items'||r.kind==='mail_applications'||r.kind==='page_summary'?[]:[r.kind]))].slice(-10)};
 }
 partial(){
  if(this.active==='tab')return 'Not all requested tab operations could be verified.';
  if(this.active==='unverified_follow_up'&&this.modelDriven)return 'I couldn’t validate the remaining requested operation. No unsupported action was run.';
  if(this.active==='unverified_follow_up')return (this.has('search')||this.has('youtube_search')?'The search results opened':'The website opened')+', but I couldn’t verify the remaining requested work.';
  if(this.active==='navigate')return this.has('navigate')?'A requested site opened, but a later destination was not verified.':'The requested website was not verified. No later action ran.';
  if(this.active==='draft')return (this.has('navigate')?'The site opened, but ':'')+'the requested draft was not verified.';
  if(this.active==='send_prompt')return 'Draft verified, not sent.';
  if(this.active==='catalog_search')return 'I couldn’t verify that the requested search results opened.';
  if(this.active==='summarize_page')return 'A summary could not be verified against the requested page.';
  if(this.active==='list_items')return 'I couldn’t verify the requested items in the visible list.';
  if(this.active==='open_link')return 'I couldn’t verify that the previously listed item opened.';
  if(this.active==='play_media')return 'I couldn’t verify playback of the previously listed item.';
  return undefined;
 }
}
