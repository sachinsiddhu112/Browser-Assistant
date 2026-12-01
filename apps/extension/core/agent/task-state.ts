import type {AgentContext,AgentDecision,AgentTaskState} from '@browser-assistant/shared';

type Action=AgentDecision['kind'];
type Requirement='navigate'|'draft'|'send_prompt';
type Receipt={actionId:number;kind:Action;observationId:string};
type Status='running'|'waiting_approval'|'recovering'|'verified'|'partial'|'blocked'|'cancelled';
const navigation=/^(?:(?:please|could you|can you|would you)\s+)*(?:open(?: up)?|go to|launch|visit|navigate to|(?:pull|bring) up|take me to)\s+/i;
const follow=/\b(?:and(?: then)?|then|after that)\s+(?:please\s+)?(ask|prompt|send|submit|draft|type|enter)\b/i;
const directDraft=/^(?:(?:please|could you|can you|would you)\s+)*(?:draft|type|enter|fill)\b/i;

/** Goal text establishes scope. Only successful browser dispatch may add a receipt. */
export class TaskState {
 readonly receipts:Receipt[]=[];
 readonly required:Requirement[];
 status:Status='running';
 constructor(goal:string){
  const next=navigation.test(goal)?follow.exec(goal):null;
  this.required=next?['navigate','draft',...(/^(?:ask|prompt|send|submit)$/i.test(next[1])?['send_prompt' as const]:[])]:
   directDraft.test(goal)?['draft']:[];
 }
 get phase():AgentTaskState['phase']{
  return this.has('send_prompt')?'sent':this.has('draft')?'drafted':this.has('navigate')?'navigated':
   this.has('resolve_site')||this.has('resolve')?'resolved':'start';
 }
 has(kind:Action){return this.receipts.some(receipt=>receipt.kind===kind)}
 get active(){return this.required.find(kind=>!this.has(kind))}
 get objective():AgentTaskState['objective']{
  return this.required.includes('send_prompt')?'ai_prompt':this.active==='navigate'?'navigation':this.required.includes('draft')?'draft':'page_task';
 }
 verify(kind:Action,observationId:string,actionId:number){
  this.receipts.push({actionId,kind,observationId});
 }
 available(observation:AgentContext['observation'],candidates:AgentContext['candidates'],cloud=false){
  const any=(kind:AgentContext['observation']['elements'][number]['kind'])=>observation.elements.some(element=>element.kind===kind);
  const actions:Action[]=['ask','finish','wait','tab','scroll'];
  if(!this.has('navigate')||!this.required.includes('navigate'))actions.push('resolve','resolve_site');
  if(candidates.length&&(!this.has('navigate')||!this.required.includes('navigate')))actions.push('navigate');
  if(any('editable')&&(!this.required.includes('navigate')||observation.elements.some(e=>e.kind==='editable'&&e.purpose!=='search'))&&!observation.mailbox&&this.active!=='navigate'&&this.active!=='send_prompt')actions.push('draft');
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
  // Named navigation plus a requested editor operation authorizes neither
  // a second navigation nor unrelated shortcuts while on that destination.
  if(this.required.includes('navigate')){
   const scoped:Action[]=this.active==='navigate'?['resolve','resolve_site','navigate','wait','ask','finish']:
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
   completedActions:[...new Set(this.receipts.map(r=>r.kind))].slice(-10)};
 }
 partial(){
  if(this.active==='navigate')return 'The requested website was not verified. No later action ran.';
  if(this.active==='draft')return (this.has('navigate')?'The site opened, but ':'')+'the requested draft was not verified.';
  if(this.active==='send_prompt')return 'Draft verified, not sent.';
  return undefined;
 }
}
