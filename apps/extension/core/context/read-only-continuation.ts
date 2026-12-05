import {pageDiscoveryAuthority} from '../agent/page-discovery';
import {presentedCount} from '../agent/item-catalog';
import {objectiveInputs,summaryAuthority,type BoundObjective} from '../agent/objective-authority';
import {validateObjectiveSpecs,type ReadIntentProof,type ReadOnlyContinuationRequirement,type SavedReadPin} from './contracts';

export type ReadOnlySelection={taskId:string;requirement:ReadOnlyContinuationRequirement};
export type ExplicitReadOnlySelection=ReadOnlySelection&{pin:SavedReadPin};

/** Require a new standalone command. A historic record never supplies the
 * page address, list count, topic, excerpts or permission. */
export function readOnlyContinuationObjective(goal:string,requirement:ReadOnlyContinuationRequirement):BoundObjective|undefined{
 const base={id:'o1',source:goal,dependsOn:[]};
 if(requirement==='summarize_page'){
  const discovery=pageDiscoveryAuthority(goal);
  const authority=discovery?{kind:'page_discovery' as const,query:discovery.query}:summaryAuthority(goal);
  return authority?{...base,requirement,authority}:undefined;
 }
 if(requirement!=='list_items')return;
 const count=presentedCount(goal.replace(/\bsearch\s+results\b/gi,'results'));
 const command=goal.normalize('NFKC').toLowerCase().trim().replace(/[.!?]+$/,'').replace(/\s+/g,' ').trim();
 if(!count||!/^(?:(?:please|can you|could you) )*(?:list|show(?: me)?|tell me what (?:are|is)|what (?:are|is)) (?:the )?(?:first|top) [a-z0-9]+ (?:items|(?:search )?results|links|videos)(?: (?:on|from) (?:this|the current) page)?$/.test(command))return;
 return {...base,requirement,authority:{kind:'list',count}};
}

/** Only these self-contained reads can be pinned as later saved steps.
 * Paragraph extraction requires the already rendered section; no navigation,
 * scroll, provider inference or content-derived effect is authorized. */
export function purePinnedRead(objective:BoundObjective|undefined):boolean{
 return objective?.requirement==='summarize_page'&&(objective.authority.kind==='page_discovery'||
  objective.authority.kind==='summary'&&objective.authority.paragraphsOnly===true&&
  !!objective.authority.heading&&!!objective.authority.count);
}

/** A pure discovery consumes the previous read only as a page identity,
 * never as permission to reuse or transmit its content. */
export function followsPinnedRead(previous:BoundObjective,next:BoundObjective){
 const refs=objectiveInputs(next);
 return !refs.length||purePinnedRead(previous)&&next.authority.kind==='page_discovery'&&
  refs.length===1&&refs[0].objectiveId===previous.id&&refs[0].revision===1&&refs[0].outputKey==='read_page';
}

/** A corrected page can prepare one directly dependent read for explicit
 * continuation. Do not reconstruct an effect or choose among ambiguous reads. */
export function correctedReadChild(graph:readonly BoundObjective[],producer:string):BoundObjective|undefined{
 try{validateObjectiveSpecs(graph)}catch{return}
 const source=graph.find(objective=>objective.id===producer);
 if(source?.authority.kind!=='navigate'||source.requirement!=='navigate')return;
 const candidates=graph.filter(objective=>{
  if(objective.dependsOn.length!==1||objective.dependsOn[0]!==producer)return false;
  const inputs=objectiveInputs(objective);
  return inputs.length===1&&inputs[0].objectiveId===producer&&inputs[0].outputKey==='page'&&
   (objective.requirement==='list_items'&&objective.authority.kind==='list'||
    objective.requirement==='summarize_page'&&['summary','page_discovery'].includes(objective.authority.kind));
 });
 return candidates.length===1&&graph[graph.indexOf(source)+1]===candidates[0]?candidates[0]:undefined;
}

/** Prebind a short linear chain on the newly verified correction page. An
 * effect, different resource, competing read or ambiguous chain ends it. */
export function correctedReadChain(graph:readonly BoundObjective[],producer:string):BoundObjective[]{
 const first=correctedReadChild(graph,producer);
 if(!first)return [];
 const result=[first];
 while(result.length<10){
  const last=result.at(-1)!;
  const candidates=graph.filter(step=>step.dependsOn.length===1&&step.dependsOn[0]===last.id&&
   followsPinnedRead(last,step)&&!result.some(row=>row.id===step.id)&&
   (step.requirement==='list_items'&&step.authority.kind==='list'||
    step.requirement==='summarize_page'&&(step.authority.kind==='page_discovery'||step.authority.kind==='summary')));
  if(candidates.length!==1||graph[graph.indexOf(last)+1]!==candidates[0])break;
  result.push(candidates[0]);
 }
 return result;
}

type ReadTarget={windowId:number;tabId:number;documentId:string;url:string};
const READ_KEY='assistant.context.readBindingKey.v1';
const PROFILE_KEY='assistant.context.readResourceKey.v1';
type SessionKeyStore={get(key:string):Promise<Record<string,unknown>>;set(values:Record<string,unknown>):Promise<void>};

/** No raw URL, heading, query or document ID is written to durable history.
 * The key is kept locally for the browser session, never projected to a model. */
async function storedKey(storage:SessionKeyStore,key:string):Promise<string>{
 return navigator.locks.request(key,async()=>{
  const existing=(await storage.get(key))[key];
  if(typeof existing==='string'&&/^[0-9a-f]{64}$/.test(existing))return existing;
  const created=hex(crypto.getRandomValues(new Uint8Array(32)));
  await storage.set({[key]:created});
  return created;
 });
}

const hex=(bytes:Uint8Array)=>Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
async function signRead(key:string,value:unknown){
 const encoder=new TextEncoder();
 const hmac=await crypto.subtle.importKey('raw',encoder.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',hmac,encoder.encode(JSON.stringify(value)))));
}
export async function fingerprintRead(key:string,taskId:string,objective:BoundObjective,target:ReadTarget,resourceOnly=false){
 const a=objective.authority;
 // Explicit capability and completion criteria; don't hash the verbatim user prompt.
 const criteria=a.kind==='list'&&objective.requirement==='list_items'
  ? ['ranked_prefix',a.count]
  : a.kind==='summary'&&objective.requirement==='summarize_page'
  ? [a.paragraphsOnly?'paragraphs':'summary',a.count??null,a.sectionPosition??null,
     a.heading?.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()??null]
  : a.kind==='page_discovery'&&objective.requirement==='summarize_page'
   ? ['current_document_find',a.query.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()]
   : undefined;
 if(!criteria)return;
 return signRead(key,[resourceOnly?'resource-v1':1,taskId,objective.requirement,criteria,
  ...(resourceOnly?[]:[target.windowId,target.tabId,target.documentId]),target.url]);
}

/** The profile key exists only for opt-in history. Across a genuine browser restart,
 * the user must reopen the same eligible address and reissue equivalent intent.
 * The original tab, document, URL and prompts are never persisted in cleartext. */
export async function proveReadIntent(session:SessionKeyStore,local:SessionKeyStore,taskId:string,objective:BoundObjective,
 target:ReadTarget,allowResourceRebind:boolean):Promise<ReadIntentProof|undefined>{
 const key=await storedKey(session,READ_KEY);
 const fingerprint=await fingerprintRead(key,taskId,objective,target);
 if(!fingerprint)return;
 if(!allowResourceRebind)return {fingerprint};
 const [epoch,resource]=await Promise.all([
  signRead(key,['epoch-v1',taskId]),
  storedKey(local,PROFILE_KEY).then(key=>fingerprintRead(key,taskId,objective,target,true)),
 ]);
 return {fingerprint,...(resource?{restart:{epoch,fingerprint:resource}}:{})};
}
