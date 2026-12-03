import {presentedCount} from '../agent/item-catalog';
import {summaryAuthority,type BoundObjective} from '../agent/objective-authority';
import type {ReadOnlyContinuationRequirement} from './contracts';

export type ReadOnlySelection={taskId:string;requirement:ReadOnlyContinuationRequirement};

/** Require a new standalone command. A historic record never supplies the
 * page address, list count, topic, excerpts or permission. */
export function readOnlyContinuationObjective(goal:string,requirement:ReadOnlyContinuationRequirement):BoundObjective|undefined{
 const base={id:'o1',source:goal,dependsOn:[]};
 if(requirement==='summarize_page'){
  const authority=summaryAuthority(goal);
  return authority?{...base,requirement,authority}:undefined;
 }
 if(requirement!=='list_items')return;
 const count=presentedCount(goal.replace(/\bsearch\s+results\b/gi,'results'));
 const command=goal.normalize('NFKC').toLowerCase().trim().replace(/[.!?]+$/,'').replace(/\s+/g,' ').trim();
 if(!count||!/^(?:(?:please|can you|could you) )*(?:list|show(?: me)?|tell me what (?:are|is)|what (?:are|is)) (?:the )?(?:first|top) [a-z0-9]+ (?:items|(?:search )?results|links|videos)(?: (?:on|from) (?:this|the current) page)?$/.test(command))return;
 return {...base,requirement,authority:{kind:'list',count}};
}

type ReadTarget={windowId:number;tabId:number;documentId:string;url:string};
const READ_KEY='assistant.context.readBindingKey.v1';
type SessionKeyStore={get(key:string):Promise<Record<string,unknown>>;set(values:Record<string,unknown>):Promise<void>};

/** No raw URL, heading, query or document ID is written to durable history.
 * The key is kept locally for the browser session, never projected to a model. */
export async function sessionReadKey(storage:SessionKeyStore):Promise<string>{
 return navigator.locks.request(READ_KEY,async()=>{
  const existing=(await storage.get(READ_KEY))[READ_KEY];
  if(typeof existing==='string'&&/^[0-9a-f]{64}$/.test(existing))return existing;
  const created=hex(crypto.getRandomValues(new Uint8Array(32)));
  await storage.set({[READ_KEY]:created});
  return created;
 });
}

const hex=(bytes:Uint8Array)=>Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
export async function fingerprintRead(key:string,taskId:string,objective:BoundObjective,target:ReadTarget){
 const a=objective.authority;
 // Explicit capability and completion criteria; don't hash the verbatim user prompt.
 const criteria=a.kind==='list'&&objective.requirement==='list_items'
  ? ['ranked_prefix',a.count]
  : a.kind==='summary'&&objective.requirement==='summarize_page'
  ? [a.paragraphsOnly?'paragraphs':'summary',a.count??null,a.sectionPosition??null,
     a.heading?.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()??null]
  : undefined;
 if(!criteria)return;
 const encoder=new TextEncoder();
 const hmac=await crypto.subtle.importKey('raw',encoder.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signed=await crypto.subtle.sign('HMAC',hmac,encoder.encode(JSON.stringify([
  1,taskId,objective.requirement,criteria,target.windowId,target.tabId,target.documentId,target.url,
 ])));
 return hex(new Uint8Array(signed));
}
