import type {AgentContext,PageItem} from '@browser-assistant/shared';
import {boundResultItems,eligibleBoundItemUrl,goalContains,itemIdentity,resolveItem,type BoundItem} from './item-catalog';

type Observation=Pick<AgentContext['observation'],'id'|'elements'|'items'>;
type DocumentBinding={tabId:number;documentId:string};
type Scope={groupId?:string;collection?:PageItem['collection'];kind?:PageItem['kind']};

/** These are trusted, locally grounded references from the current request
 * or an authoritative prior presentation, never a model-generated permission. */
export type TrustedItemReference=(
 |{type:'ordinal';position:number}
 |{type:'title';title:string}
 |{type:'description';description:string}
 |{type:'domain';domain:string}
 |{type:'presented_item';identity:string}
 |{type:'relative';anchorIdentity:string;relation:'next'|'previous'}
)&Scope;
export type TargetRequest={
 expected:DocumentBinding&{observationId:string};
 live:DocumentBinding;
 action:'open'|'play';
 proposedId?:string;
 reference?:TrustedItemReference;
};
type Failure='OBSERVATION_MISMATCH'|'REFERENCE_CONTEXT_UNAVAILABLE'|'REFERENCE_ITEM_MISSING'|'REFERENCE_TARGET_CHANGED'|
 'INVALID_ELEMENT_REFERENCE'|'REFERENCE_NOT_GROUNDED'|'REFERENCE_AMBIGUOUS';
type Resolution=
 |{status:'resolved';item:BoundItem;requiresReview:boolean}
 |{status:'ambiguous';choices:BoundItem[]}
 |{status:'unavailable';code:Failure};
const fail=(code:Failure):Resolution=>({status:'unavailable',code});
const suitable=(action:TargetRequest['action'],item:BoundItem)=>(action==='play'?item.kind==='video':item.kind!=='video')&&eligibleBoundItemUrl(item);
const consume=(s:string)=>s.trim().length>0&&s.length<=300;
const opaqueIdentity=(hash:string)=>/^[a-f0-9]{64}$/.test(hash);

function domainCandidates(items:BoundItem[],value:string){
 const domain=value.toLowerCase().replace(/\.$/,'');
 if(!/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(domain)||domain.length>253)return [];
 return items.filter(item=>{
  try{return new URL(item.url).hostname.toLowerCase()===domain}catch{return false}
 });
}

/** Resolve against one current local snapshot. Result IDs remain proposals
 * until rebound to the current document; this helper never dispatches an
 * action, grants permission, or replaces a website/action safety review. */
export async function resolveObservedTarget(
 observation:Observation,
 items:readonly BoundItem[],
 request:TargetRequest,
):Promise<Resolution>{
 const {expected,live,action,proposedId,reference}=request;
 if(observation.id!==expected.observationId)return fail('OBSERVATION_MISMATCH');
 if(!expected.documentId||expected.documentId!==live.documentId||expected.tabId!==live.tabId)
  return fail('REFERENCE_CONTEXT_UNAVAILABLE');
 const bound=boundResultItems(observation,items,reference);
 if(!reference){
  const possible=bound.find(item=>item.id===proposedId);
  return possible&&suitable(action,possible)?{status:'resolved',item:possible,requiresReview:true}:fail('INVALID_ELEMENT_REFERENCE');
 }
 let matches:BoundItem[];
 switch(reference.type){
  case 'ordinal':{
   if(!Number.isSafeInteger(reference.position)||reference.position<1)return fail('REFERENCE_NOT_GROUNDED');
   // Find the observed position before applying suitability filters; it
   // must not be compacted to the next link if the position is ineligible.
   matches=resolveItem(bound,'position',String(reference.position),reference.groupId);
   break;
  }
  case 'title':
   matches=consume(reference.title)?resolveItem(bound,'title',reference.title):[];
   break;
  case 'description':
   matches=consume(reference.description)?resolveItem(bound,'description',reference.description):[];
   break;
  case 'domain':
   matches=domainCandidates(bound,reference.domain);
   break;
  case 'presented_item':
  case 'relative':{
   const identity=reference.type==='relative'?reference.anchorIdentity:reference.identity;
   if(!opaqueIdentity(identity))return fail('REFERENCE_NOT_GROUNDED');
   const hashes=await Promise.all(bound.map(itemIdentity));
   const found=bound.filter((_,i)=>hashes[i]===identity);
   if(reference.type==='presented_item')matches=found;
   else {
    if(found.length!==1)return fail(found.length?'REFERENCE_AMBIGUOUS':'REFERENCE_TARGET_CHANGED');
    const anchor=found[0],position=anchor.position+(reference.relation==='next'?1:-1);
    matches=bound.filter(item=>item.groupId===anchor.groupId&&item.position===position);
   }
   break;
  }
 }
 if(!matches.length)return fail(reference.type==='presented_item'||reference.type==='relative'?'REFERENCE_TARGET_CHANGED':'REFERENCE_ITEM_MISSING');
 if(proposedId&&!matches.some(item=>item.id===proposedId))return fail('REFERENCE_NOT_GROUNDED');
 // A model ID must not silently disambiguate a user reference. Choices are
 // still rechecked by the caller before website review and dispatch.
 const eligible=matches.filter(item=>suitable(action,item));
 if(matches.length>1)return eligible.length?{status:'ambiguous',choices:eligible}:fail('INVALID_ELEMENT_REFERENCE');
 const item=eligible[0];
 if(!item)return fail('INVALID_ELEMENT_REFERENCE');
 return {status:'resolved',item,requiresReview:
  reference.type==='description'||reference.type==='domain'||reference.type==='relative'};
}

/** Ground a legacy resolver's text in verbatim user language. A caller that
 * has already extracted an authoritative ordinal or presented key should
 * pass that structured reference directly instead of relying on this check. */
export function groundedTextReference(goal:string,type:'title'|'description',value:string):TrustedItemReference|undefined{
 if(!consume(value)||!goalContains(goal,value)||/\b(?:not|never|unless|except)\b/i.test(goal)||
  !/^(?:(?:please|could you|can you|would you)\s+)*(?:open|visit|view|play|watch|listen to)\s+/i.test(goal.trim()))return;
 return type==='title'?{type,title:value}:{type,description:value};
}
