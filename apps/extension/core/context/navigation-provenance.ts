import {z} from 'zod';
import {chatKey} from '../working-chat';
import {referenceKey,contextualOrdinal} from '../agent/item-catalog';
import {requestedTab} from '../navigation-intent';
import {publicResearchUrl} from '../research';
import {privateInferenceSurface} from '../agent/data-policy';

export const navigationProvenanceKey=(windowId:number)=>'assistant.navigation.provenance.'+windowId;
const ttl=15*60_000;
/** Canonical public search pages only; no arbitrary restoration URLs. */
export function restorableSearch(raw:string){
 try{
  const u=new URL(raw);
  if(u.username||u.password||u.hash||u.port||raw.length>1500)return;
  const engine=u.origin==='https://www.google.com'&&u.pathname==='/search'?'google' as const:
   u.origin==='https://www.youtube.com'&&u.pathname==='/results'?'youtube' as const:undefined;
  if(!engine)return;
  const key=engine==='google'?'q':'search_query',queries=u.searchParams.getAll(key);
  if(queries.length!==1||!queries[0].trim()||queries[0].length>200||
   /@|https?:|[\x00-\x1f]|\b(?:my|our|password|secret|token|otp|api key|medical|bank)\b/i.test(queries[0]))return;
  // Do not restore filtered, paginated or otherwise different result sets.
  if([...u.searchParams.keys()].some(k=>k!==key))return;
  return {url:u.href,engine};
 }catch{return undefined}
}
export function returnAndSelect(goal:string){
 const match=/^(?:(?:no|okay|ok|please)[, ]+)*(?:go back|return)(?: to (?:the )?(?:previous |earlier )?(?:(?:search |video )?results|page|catalog))?(?:,?\s+(?:and(?: then)?|then)\s+|[;,]\s*)(.+)$/i.exec(goal.trim());
 if(!match)return;
 const item=contextualOrdinal(match[1]);
 if(!item||typeof item.position!=='number'||item.scope&&item.scope!=='current'||item.position>12)return;
 const placement=requestedTab(match[1],'current');
 if(item.action==='play'&&placement!=='current')return;
 return {source:match[1],action:item.action,position:item.position,placement};
}
const schema=z.object({chatId:z.string().uuid(),taskId:z.string().uuid(),objectiveId:z.string().regex(/^o[1-9]\d?$/),
 actionId:z.number().int().positive(),tabId:z.number().int().nonnegative(),sourceTabId:z.number().int().nonnegative().optional(),
 sourceUrl:z.string().max(1500).optional(),sourceKey:z.string().regex(/^[0-9a-f]{64}$/).optional(),sourceDocumentId:z.string().min(1).max(100),
 destinationKey:z.string().regex(/^[0-9a-f]{64}$/),destinationDocumentId:z.string().min(1).max(100),
 createdAt:z.number().int().nonnegative()}).strict().refine(row=>
  row.sourceUrl!==undefined?row.sourceKey===undefined:
   row.sourceKey!==undefined&&row.sourceTabId!==undefined&&row.sourceTabId!==row.tabId);
type Row=z.infer<typeof schema>;
type Storage={get(key:string[]):Promise<Record<string,unknown>>;set(values:Record<string,unknown>):Promise<void>};
function matchesChat(raw:unknown,id:string){return !!raw&&typeof raw==='object'&&'id' in raw&&raw.id===id}
type Page={tabId:number;url:string;documentId:string};
type SearchSource=NonNullable<ReturnType<typeof restorableSearch>>&{sourceTabId?:number;sourceDocumentId?:string};
type GeneralSource={engine:'page';sourceKey:string;sourceTabId:number;sourceDocumentId:string};
export type NavigationSource=SearchSource|GeneralSource;
export function restorablePublicPage(raw:string){
 return publicResearchUrl(raw)===raw&&!privateInferenceSurface(raw)?raw:undefined;
}
export async function rememberNavigation(storage:Storage,windowId:number,identity:Pick<Row,'chatId'|'taskId'|'objectiveId'|'actionId'>,source:Page,destination:Page){
 const safe=restorableSearch(source.url);
 const liveOnly=source.tabId!==destination.tabId&&!!restorablePublicPage(source.url);
 if((!safe&&!liveOnly)||source.documentId===destination.documentId)return;
 const key=navigationProvenanceKey(windowId),ck=chatKey(windowId);
 const stored=await storage.get([key,ck]);
 if(!matchesChat(stored[ck],identity.chatId))return;
 const row=schema.parse({...identity,tabId:destination.tabId,...(source.tabId!==destination.tabId?{sourceTabId:source.tabId}:{}),...(safe?{sourceUrl:safe.url}:{sourceKey:await referenceKey(source.url)}),sourceDocumentId:source.documentId,
  destinationKey:await referenceKey(destination.url),destinationDocumentId:destination.documentId,createdAt:Date.now()});
 const parsed=z.array(schema).max(16).safeParse(stored[key]);
 const previous=parsed.success?parsed.data.filter(r=>r.chatId===identity.chatId&&r.tabId!==row.tabId):[];
 await storage.set({[key]:[...previous,row].slice(-16)});
}
export async function resolveNavigationSource(storage:Storage,windowId:number,chatId:string,current:Page,now=Date.now()):Promise<NavigationSource|undefined>{
 const key=navigationProvenanceKey(windowId),ck=chatKey(windowId),stored=await storage.get([key,ck]);
 if(!matchesChat(stored[ck],chatId))return;
 const parsed=z.array(schema).max(16).safeParse(stored[key]);
 if(!parsed.success)return;
 const hash=await referenceKey(current.url);
 const rows=parsed.data.filter(r=>r.chatId===chatId&&r.tabId===current.tabId&&r.destinationDocumentId===current.documentId&&
  r.destinationKey===hash&&now>=r.createdAt&&now-r.createdAt<=ttl);
 if(rows.length!==1)return;
 const row=rows[0];
 if(row.sourceKey&&row.sourceTabId!==undefined)return {
  engine:'page',sourceKey:row.sourceKey,sourceTabId:row.sourceTabId,sourceDocumentId:row.sourceDocumentId,
 };
 const source=row.sourceUrl?restorableSearch(row.sourceUrl):undefined;
 if(!source)return;
 return row.sourceTabId===undefined?source:{...source,sourceTabId:row.sourceTabId,sourceDocumentId:row.sourceDocumentId};
}

/** Only an already resolved search source may enter this narrow navigation
 * lane. General website validation continues to reject query strings. */
export function restorationSite(source:ReturnType<typeof restorableSearch>){
 if(!source)return;
 const checked=restorableSearch(source.url);
 if(!checked||checked.engine!==source.engine||checked.url!==source.url)return;
 return {url:checked.url,origin:new URL(checked.url).origin,tab:'current' as const};
}
