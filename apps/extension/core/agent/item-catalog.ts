import type {PageItem} from '@browser-assistant/shared';
import type {PresentedCollection} from '../working-chat';
import {clearNavigationReference} from '../navigation-intent';

export type BoundItem=PageItem & {url:string;nodeRef?:string};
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
export function contextualOrdinal(goal:string){
 const g=norm(goal).replace(/^(?:(?:please|can you|could you|would you) )+/,'').replace(/ please$/,'');
 const match=/^(open|visit|view|play|watch) (?:(?:the|very) )*(?:(?:number|item|result|video) )?(last|[a-z]+|[1-9]\d?(?:st|nd|rd|th)?)(?: (?:one|item|(?:search )?result|link|video))?(?: in (?:a|the|this) (?:new|another|same|current) tab)?$/.exec(g);
 if(!match||['open','not','never','close'].includes(match[2]))return;
 const cardinal=/\b(?:number|item|result|video) \w+/.test(g)?['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'].indexOf(match[2])+1:0;
 const position:number|'last'|null=match[2]==='last'?'last':cardinal||ordinal(match[2]);
 if(position===null)return;
 // A bare number needs an explicit item cue; do not reinterpret a site or name.
 if(/^\d+$/.test(match[2])&&!/\b(?:item|result|video|link|number|one)\b/.test(g))return;
 const action=['play','watch'].includes(match[1])?'play' as const:'open' as const;
 return {action,position};
}

export function presentedCount(goal:string){
 const g=norm(goal);
 if(/\b(?:not|never|unless|except)\b/.test(g))return;
 const matches=[...g.matchAll(/\b(?:list|show(?: me)?|tell me (?:what (?:are|is) )?|what (?:are|is)) (?:the )?(?:first|top) ([a-z]+|[1-9]\d?) (?:items|results|links|videos)\b/g)];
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
 const expected=collection.items[position==='last'?collection.items.length-1:position-1];
 if(!expected)return {error:'REFERENCE_ITEM_MISSING'} as const;
 const keys=await Promise.all(fresh.map(itemIdentity));
 const matches=fresh.filter((_,i)=>keys[i]===expected.identity);
 if(matches.length!==1)return {error:matches.length?'REFERENCE_AMBIGUOUS':'REFERENCE_TARGET_CHANGED'} as const;
 return {item:matches[0]} as const;
}
