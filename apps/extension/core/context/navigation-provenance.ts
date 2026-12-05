import {z} from 'zod';
import {chatKey} from '../working-chat';
import {referenceKey,contextualOrdinal,itemIdentity,type BoundItem} from '../agent/item-catalog';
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
 const match=/^(?:(?:no|okay|ok|please)[, ]+)*(?:go back|return|switch back)(?: to (?:the )?(?:previous |earlier )?((?:(?:google|youtube|you tube) )?(?:search |video )?results|page|catalog))?(?:,?\s+(?:and(?: then)?|then)\s+|[;,]\s*)(.+)$/i.exec(goal.trim());
 if(!match)return;
 const item=contextualOrdinal(match[2]);
 if(!item||typeof item.position!=='number'||item.scope&&item.scope!=='current'||item.position>12)return;
 const placement=requestedTab(match[2],'current');
 if(item.action==='play'&&placement!=='current')return;
 const sourceLabel=match[1]?.toLowerCase()??'';
 if(/^google video /.test(sourceLabel))return;
 const sourceScope=/^you ?tube\b/.test(sourceLabel)||/^video /.test(sourceLabel)?'youtube' as const:
  /^google\b/.test(sourceLabel)?'google' as const:/^search /.test(sourceLabel)?'public_search' as const:undefined;
 return {source:match[2],action:item.action,position:item.position,placement,...(sourceScope?{sourceScope}:{})};
}
const fingerprint=z.string().regex(/^[0-9a-f]{64}$/);
const ranks=z.array(fingerprint).min(1).max(12).refine(keys=>new Set(keys).size===keys.length);
const navigationReceipt=z.object({
 operation:z.enum(['open_link','play_media']),placement:z.enum(['current','new']),
 rank:z.number().int().min(1).max(100_000),itemKey:fingerprint,collectionId:z.string().uuid().optional(),objectiveRevision:z.number().int().min(1).max(20),
}).strict();
export type NavigationReceipt=z.infer<typeof navigationReceipt>;
const schema=z.object({chatId:z.string().uuid(),taskId:z.string().uuid(),objectiveId:z.string().regex(/^o[1-9]\d?$/),
 actionId:z.number().int().positive(),tabId:z.number().int().nonnegative(),sourceTabId:z.number().int().nonnegative().optional(),
 sourceUrl:z.string().max(1500).optional(),sourceKey:fingerprint.optional(),rankKeys:ranks.optional(),sourceDocumentId:z.string().min(1).max(100),
 destinationKey:z.string().regex(/^[0-9a-f]{64}$/),destinationDocumentId:z.string().min(1).max(100),
 createdAt:z.number().int().nonnegative(),receipt:navigationReceipt.optional()}).strict().refine(row=>
  row.sourceUrl!==undefined?row.sourceKey===undefined&&(row.rankKeys===undefined||row.sourceTabId===undefined):
   row.rankKeys===undefined&&row.sourceKey!==undefined&&row.sourceTabId!==undefined&&row.sourceTabId!==row.tabId)
 .refine(row=>!row.receipt||(row.receipt.placement===(row.sourceTabId===undefined?'current':'new')&&
  (row.receipt.operation==='open_link'||row.receipt.placement==='current')))
 .refine(row=>!row.rankKeys||!row.receipt||
  (row.receipt.operation==='open_link'&&row.rankKeys[row.receipt.rank-1]===row.receipt.itemKey),
  {message:'Catalog selection must match the verified ordinal prefix'});
type Row=z.infer<typeof schema>;
type Storage={get(key:string[]):Promise<Record<string,unknown>>;set(values:Record<string,unknown>):Promise<void>};
function matchesChat(raw:unknown,id:string){return !!raw&&typeof raw==='object'&&'id' in raw&&raw.id===id}
type Page={tabId:number;url:string;documentId:string};
type SearchSource=NonNullable<ReturnType<typeof restorableSearch>>&{sourceTabId?:number;sourceDocumentId?:string};
type GeneralSource={engine:'page';sourceKey:string;sourceTabId:number;sourceDocumentId:string};
export type PublicCatalogSource={engine:'public_catalog';url:string;rankKeys:readonly string[];sourceDocumentId:string};
type BoundNavigationReceipt=NavigationReceipt&Pick<Row,'taskId'|'objectiveId'|'actionId'|'createdAt'>;
type SourceScope=NonNullable<ReturnType<typeof returnAndSelect>>['sourceScope'];
export type NavigationSource=(SearchSource|GeneralSource|PublicCatalogSource)&{receipt?:BoundNavigationReceipt;path?:readonly string[]};
export function matchesNavigationSourceScope(source:NavigationSource,scope:NonNullable<ReturnType<typeof returnAndSelect>>['sourceScope']){
 return !scope||(scope==='public_search'?source.engine==='google'||source.engine==='youtube':source.engine===scope);
}
/** Compare the entire structural witness, not only a matching destination
 * address. A new record for another source or another action is not the
 * provenance originally authorized for this turn. */
export function sameNavigationSource(a:NavigationSource,b:NavigationSource){
 if(a.engine!==b.engine||a.sourceDocumentId!==b.sourceDocumentId||
    JSON.stringify(a.path??[])!==JSON.stringify(b.path??[]))return false;
 if(a.engine==='page'){
  if(b.engine!=='page'||a.sourceTabId!==b.sourceTabId||a.sourceKey!==b.sourceKey)return false;
 }else if(a.engine==='public_catalog'){
  if(b.engine!=='public_catalog'||a.url!==b.url||a.rankKeys.length!==b.rankKeys.length||
     a.rankKeys.some((key,index)=>key!==b.rankKeys[index]))return false;
 }else if(b.engine==='page'||b.engine==='public_catalog'||a.url!==b.url||a.sourceTabId!==b.sourceTabId)return false;
 const x=a.receipt,y=b.receipt;
 if(!x||!y)return x===y;
 return x.taskId===y.taskId&&x.objectiveId===y.objectiveId&&x.objectiveRevision===y.objectiveRevision&&
  x.actionId===y.actionId&&x.createdAt===y.createdAt&&x.operation===y.operation&&
  x.placement===y.placement&&x.rank===y.rank&&x.itemKey===y.itemKey&&x.collectionId===y.collectionId;
}

export function restorablePublicPage(raw:string){
 return publicResearchUrl(raw)===raw&&!privateInferenceSurface(raw)?raw:undefined;
}
// URL replay is narrower than activating an already open document. Do not
// keep encoded, token-like, or action-specific paths as replay authority.
export function replayableCatalogUrl(raw:string){
 if(!restorablePublicPage(raw))return;
 const {hostname,pathname:path}=new URL(raw);
 if(/^(?:drive|docs|calendar|workspace|portal|intranet|admin)\./i.test(hostname)||!/^\/[a-z0-9._/-]{0,180}$/i.test(path)||
    /(?:^|[\/_.-])(?:auth|token|secret|session|invite|invitation|reset|verify|activation|register|signup|user|profile|drafts|impersonate|callback)(?:[\/_.-]|$)/i.test(path)||
    /[a-z0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i.test(path))return;
 return raw;
}
/**
 * Accept one unambiguous content catalog and a continuous visible prefix.
 * IDs and group IDs only identify nodes in one observation; across a reload
 * compare ordered hashes of exact URL, kind and normalized visible title.
 */
export async function witnessedCatalog(items:readonly BoundItem[]){
 const ranked=items.filter(item=>(item.kind==='link'||item.kind==='card')&&item.collection==='content');
 if(new Set(ranked.map(item=>item.groupId)).size!==1)return [];
 const prefix:BoundItem[]=[],seen=new Set<string>();
 for(let rank=1;rank<=12;rank++){
  const atRank=ranked.filter(item=>item.position===rank);
  const item=atRank[0];
  if(atRank.length!==1||!item.title.trim()||item.title.length>300||seen.has(item.url)||!restorablePublicPage(item.url))break;
  prefix.push(item);seen.add(item.url);
 }
 return await Promise.all(prefix.map(itemIdentity));
}
export async function verifiesCatalogRank(source:PublicCatalogSource,rank:number,items:readonly BoundItem[]){
 if(!Number.isInteger(rank)||rank<1||rank>source.rankKeys.length)return false;
 const fresh=await witnessedCatalog(items);
 return fresh.length>=rank&&source.rankKeys.slice(0,rank).every((key,index)=>key===fresh[index]);
}
export async function rememberNavigation(storage:Storage,windowId:number,identity:Pick<Row,'chatId'|'taskId'|'objectiveId'|'actionId'>,source:Page,destination:Page,witnessedRanks?:readonly string[],receipt?:NavigationReceipt){
 const safe=restorableSearch(source.url);
 const publicSource=restorablePublicPage(source.url),crossTab=source.tabId!==destination.tabId;
 const replaySource=!safe&&!crossTab?replayableCatalogUrl(source.url):undefined;
 const rankKeys=replaySource&&restorablePublicPage(destination.url)&&source.url!==destination.url?
  ranks.safeParse(witnessedRanks):undefined;
 const liveOnly=crossTab&&!!publicSource;
 if((!safe&&!liveOnly&&!rankKeys?.success)||source.documentId===destination.documentId)return;
 const key=navigationProvenanceKey(windowId),ck=chatKey(windowId);
 const stored=await storage.get([key,ck]);
 if(!matchesChat(stored[ck],identity.chatId))return;
 const row=schema.parse({...identity,tabId:destination.tabId,...(source.tabId!==destination.tabId?{sourceTabId:source.tabId}:{}),...(safe?{sourceUrl:safe.url}:rankKeys?.success?{sourceUrl:replaySource,rankKeys:rankKeys.data}:{sourceKey:await referenceKey(source.url)}),sourceDocumentId:source.documentId,
  destinationKey:await referenceKey(destination.url),destinationDocumentId:destination.documentId,createdAt:Date.now(),...(receipt?{receipt}:{})});
 const parsed=z.array(schema).max(16).safeParse(stored[key]);
 const previous=parsed.success?parsed.data.filter(r=>r.chatId===identity.chatId&&!(r.tabId===row.tabId&&r.destinationDocumentId===row.destinationDocumentId)):[];
 await storage.set({[key]:[...previous,row].slice(-16)});
}
export async function resolveNavigationSource(storage:Storage,windowId:number,chatId:string,current:Page,now=Date.now(),scope?:SourceScope):Promise<NavigationSource|undefined>{
 const key=navigationProvenanceKey(windowId),ck=chatKey(windowId),stored=await storage.get([key,ck]);
 if(!matchesChat(stored[ck],chatId))return;
 const parsed=z.array(schema).max(16).safeParse(stored[key]);
 if(!parsed.success)return;
 if(scope&&privateInferenceSurface(current.url))return;
 const rows=parsed.data.filter(r=>r.chatId===chatId&&now>=r.createdAt&&now-r.createdAt<=ttl);
 let cursor={tabId:current.tabId,documentId:current.documentId,key:await referenceKey(current.url)};
 const visited=new Set<string>(),path:string[]=[];
 // Only a scoped return may walk past the immediate predecessor. Every
 // traversed edge binds the exact document and carries a verified receipt.
 for(let depth=0;depth<8;depth++){
  const matches=rows.filter(r=>r.tabId===cursor.tabId&&r.destinationDocumentId===cursor.documentId&&r.destinationKey===cursor.key);
  if(matches.length!==1)return;
  const row=matches[0];
  const edge=await referenceKey(JSON.stringify(row));
  if(visited.has(edge))return;
  visited.add(edge);
  path.push(edge);
  const source=navigationSource(row,depth===0?current.url:undefined);
  if(source&&matchesNavigationSourceScope(source,scope)){
   if(depth===0)return source;
   if(!row.receipt)return;
   return {...source,path};
  }
  if(!scope||!row.receipt)return;
  const sourceKey=row.sourceKey??(row.sourceUrl?await referenceKey(row.sourceUrl):undefined);
  if(!sourceKey)return;
  cursor={tabId:row.sourceTabId??row.tabId,documentId:row.sourceDocumentId,key:sourceKey};
 }
}

function navigationSource(row:Row,destinationUrl:string|undefined):NavigationSource|undefined{
 const evidence=row.receipt?{receipt:{...row.receipt,taskId:row.taskId,objectiveId:row.objectiveId,actionId:row.actionId,createdAt:row.createdAt}}:{};
 if(row.sourceKey&&row.sourceTabId!==undefined)return {
  engine:'page',sourceKey:row.sourceKey,sourceTabId:row.sourceTabId,sourceDocumentId:row.sourceDocumentId,...evidence,
 };
 if(row.rankKeys&&row.sourceUrl&&row.sourceTabId===undefined&&replayableCatalogUrl(row.sourceUrl)&&
    destinationUrl&&restorablePublicPage(destinationUrl)&&row.sourceUrl!==destinationUrl)
  return {engine:'public_catalog',url:row.sourceUrl,rankKeys:row.rankKeys,sourceDocumentId:row.sourceDocumentId,...evidence};
 const source=row.sourceUrl?restorableSearch(row.sourceUrl):undefined;
 if(!source)return;
 return row.sourceTabId===undefined?{...source,...evidence}:{...source,sourceTabId:row.sourceTabId,sourceDocumentId:row.sourceDocumentId,...evidence};
}

/** Only an already resolved search source may enter this narrow navigation
 * lane. General website validation continues to reject query strings. */
export function restorationSite(source:ReturnType<typeof restorableSearch>){
 if(!source)return;
 const checked=restorableSearch(source.url);
 if(!checked||checked.engine!==source.engine||checked.url!==source.url)return;
 return {url:checked.url,origin:new URL(checked.url).origin,tab:'current' as const};
}
