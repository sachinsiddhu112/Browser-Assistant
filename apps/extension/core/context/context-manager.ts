import {privateInferenceIntent} from '../agent/data-policy';
import {semanticOrdinalAnchor} from '../agent/semantic-ordinal';
import {localObjectiveProposal,namedItemIntent} from '../agent/objective-authority';
import {objectiveClauseMask,StructuredTurnIntent,type TurnIntentKind} from '@browser-assistant/shared';
import {chatSources,cloudConversation,modelContext,pendingQuestion,type PresentedCollection,type WorkingChat} from '../working-chat';
import {contextualOrdinal,historicalCollectionQualifier,contextualItemPhrase,ownedGuideReference} from '../agent/item-catalog';
import {currentRankReference} from '../agent/structured-rank';
import {readyChanges,type ReversibleTurn} from './reversible';
import {groundedDestination} from '../agent/site-resolver';
import {publicSearchAuthority} from '../agent/search-authority';
import {returnAndSelect} from './navigation-provenance';
import {retainedSourceReadIntent} from '../agent/retained-source-read';
import type {ContextJournal,TurnTaskRelation} from './contracts';
import {readResumeCommand} from './session-read-resume';

type WorkingTurn=WorkingChat['turns'][number];
export type TurnIntent=TurnIntentKind;
export type ReferenceCandidate={reference:string;kind:'turn'|'question'|'collection';objectives:readonly string[];collectionKind?:PresentedCollection['kind']};
export type ReferenceProposal={reference:string};
export type WorkingContextOptions={historicalPages?:ReadonlyMap<string,{title?:string;restoreUrl?:string}>;tabId?:number;documentId?:string;now?:number;maxAgeMs?:number;proposal?:ReferenceProposal;selectedByUser?:string;taskReferences?:ReadonlyMap<string,string>;pendingReferences?:ReadonlySet<string>};
export type WorkingContextResolution=
 |{status:'none'|'ambiguous';intent:TurnIntent;candidates:ReferenceCandidate[]}
 |{status:'selected';intent:TurnIntent;candidates:ReferenceCandidate[];chat:WorkingChat;turn:WorkingTurn;collections:PresentedCollection[]};
const MAX_CANDIDATES=5;
const MAX_LINKED_TURNS=6;
const DEFAULT_MAX_COLLECTION_AGE=5*60_000;
const currentPage=/\b(?:current|this) (?:page|tab)\b/i;
const itemSelection=/\b(?:open|go to|select|play|choose)\b/i;
const itemReference=/\b(?:first|second|third|fourth|fifth|last|(?:\d+(?:st|nd|rd|th)?))\s+(?:(?:one|search|video)\s+)?(?:items?|results?|links?|videos?|ones?)\b/i;
const previous=/\b(?:earlier|previous|you (?:showed|found|listed|opened)|from (?:the )?last|before)\b/i;
const pendingAnswer=/^(?:yes|no|ok(?:ay)?|sure|go ahead|continue|next|the (?:first|second|third) one)(?:[.!?]|\s|$)/i;
const termTokens=(value:string)=>[...new Set(value.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]{2,}/gu)??[])];
const stopTerms=new Set(['about','after','again','and','ask','before','change','changes','continue','correct','earlier','find','first','from','give','last','later','now','okay','one','open','please','previous','result','results','revert','second','show','showed','summarize','task','tell','that','the','them','then','there','third','this','use','using','want','what','when','where','which','write','you','your']);
const terms=(value:string)=>termTokens(value).filter(word=>!stopTerms.has(word));

/** Classification only: this never grants search or navigation authority.
 * A new search creates an in-task result scope, not an earlier collection. */
export function isSelfContainedSearchTask(input:string){
 const authored=objectiveClauseMask(input);
 if(authored===undefined||previous.test(authored)||/\b(?:undo|revert|reverse|instead of|go back|return to|switch back|continue|resume)\b/i.test(authored))return false;
 const destination=groundedDestination(input);
 if(destination?.explicitSite&&destination.follow&&publicSearchAuthority(destination.follow,undefined,true))return true;
 return !!publicSearchAuthority(input,undefined,true);
}

/** An explicit list and a consumer of the items just shown create references
 * in this turn, even when the working chat still contains older collections. */
function selfContainedPresentation(input:string){
 if(previous.test(input)||!(/\b(?:list|show)\b/i.test(input)&&/\b(?:just )?shown\b/i.test(input)))return false;
 const plan=localObjectiveProposal(input);
 return !!plan?.some((step,i)=>step.capability==='list_items'&&
  (plan[i+1]?.capability==='open_link'||plan[i+1]?.capability==='play_media'));
}

export function classifyWorkingTurn(chat:WorkingChat,input:string):TurnIntent{
 const named=namedItemIntent(input);
 if(named?.kind==='bound')return named.scope==='historical_collection'?'reference_previous_item':'new_task';
 if(named?.kind==='clarify')return 'new_task';
 if(readResumeCommand(input))return 'continue_task';
 if(/\b(?:undo|revert|reverse)\b/i.test(input))return 'undo_action';
 if(/\b(?:open (?:a|two|three|[0-9]+) new tabs?|search (?:google|youtube) for)\b/i.test(input)&&!previous.test(input))return 'new_task';
 // A fresh, explicitly grounded search creates its own collection. An ordinal
 // in a later clause cannot make that new collection a historical reference.
 if(currentRankReference(input)||semanticOrdinalAnchor(input)||isSelfContainedSearchTask(input)||selfContainedPresentation(input))return 'new_task';
 if(returnAndSelect(input)||retainedSourceReadIntent(input))return 'reference_previous_page';
 if(ownedGuideReference(input))return 'reference_previous_page';
 if(contextualOrdinal(input)||contextualItemPhrase(input)||itemSelection.test(input)&&itemReference.test(input)||/\b(?:the|that) (?:result|link|video) you (?:showed|found|listed)\b/i.test(input))return 'reference_previous_item';
 if(pendingQuestion(chat)&&(pendingAnswer.test(input)||/^(?:the|a|an)\s+[\p{L}\p{N} -]{2,70}[.!]?$/iu.test(input.trim()))&&!(/\b(?:new tab|new search|instead|then|open|search|click|scroll|send|undo|show|summari[sz]e)\b/i.test(input)))return 'clarification_answer';
 if(/\b(?:correct (?:the|that)|instead of|change (?:the|that|my)|replace (?:the|that|my))\b/i.test(input))return 'correct_task';
 if(/\b(?:go back|return|switch back) to\b/i.test(input)||previous.test(input)&&/\b(?:page|tab|site|website)\b/i.test(input))return 'reference_previous_page';
 if(/\b(?:what|which|when|where|why|how)\b/i.test(input)&&previous.test(input))return 'question_about_previous_work';
 if(/\b(?:continue|resume|remaining|finish (?:that|the)|draft you|the draft|the same|hit the button to|now (?:hit|click|send|submit))\b/i.test(input))return 'continue_task';
 return 'new_task';
}

/** Resolve relationship and reference scope independently. This is a local
 * interpretation of supported explicit phrases, not semantic authorization. */
export function resolveStructuredTurnIntent(chat:WorkingChat,input:string):StructuredTurnIntent{
 const relationship=classifyWorkingTurn(chat,input);
 const ordinal=contextualOrdinal(input);
 const named=namedItemIntent(input);
 const scope=named?.kind==='bound'?named.scope:relationship==='new_task'?(isSelfContainedSearchTask(input)||selfContainedPresentation(input)?'task_output':
  ordinal?.scope==='current'||semanticOrdinalAnchor(input)||currentPage.test(input)?'current_page':'none'):
  relationship==='continue_task'&&readResumeCommand(input)?'current_page':
  relationship==='reference_previous_page'?'previous_resource':
  relationship==='reference_previous_item'?(ordinal?.scope==='user_presented'?'user_presented':
   ordinal?.scope==='current'||currentPage.test(input)?'current_page':
   ordinal?.scope==='presented'||previous.test(input)?'historical_collection':'unresolved'):
  'none';
 return StructuredTurnIntent.parse({version:1,relationship,reference:{scope}});
}

function usableCollection(value:PresentedCollection|undefined,options:WorkingContextOptions,requireCurrent:boolean){
 if(!value)return;
 const age=(options.now??Date.now())-value.createdAt;
 if(age<0||age>(options.maxAgeMs??DEFAULT_MAX_COLLECTION_AGE))return;
 if(requireCurrent&&(options.tabId!==value.tabId||!options.documentId||options.documentId!==value.documentId))return;
 return value;
}

function relatedTurns(chat:WorkingChat,selected:WorkingTurn){
 // An explicit resumes link is the only evidence for carrying other turns.
 const byId=new Map(chat.turns.map(t=>[t.id,t])),ids=new Set<string>([selected.id]);
 let parent=selected.resumes;
 while(parent&&!ids.has(parent)&&ids.size<MAX_LINKED_TURNS){
  const turn=byId.get(parent);if(!turn)break;
  ids.add(parent);parent=turn.resumes;
 }
 return chat.turns.filter(t=>ids.has(t.id));
}

export function resolveWorkingContext(chat:WorkingChat,input:string,options:WorkingContextOptions={}):WorkingContextResolution{
 const {relationship:intent,reference:structuredReference}=resolveStructuredTurnIntent(chat,input);
 const retained=retainedSourceReadIntent(input);
 // Exact saved-read continuation uses a signed Run task checkpoint, not unrelated history.
 if(readResumeCommand(input)||!retained&&returnAndSelect(input)||retained?.kind==='provenance')return {status:'none',intent,candidates:[]};
 if(intent==='new_task'||intent==='undo_action')return {status:'none',intent,candidates:[]};
 const qualifier=historicalCollectionQualifier(input);
 const historicalTarget=retained?.kind==='historical'?retained.target:intent==='reference_previous_page'?
  /^(?:(?:please|okay|ok)[, ]+)*(?:go back|return|switch back) to (.{1,140}?)$/i.exec(input.trim())?.[1]:undefined;
 const reference=historicalTarget??input;
 const exactUrl=historicalTarget?.match(/https:\/\/[^\s<>"]+/i)?.[0]?.replace(/[),.;]+$/,'');
 const exactId=historicalTarget?.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i)?.[0];
 const topic=qualifier?termTokens(qualifier.topic):[];
 if(qualifier&&!topic.length)return {status:'none',intent,candidates:[]};
 const priorRead=retained?.kind==='historical'&&/\b(?:we|i) (?:were|was) reading (?:before|earlier)\b/i.test(reference);
 const query=terms(reference).filter(term=>!historicalTarget||
  !['page','tab','site','website','original',...(priorRead?['were','was','reading']:[])].includes(term));
 const named=namedItemIntent(input);
 const current=qualifier?false:named?.kind==='bound'?structuredReference.scope==='current_page':currentPage.test(reference);
 const historic=structuredReference.scope==='historical_collection'||previous.test(reference);
 const question=pendingQuestion(chat);
 const latest=chat.turns.at(-1);
 const eligible=chat.turns.flatMap((turn)=>{
  const collection=usableCollection(turn.note?.collection,options,current);
  if(qualifier){
   if(!collection||privateInferenceIntent(turn.input))return [];
   const search=publicSearchAuthority(turn.input,undefined,true);
   const authored=termTokens(search?.query??turn.input);
   if(!topic.every(word=>authored.includes(word)))return [];
  }
  const samePage=turn.note?.page?.tabId===options.tabId&&!!options.documentId&&turn.note?.page?.documentId===options.documentId;
  const resourceId=turn.note?.resourceId;
  const page=resourceId?options.historicalPages?.get(resourceId):undefined;
  const titleTerms=terms(page?.title??'');
  const evidence=historicalTarget?terms(turn.input):[...terms(turn.input),...terms(turn.note?.result??'')];
  const titleMatch=query.length>0&&query.every(word=>titleTerms.includes(word));
  const matches=query.filter(word=>evidence.includes(word)).length;
  if(historicalTarget&&(!resourceId||(exactId?resourceId!==exactId.toLowerCase():
      exactUrl?page?.restoreUrl!==exactUrl:!titleMatch&&matches!==query.length)))return [];
  if(priorRead&&(!turn.note?.objectiveKinds?.includes('page_task')||
     !turn.note.outcomeKinds?.some(outcome=>outcome.status==='verified')))return [];
  const earlier=historic||matches>0;
  if(intent==='clarification_answer'&&(!question||turn.id!==question.id&&turn.resumes!==question.id||turn.note?.kind!=='question'))return [];
  if(intent==='reference_previous_item'&&(!collection||!earlier&&!current&&turn.id!==latest?.id))return [];
  if(ownedGuideReference(input)&&(turn.id!==latest?.id||!turn.note?.resourceId))return [];
  if(intent==='reference_previous_page'&&!turn.note?.page&&!collection&&!turn.note?.verified?.length&&!turn.note?.resourceId)return [];
  if((intent==='continue_task'||intent==='correct_task')&&!turn.note)return [];
  if(current&&intent!=='reference_previous_item'&&!samePage)return [];
  const pendingMatch=intent==='continue_task'&&options.pendingReferences?.has(turn.id);
  if(intent==='continue_task'&&!historic&&!matches&&turn.id!==latest?.id&&!samePage&&!pendingMatch)return [];
  const score=qualifier?0:(intent==='clarification_answer'?10+Number(turn.id===latest?.id):0)+(titleMatch?query.length:matches)*10+(samePage&&current?4:0)+
   (turn.note?.outcomeKinds?.some(o=>o.status==='pending'||o.status==='partial')&&intent==='continue_task'?2:0)+(pendingMatch?4:0);
  const summary:ReferenceCandidate={reference:turn.id,kind:collection?'collection':turn.note?.kind==='question'?'question':'turn',
   objectives:turn.note?.objectiveKinds??[],...(collection?{collectionKind:collection.kind}:{})};
  return [{turn,collection,score,summary}];
 }).reverse().sort((a,b)=>b.score-a.score).slice(0,MAX_CANDIDATES);
 if(!qualifier&&!eligible.length&&intent==='reference_previous_item'&&!current&&!historic&&contextualOrdinal(input)&&/\bresults?\b/i.test(input)){
  // Expose choices, not a guessed winner, when independent result lists compete.
  const competing=new Map<string,typeof eligible[number]>();
  for(const turn of [...chat.turns].reverse()){
   const collection=usableCollection(turn.note?.collection,options,false);
   if(collection?.kind!=='search_results'||competing.has(collection.id))continue;
   competing.set(collection.id,{turn,collection,score:0,summary:{
    reference:turn.id,kind:'collection',objectives:turn.note?.objectiveKinds??[],collectionKind:collection.kind,
   }});
  }
  if(competing.size>1)eligible.push(...[...competing.values()].slice(0,MAX_CANDIDATES));
 }
 const candidates=eligible.map(c=>c.summary);
 if(!eligible.length)return {status:'none',intent,candidates};
 const user=options.selectedByUser&&eligible.find(c=>c.summary.reference===options.selectedByUser);
 if(options.selectedByUser&&!user)return {status:'ambiguous',intent,candidates};
 const proposed=options.proposal&&eligible.find(c=>c.summary.reference===options.proposal?.reference);
 if(options.proposal&&!proposed&&!user)return {status:'ambiguous',intent,candidates};
 const first=eligible[0];
 // Tie-breaking by recency alone cannot resolve differently scoped historical targets.
 if(!user&&!proposed&&eligible.slice(1).some(other=>other.score===first.score&&
   !(intent==='continue_task'&&options.taskReferences?.has(first.turn.id)&&options.taskReferences.get(first.turn.id)===options.taskReferences.get(other.turn.id))&&
   (!first.turn.note?.resourceId||first.turn.note.resourceId!==other.turn.note?.resourceId)&&
   (other.collection||first.collection?other.collection?.id!==first.collection?.id:
    (historicalTarget||(other.turn.resumes??other.turn.id)!==(first.turn.resumes??first.turn.id)))))
  return {status:'ambiguous',intent,candidates};
 // A model may rank other eligible summaries, but not overrule explicit matching evidence.
 if(!user&&proposed&&proposed.score<first.score)return {status:'ambiguous',intent,candidates};
 const selected=user||proposed||first;
 return {status:'selected',intent,candidates,chat:{id:chat.id,turns:relatedTurns(chat,selected.turn)},
  turn:selected.turn,collections:selected.collection?[selected.collection]:[]};
}

export function projectWorkingContext(resolution:WorkingContextResolution,provider:'local'|'cloud'){
 if(resolution.status!=='selected')return undefined;
 return provider==='cloud'?cloudConversation(resolution.chat,resolution.collections):modelContext(resolution.chat);
}

function workingProjection(resolved:WorkingContextResolution,minimal=false){
 const selected=resolved.status==='selected'?resolved:undefined;
 return {resolved,local:selected&&!minimal?modelContext(selected.chat):undefined,
  continuity:selected?cloudConversation(selected.chat,selected.collections):undefined,
  collections:selected?.collections??[],question:selected?pendingQuestion(selected.chat):undefined,
  sources:selected&&!minimal?chatSources(selected.chat):[]};
}
export function scopedWorkingContext(chat:WorkingChat,input:string,options:WorkingContextOptions={}){
 return workingProjection(resolveWorkingContext(chat,input,options),!!historicalCollectionQualifier(input));
}

export type ContextRelationshipReader=Pick<ContextJournal,'linksByTurn'|'linksByTask'|'listObjectives'|'receipts'>;
const executionRelation=new Set<TurnTaskRelation>(['originated','continued','corrected','clarified']);

/** Retrieve candidate links before selecting a reference. Fetch selected task details,
 * then join active objective revisions and verified receipts locally. Never
 * pass task IDs, attempts, or receipts to a planner. */
export async function resolveRunTaskContext(chat:WorkingChat,input:string,options:WorkingContextOptions={},
 history?:()=>Promise<ContextRelationshipReader|undefined>){
 let initial=resolveWorkingContext(chat,input,options);
 const minimal=!!historicalCollectionQualifier(input);
 const project=(resolved:WorkingContextResolution)=>workingProjection(resolved,minimal);
 if(!history||initial.status==='none'&&initial.intent!=='continue_task'||initial.intent==='new_task'||initial.intent==='undo_action'||readResumeCommand(input)||
    retainedSourceReadIntent(input)?.kind==='provenance')return project(initial);
 try{
  const repository=await history();
  if(!repository)return project(initial);
  const references=initial.intent==='continue_task'?chat.turns.map(t=>t.id):initial.candidates.map(c=>c.reference);
  const linksByTurn=new Map(await Promise.all(references.map(async turnId=>[turnId,(await repository.linksByTurn(chat.id,turnId)).filter(link=>link.turnId===turnId&&executionRelation.has(link.relation))] as const)));
  const taskReferences=new Map<string,string>();
  for(const [turnId,links] of linksByTurn){const ids=[...new Set(links.map(l=>l.taskId))];if(ids.length===1)taskReferences.set(turnId,ids[0])}
  const pendingReferences=new Set<string>();
  const desired=/\b(?:send|submit|hit the button)\b/i.test(input)?'send_prompt':/\b(?:summari[sz]e|summary)\b/i.test(input)?'summarize_page':/\b(?:list|results)\b/i.test(input)?'list_items':undefined;
  if(initial.intent==='continue_task'&&desired){
   const byTask=new Map<string,Awaited<ReturnType<ContextRelationshipReader['listObjectives']>>>();
   for(const [turnId,taskId] of taskReferences){
    if(!byTask.has(taskId))byTask.set(taskId,await repository.listObjectives({taskId,conversationId:chat.id,turnId}));
    const objectives=byTask.get(taskId)??[];
    if(objectives.some(o=>o.taskId===taskId&&o.requirement===desired&&o.status==='pending'&&o.dependsOn.every(d=>objectives.some(dep=>dep.taskId===taskId&&(dep.id===d||dep.id===taskId+':'+d)&&dep.status==='verified'))))pendingReferences.add(turnId);
   }
  }
  initial=resolveWorkingContext(chat,input,{...options,taskReferences,pendingReferences});
  if(initial.status!=='selected')return project(initial);
  const selectedLinks=linksByTurn.get(initial.turn.id)??[];
  const taskIds=[...new Set(selectedLinks.map(link=>link.taskId))];
  if(taskIds.length!==1)return project(initial);
  const scope={taskId:taskIds[0],conversationId:chat.id,turnId:initial.turn.id};
  const [links,objectives,receipts]=await Promise.all([
   repository.linksByTask(scope),repository.listObjectives(scope),repository.receipts(scope.taskId),
  ]);
  const verified=new Map(objectives.filter(row=>row.taskId===scope.taskId&&row.status==='verified').map(row=>[row.id,row.revision]));
  const evidencedTurns=new Set(receipts.filter(row=>row.taskId===scope.taskId&&
   verified.get(row.objectiveId)===(row.objectiveRevision??1)).map(row=>row.executedInTurnId));
  const linked=new Set(links.filter(link=>link.taskId===scope.taskId&&executionRelation.has(link.relation)&&
   (link.relation==='originated'||evidencedTurns.has(link.turnId))).map(link=>link.turnId));
  // The selected reference retains priority. Do not import turns from
  // another task merely because they were referenced or reported there.
  linked.add(initial.turn.id);
  const selectedTurnId=initial.turn.id;
  const matching=chat.turns.filter(turn=>linked.has(turn.id)&&turn.id!==selectedTurnId).slice(1-MAX_LINKED_TURNS);
  const allowed=new Set([...matching.map(t=>t.id),initial.turn.id]);
  return project({...initial,chat:{id:chat.id,turns:chat.turns.filter(turn=>allowed.has(turn.id))}});
 }catch{
  // Disabled/corrupt durable history cannot grant authority or broaden the selection.
  return project(initial);
 }
}

export function resolveReversibleContext(records:readonly ReversibleTurn[],conversationId:string,goal:string,now=Date.now()){
 const namedProperties=[
  ...(/\b(?:un)?mut(?:e|ed|ing)\b/i.test(goal)?['muted' as const]:[]),
  ...(/\bzoom(?:ed|ing)?\b/i.test(goal)?['zoom' as const]:[]),
 ];
 const eligible=records.filter(r=>r.conversationId===conversationId&&r.status==='ready'&&r.createdAt<=now&&now-r.createdAt<=30*60_000)
  .filter(r=>readyChanges(r).length&&namedProperties.every(property=>readyChanges(r).some(change=>change.property===property)))
  .sort((a,b)=>b.createdAt-a.createdAt);
 if(!eligible.length)return {status:'none' as const};
 const selected=eligible[0];
 if(eligible.length>1&&(namedProperties.length>0||selected.createdAt===eligible[1].createdAt))return {status:'ambiguous' as const};
 return {status:'selected' as const,record:selected,changes:namedProperties.length?
  readyChanges(selected).filter(change=>namedProperties.includes(change.property)):readyChanges(selected)};
}
