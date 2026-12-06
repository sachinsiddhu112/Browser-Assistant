import {repairOrdinalGrammar} from './ordinal-language';
import {currentRankReference} from './structured-rank';
import {objectiveClauseMask,type AgentContext,type PageItem} from '@browser-assistant/shared';
import type {PresentedCollection} from '../working-chat';
import {clearNavigationReference} from '../navigation-intent';
import {publicResearchUrl} from '../research';

export type BoundItem=PageItem & {url:string;nodeRef?:string;logicalSize?:number};
const words=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth'];
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function ordinal(text:string){
 const clean=norm(text).replace(/^(?:(?:the|very|number|item|result|video) )+/,'')
  .replace(/ (?:one|item|result|link|video|card|product|song)$/,'');
 const word=words.indexOf(clean);
 if(word!==-1)return word+1;
 const n=/^([1-9]\d?)(?:st|nd|rd|th)?$/.exec(clean);
 return n?Number(n[1]):null;
}
export function resolveItem(items:readonly BoundItem[],type:'title'|'position'|'description',value:string,group?:string){
 const selected=group?items.filter(i=>i.groupId===group):items;
 if(type==='position'){
  const position=ordinal(value);
  if(position===null)return [];
  const groups=[...new Set(selected.filter(i=>i.collection==='content').map(i=>i.groupId))];
  const pool=group?selected:groups.length?selected.filter(i=>groups.includes(i.groupId)):selected;
  return pool.filter(i=>i.position===position);
 }
 const target=norm(value);
 if(!target)return [];
 const exact=selected.filter(i=>norm(i.title)===target);
 if(type==='title'||exact.length)return exact;
 if(target.length<3)return [];
 return selected.filter(i=>(' '+norm(i.title)+' ').includes(' '+target+' '));
}
export function goalContains(goal:string,value:string){
 const term=norm(value);
 return !!term&&(' '+norm(goal)+' ').includes(' '+term+' ');
}
export function explicitItemOpen(goal:string,item:BoundItem,items:readonly BoundItem[]){
 if(/\b(?:and|then|after that)\b/i.test(goal))return false;
 const group=items.filter(x=>x.groupId===item.groupId),index=group.findIndex(x=>x.id===item.id);
 if(index<0)return false;
 if(items.filter(x=>norm(x.title)===norm(item.title)).length===1&&clearNavigationReference(goal,item.title,index,group.map(x=>({label:x.title}))))return true;
 const preferred=items.some(x=>x.collection==='content')?items.filter(x=>x.collection==='content'):items;
 if(new Set(preferred.map(x=>x.groupId)).size!==1||!preferred.some(x=>x.id===item.id))return false;
 return [words[index], 'item '+(index+1),'result '+(index+1),String(index+1)+(['st','nd','rd'][index]??'th')]
  .some(reference=>clearNavigationReference(goal,reference,index,group.map(x=>({label:x.title}))));
}


// These are authorization checks for a generic reference, not a website or task route.
function parseContextualOrdinal(goal:string){
 const g0=norm(goal).replace(/^(?:(?:ok now|okay now|okay|please|can you|could you|would you) )+/,'').replace(/ please$/,'');
 const currentPrefix=/^(?:check|look at|inspect) (?:the )?(?:current|this) (?:tab|page) (?:and|then) /;
 const explicitCurrent=currentPrefix.test(g0);
 const g=g0.replace(currentPrefix,'');
 const match=/^(open|visit|view|play|watch|listen to) (?:(?:the|very) )*(?:(?:number|item|result|video) )?(last|[a-z]+|[1-9]\d?(?:st|nd|rd|th)?)(?: (?:(?:one )?(?:item|(?:search )?result|link|video)|one))?(?: (on (?:this|(?:the )?current) page|from (?:this|(?:the )?current) page|you (?:just )?showed(?: me)?(?: earlier)?|(?:just )?shown|i showed you(?: earlier)?|from (?:the|that) (?:earlier|previous) list))?(?: in ((?:a |the )?(?:new|another|separate|same|current)|this) tab)?$/.exec(g);
 if(!match||['open','not','never','close'].includes(match[2]))return;
 const cardinal=/\b(?:number|item|result|video) \w+/.test(g)?['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'].indexOf(match[2])+1:0;
 const position:number|'last'|null=match[2]==='last'?'last':cardinal||ordinal(match[2]);
 if(position===null)return;
 // A bare number needs an explicit item cue; do not reinterpret a site or name.
 if(/^\d+$/.test(match[2])&&!/\b(?:item|result|video|link|number|one)\b/.test(g))return;
 const action=['play','watch','listen to'].includes(match[1])?'play' as const:'open' as const;
 const currentPlacement=/^(?:this|(?:the )?current)$/.test(match[4]??'');
 const scope=match[3]?(match[3].endsWith(' page')?'current' as const:
  match[3].startsWith('i showed you')?'user_presented' as const:'presented' as const):explicitCurrent||currentPlacement?'current' as const:undefined;
 return {action,position,...(scope?{scope}:{})};
}

/** Recognize a topic qualifier only outside quoted operands. It can narrow
 * conversation candidates, but cannot authorize a new search or route. */
export function historicalCollectionQualifier(goal:string){
 const source=goal.trim().replace(/[.!?]+$/,'');
 const masked=objectiveClauseMask(source);
 if(!masked||! /^(?:(?:please|could you|can you|would you)\s+)*(?:open|visit|view|play|watch)\s+/i.test(masked))return;
 const boundary=/\s+from (?:the|our) (?:(?:earlier|previous) )?(?:list|results|search) (?:about|for|on)\s+/i.exec(masked);
 if(!boundary||/[;]|\b(?:then|and (?:open|search|play|visit|send))\b/i.test(masked))return;
 const start=boundary.index+boundary[0].length;
 const tail=/\s+in (?:a|the|this) (?:(?:new|another|separate|same|current|existing) )?tab$/i.exec(masked.slice(start));
 const end=tail?start+tail.index:source.length;
 const topic=source.slice(start,end).trim().replace(/^["“]|["”]$/g,'').trim();
 if(!topic||topic.length>100||/[@<>;\r\n]|https?:/i.test(topic))return;
 return {topic,itemCommand:source.slice(0,boundary.index),placement:tail?.[0]??''};
}

export function contextualOrdinal(goal:string){
 const qualified=historicalCollectionQualifier(goal);
 if(qualified){
  const item=parseContextualOrdinal(qualified.itemCommand);
  if(item&&item.scope===undefined)return {...item,scope:'presented' as const};
  return;
 }

 const exact=currentRankReference(goal)??parseContextualOrdinal(goal);
 if(exact)return exact;
 const repaired=repairOrdinalGrammar(goal);
 if(!repaired)return;
 const parsed=parseContextualOrdinal(repaired);
 return parsed?.scope==='current'&&typeof parsed.position==='number'&&parsed.position<=12?parsed:undefined;
}

export function presentedCount(goal:string){
 const g=norm(goal);
 if(/\b(?:not|never|unless|except)\b/.test(g))return;
 const matches=[...g.matchAll(/\b(?:list|show(?: me)?|tell me (?:what (?:are|is) )?|what (?:are|is)) (?:the )?(?:first|top) ([a-z]+|[1-9]\d?) (?:items|(?:search )?results|links|videos)\b/g)];
 if(matches.length!==1)return;
 const count=Number(matches[0][1])||({two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,twelve:12,eleven:11,one:1} as Record<string,number>)[matches[0][1]];
 return count>=1&&count<=12?count:undefined;
}

export async function referenceKey(value:string){
 const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
 return [...new Uint8Array(raw)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}
export function itemIdentity(item:BoundItem){
 return referenceKey(JSON.stringify([item.kind,item.url,norm(item.title)]));
}
export async function reconcilePresented(collection:PresentedCollection,position:number|'last',source:{tabId:number;url:string;documentId:string},fresh:readonly BoundItem[]){
 if(Date.now()-collection.createdAt>15*60_000)return {error:'REFERENCE_COLLECTION_STALE'} as const;
 if(collection.tabId!==source.tabId||collection.documentId!==source.documentId||collection.sourceKey!==await referenceKey(source.url))
  return {error:'REFERENCE_CONTEXT_UNAVAILABLE'} as const;
 // Newly presented lists retain original ranks, including gaps. Legacy
 // lists stored no rank and use their previously displayed dense ordering.
 const expected=position==='last'?collection.items.at(-1):
  collection.items.some(item=>item.position!==undefined)?collection.items.find(item=>item.position===position):collection.items[position-1];
 if(!expected)return {error:'REFERENCE_ITEM_MISSING'} as const;
 const keys=await Promise.all(fresh.map(itemIdentity));
 const matches=fresh.filter((_,i)=>keys[i]===expected.identity);
 if(matches.length!==1)return {error:matches.length?'REFERENCE_AMBIGUOUS':'REFERENCE_TARGET_CHANGED'} as const;
 return {item:matches[0]} as const;
}

/** Match a local catalog to the exact observation and its exposed link IDs.
 * Bindings, titles and URLs returned here are local-only data. Keep positions
 * from the observed collection, including gaps left by unsupported results. */
export function boundResultItems(
 observation: Pick<AgentContext['observation'],'id'|'elements'|'items'>,
 items:readonly BoundItem[],
 options:{groupId?:string;collection?:PageItem['collection'];kind?:PageItem['kind'];limit?:number}={},
){
 const cap=options.limit??24;
 if(!Number.isInteger(cap)||cap<1||cap>24||!observation.items?.length)return [];
 const elements=new Map<string,typeof observation.elements[number]>();
 const duplicates=new Set<string>();
 for(const element of observation.elements){
  if(elements.has(element.id))duplicates.add(element.id);
  elements.set(element.id,element);
 }
 const exposed=new Map<string,PageItem>();
 for(const entry of observation.items){
  if(exposed.has(entry.id))duplicates.add(entry.id);
  exposed.set(entry.id,entry);
 }
 const localIds=new Set<string>();
 for(const item of items){
  if(item.observationId!==observation.id)continue;
  if(localIds.has(item.id))duplicates.add(item.id);
  localIds.add(item.id);
 }
 return items.filter(item=>{
  const itemRecord=exposed.get(item.id);
  const element=elements.get(item.id);
  return !duplicates.has(item.id)&&element?.kind==='link'&&item.observationId===observation.id&&itemRecord?.observationId===observation.id&&
   item.kind===itemRecord.kind&&item.position===itemRecord.position&&item.groupId===itemRecord.groupId&&item.collection===itemRecord.collection&&
   item.title===itemRecord.title&&item.title.trim().length>0&&item.title.length<=300&&item.url.length<=450&&
   Number.isSafeInteger(item.position)&&item.position>0&&
   (!options.kind||item.kind===options.kind)&&(!options.collection||item.collection===options.collection)&&(!options.groupId||item.groupId===options.groupId);
 }).slice(0,cap);
}

/** The observed collection can expose an address, but that alone does not
 * make it safe to list as an eligible destination or execute. */
export function eligibleBoundItemUrl(item:BoundItem){
 if(item.kind==='video')return /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(item.url);
 return publicResearchUrl(item.url)===item.url;
}

/** Collect one visible content group. Missing ordinal slots are not filled
 * with later entries, nor do duplicate destinations silently change rank. */
export function collectBoundResults(
 observation:Parameters<typeof boundResultItems>[0],
 items:readonly BoundItem[],
 count:number,
 kind?:PageItem['kind'],
){
 if(!Number.isInteger(count)||count<1||count>12)return {status:'unavailable' as const,items:[],missingPositions:[]};
 const candidates=boundResultItems(observation,items,{collection:'content',kind});
 const groups=new Set(candidates.map(item=>item.groupId));
 if(groups.size!==1)return {status:groups.size?'ambiguous' as const:'unavailable' as const,items:[],missingPositions:[]};
 const target:BoundItem[]=[],missingPositions:number[]=[];
 const seen=new Set<string>();
 for(let position=1;position<=count;position++){
  const atPosition=candidates.filter(item=>item.position===position);
  if(atPosition.length>1)return {status:'ambiguous' as const,items:[],missingPositions:[]};
  const item=atPosition[0];
  if(!item||!eligibleBoundItemUrl(item)||seen.has(item.url)){missingPositions.push(position);continue}
  seen.add(item.url);target.push(item);
 }
 return {status:target.length===count?'complete' as const:'partial' as const,items:target,missingPositions};
}


/** Assign rank before destination validation and deduplication. The raw array
 * must be the local organic Google DOM capture, never model output. */
export function rankedSearchResultItems(raw:unknown,observationId:string):BoundItem[]{
 if(!Array.isArray(raw)||!observationId)return [];
 const seen=new Set<string>(),items:BoundItem[]=[];
 for(let i=0;i<Math.min(raw.length,24);i++){
  const candidate=raw[i] as {url?:unknown;title?:unknown}|null;
  if(typeof candidate?.url!=='string'||typeof candidate.title!=='string')continue;
  const url=publicResearchUrl(candidate.url),title=candidate.title.trim().slice(0,300);
  if(!url||!title||seen.has(url))continue;
  seen.add(url);
  items.push({id:'e'+(33+i),observationId,kind:'search_result',title,position:i+1,groupId:'g1',collection:'content',url});
 }
 return items;
}

export function contextualItemPhrase(goal:string){
 const qualified=historicalCollectionQualifier(goal);
 const input=qualified?qualified.itemCommand+' from the earlier list':goal.trim().replace(/[.!?]+$/,'');
 if(/\b(?:not|never|unless|except|instead)\b/i.test(input))return;
 const match=/^(?:(?:please|could you|can you|would you)\s+)*(open|visit|view|play|watch)\s+(.{3,120}?)\s+from\s+(?:the|that|my)\s+(?:earlier|previous|last)\s+(?:list|results)(?:\s+in\s+(?:a|the|this)\s+(?:new|another|separate|same|current|existing)\s+tab)?$/iu.exec(input);
 if(!match)return;
 const phrase=norm(match[2]).replace(/^the /,'');
 if(!phrase||/^(?:first|second|third|last|it|that one|one|result)(?: (?:one|item|result|link|video))?$/.test(phrase))return;
 return {action:/^(?:play|watch)$/i.test(match[1])?'play' as const:'open' as const,phrase};
}

export async function reconcilePresentedPhrase(collection:PresentedCollection,phrase:string,
 source:{tabId:number;url:string;documentId:string},fresh:readonly BoundItem[],match:'title'|'description'='description'){
 if(Date.now()-collection.createdAt>15*60_000||collection.tabId!==source.tabId||collection.documentId!==source.documentId||
    collection.sourceKey!==await referenceKey(source.url))return {error:'REFERENCE_CONTEXT_UNAVAILABLE'} as const;
 const saved=new Set(collection.items.map(item=>item.identity));
 const identities=await Promise.all(fresh.map(itemIdentity));
 const eligible=fresh.filter((_,index)=>saved.has(identities[index]));
 const matches=resolveItem(eligible,match,phrase);
 if(matches.length!==1)return {error:matches.length?'REFERENCE_AMBIGUOUS':'REFERENCE_TARGET_CHANGED'} as const;
 return {item:matches[0]};
}

/** Match explicit possessive references; actual title and origin still need live evidence. */
export function ownedGuideReference(goal:string){
 const match=/^(?:please )?open its ((?:installation|setup|getting started) guide)[.!?]*$/i.exec(goal.trim());
 return match?.[1].toLowerCase();
}

export function unresolvedDeicticItem(goal:string){
 return /^(?:please )?(?:open|visit|view|play|watch) (?:that one|that item|that link|that result|that video)[.!?]*$/i.test(goal.trim());
}
