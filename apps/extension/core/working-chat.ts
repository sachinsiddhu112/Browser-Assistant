import {z} from 'zod';
import type {AgentContinuity} from '@browser-assistant/shared';
import {maskCloudText} from './cloud-client';
import {publicResearchUrl} from './research';

export const taskKey=(windowId:number)=>'assistant.session.'+windowId;
export const chatKey=(windowId:number)=>'assistant.chat.'+windowId;
const MAX_TURNS=8;
const short=z.string().trim().min(1).max(600);
const Source=z.object({title:z.string().max(110),url:z.string().url().max(450)}).strict();
export const VerifiedOutcome=z.object({
 action:z.enum(['search_results_opened','reviewed_link_opened','reviewed_video_playing']),
 label:z.string().trim().min(1).max(160),
}).strict();
export type VerifiedOutcome=z.infer<typeof VerifiedOutcome>;
// Session-only evidence for the exact ordered subset actually shown. Never used in modelContext.
export const PresentedCollection=z.object({
 id:z.string().uuid(),kind:z.enum(['search_results','video_results','visible_items']),
 tabId:z.number().int().nonnegative(),documentId:z.string().min(1).max(100),
 sourceKey:z.string().regex(/^[0-9a-f]{64}$/),createdAt:z.number().int().nonnegative(),
 items:z.array(z.object({id:z.string().uuid(),identity:z.string().regex(/^[0-9a-f]{64}$/),
  position:z.number().int().min(1).max(99).optional()}).strict()).min(1).max(12),
}).strict().refine(({items})=>items.every(item=>item.position===undefined)||
 items.every(({position},index)=>position!==undefined&&(index===0||position>(items[index-1].position??Infinity))),
 {message:'Presented positions must be complete, unique and increasing.',path:['items']});
export type PresentedCollection=z.infer<typeof PresentedCollection>;
export const ChatNote=z.object({
 resourceId:z.string().uuid().optional(),
 result:short,kind:z.enum(['result','question','status']),page:z.object({tabId:z.number().int().nonnegative(),url:z.string().url().max(1500),documentId:z.string().min(1).max(100),completedSteps:z.number().int().min(0).max(5).optional()}).strict().optional(),mail:z.object({query:z.string().min(1).max(100),application:z.boolean(),page:z.number().int().min(1).max(8),fingerprint:z.string().regex(/^\d{1,10}$/)}).strict().optional(),sources:z.array(Source).max(3).optional(),verified:z.array(VerifiedOutcome).max(4).optional(),collection:PresentedCollection.optional(),
 objectiveKinds:z.array(z.enum(['navigation','draft','ai_prompt','page_task'])).max(4).optional(),
 outcomeKinds:z.array(z.object({kind:z.enum(['action','count','response_generation','response_quality']),
  status:z.enum(['verified','partial','uncertain','pending'])}).strict()).max(8).optional()
}).strict();
export type ChatNote=z.infer<typeof ChatNote>;
const Turn=z.object({id:z.string().uuid(),input:short,resumes:z.string().uuid().optional(),note:ChatNote.optional()}).strict();
export const WorkingChat=z.object({id:z.string().uuid(),turns:z.array(Turn).max(MAX_TURNS)}).strict();
export type WorkingChat=z.infer<typeof WorkingChat>;

export function contextText(text:string){
 // Keep form values and credential-like requests out of working context.
 if(/\b(?:password|secret|otp|api\s*key|access\s*token|private\s*key)\b|^\s*(?:please\s+)?fill\s*"/i.test(text))
  return '[sensitive text omitted]';
 return maskCloudText(text).replace(/\s+/g,' ').trim().slice(0,600)||'[text omitted]';
}
export function freshChat():WorkingChat{return {id:crypto.randomUUID(),turns:[]}}
export function beginChatTurn(chat:WorkingChat,input:string){
 const previous=chat.turns.at(-1);
 const turn={id:crypto.randomUUID(),input:contextText(input)};
 return {turn,previous,past:chat,chat:{...chat,turns:[...chat.turns,turn].slice(-MAX_TURNS)}};
}
export function addChatNote(chat:WorkingChat,turnId:string,note:ChatNote,resumes?:string):WorkingChat{
 if(chat.turns.at(-1)?.id!==turnId)return chat;
 const collection=note.kind==='result'?note.collection:undefined;
 const sources=note.sources?.flatMap(s=>{
  const url=publicResearchUrl(s.url);
  return url?[{url,title:contextText(s.title).slice(0,110)}]:[];
 });
 return {...chat,turns:chat.turns.map(t=>t.id===turnId?{...t,...(resumes?{resumes}:{}),
  note:{result:contextText(note.result),kind:note.kind,...(note.resourceId&&note.kind==='result'?{resourceId:note.resourceId}:{}),...(note.mail&&note.kind==='question'?{mail:note.mail}:{}),...(note.page&&note.kind==='question'?{page:note.page}:{}),...(sources?.length?{sources}:{}),...(collection?{collection}:{}),...(note.objectiveKinds?.length?{objectiveKinds:note.objectiveKinds}:{}),...(note.outcomeKinds?.length?{outcomeKinds:note.outcomeKinds}:{}),...(note.verified?.length?{verified:note.verified.map(v=>({...v,label:contextText(v.label).slice(0,160)}))}:{})}}:t)};
}
export function lastPresentedCollection(chat:WorkingChat){
 const collection=chat.turns.findLast(t=>t.note?.collection)?.note?.collection;
 return collection;
}
/** Independent newer tasks supersede older collections. Never infer authority from old notes. */
export function relevantCollections(chat:WorkingChat){
 const latest=chat.turns.at(-1);
 if(!latest?.note?.collection)return [];
 const current=latest.note.collection;
 const prior=chat.turns.slice(0,-1).at(-1)?.note?.collection;
 if(prior&&prior.id!==current.id&&prior.kind!==current.kind&&prior.tabId===current.tabId&&prior.documentId===current.documentId)
  return [current,prior];
 return [current];
}
export function cloudConversation(chat:WorkingChat,collections:readonly PresentedCollection[]):AgentContinuity{
 const recent=chat.turns.slice(-6).map(t=>{
  const index=collections.findIndex(c=>c.id===t.note?.collection?.id);
  return {kind:t.note?.kind??'request' as const,...(index>=0?{collection:index===0?'c1' as const:'c2' as const}:{}),
   ...(t.note?.objectiveKinds?.length?{objectives:t.note.objectiveKinds}:{})};
 });
 return {recent,outcomes:chat.turns.flatMap(t=>t.note?.outcomeKinds??[]).slice(-8)};
}
export function chatSources(chat:WorkingChat){
 return chat.turns.findLast(t=>t.note?.sources?.length)?.note?.sources??[];
}
export function pendingQuestion(chat:WorkingChat){
 const answered=new Set(chat.turns.filter(t=>t.note?.kind==='result'&&t.resumes).map(t=>t.resumes));
 const latest=chat.turns.findLast(t=>t.note?.kind==='question'&&!answered.has(t.resumes??t.id));
 if(!latest?.note)return undefined;
 const prior=latest.resumes?chat.turns.find(t=>t.id===latest.resumes):undefined;
 return {id:latest.resumes??latest.id,request:prior?.input??latest.input,question:latest.note.result,page:latest.note.page,mail:latest.note.mail};
}
export function modelContext(chat:WorkingChat,answer?:string,visibleResults:readonly string[]=[],catalogKind:'search_results'|'video_results'|'visible_items'='search_results'){
 const pending=pendingQuestion(chat);
 const sources=chatSources(chat).map(s=>s.title.slice(0,80));
 const turns=chat.turns.slice(-5).map(t=>({
  request:t.input.slice(0,230),...(t.note?{kind:t.note.kind,output:t.note.result.slice(0,230),...(t.note.verified?.length?{verified:t.note.verified.slice(-2)}:{})}:{})
 }));
 // Keep a valid JSON object even when context must be trimmed. No raw page, URLs or saved profile.
 for(let start=0;start<=turns.length;start++){
  const encoded=JSON.stringify({recent:turns.slice(start),...(pending?{pending:{request:pending.request.slice(0,350),question:pending.question.slice(0,220),...(pending.page?.completedSteps?{completedSteps:pending.page.completedSteps}:{}),...(answer?{answer:contextText(answer).slice(0,300)}:{})}}:{}),
   ...(sources.length?{sources}: {}),
   ...(visibleResults.length?{activePage:{kind:catalogKind,visibleResults:visibleResults.slice(0,12).map(x=>contextText(x).slice(0,75))}}:{})});
  if(encoded.length<=2400)return encoded;
 }
 return '';
}

// A reviewed navigation is progress, not a new instruction or a fresh grant.
export function contextAfterNavigation(value:string|undefined,verified:readonly VerifiedOutcome[]){
 const chat=value?JSON.parse(value):{recent:[]};
 delete chat.activePage; // Those candidate labels were from the previous document.
 const verifiedInTask=verified.slice(-2).map(v=>({...v,label:contextText(v.label).slice(0,100)}));
 while(chat.recent.length&&JSON.stringify({...chat,verifiedInTask}).length>2400)chat.recent.shift();
 return JSON.stringify({...chat,verifiedInTask});
}
