import {hasNativeSearchScope} from './native-search';
import {pageDiscoveryAuthority} from './page-discovery';
import {contextualOrdinal} from './item-catalog';
import {tabObjective} from './browser-objectives';
import {requestedTab} from '../navigation-intent';

export type PublicSearchAuthority={engine:'google'|'youtube';query:string;placement:'new'|'current';hasFollowUp:boolean;result?:{action:'play'|'open';position:number;placement:'new'|'current'}};
const normalized=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const delimiters=/(?:[,;]\s*(?:(?:and\s+)?then\s+|and\s+)?|\s+(?:and then|then|and)\s+)(?=(?:please\s+)?(?:search|show|tell|list|read|play|open|visit|compare|summari[sz]e|check|find|scroll|describe|select|inspect)\b)/gi;
const extract=/^(?:please\s+)?search(?:\s+(google|youtube|you tube))?\s+for\s+(.+)$/i;
const unsafe=/@|https?:|[\r\n\x00-\x1f]|\b(?:password|access token|api key|otp|private key)\b/i;
// Relative queries are never literal public-search operands. The structured
// graph binder may resolve this slot from one verified public section.
export function relatedSectionTransform(engine:PublicSearchAuthority['engine'],value:string){
 if(engine==='youtube'&&/^(?:tutorials?|videos?) (?:about|on|related to) (?:that|this|the) (?:section|topic)$/i.test(value.trim()))
  return 'section_heading_tutorials' as const;
 if(engine==='google'&&/^(?:that|this|the) (?:section|topic)$/i.test(value.trim()))
  return 'section_heading' as const;
}
export const relativeSectionQuery=(value:string)=>!!(relatedSectionTransform('youtube',value)||relatedSectionTransform('google',value));
const terminator=/\s+(?:in|on)\s+(?:a |the )?(new|another|separate|same|current|this|existing) tab$/i;

// This parser supplies authority, not intent: models still parse or propose an
// operation. Each authorized clause is bound to its exact query and destination
// allocation. Unknown or repeated clauses never inherit this tab budget.
export function publicSearchAuthority(goal:string,verifiedDestination?:string,allowLeadingSearch=false):PublicSearchAuthority|undefined{
 if(hasNativeSearchScope(goal)||pageDiscoveryAuthority(goal)||/\b(?:on|in|within) (?:the )?(?:current|this) (?:page|document)\b/i.test(goal)&&!/\bsearch (?:google|youtube) for\b/i.test(goal))return;
 const clauses=goal.trim().replace(/[.!?]$/,'').split(delimiters);
 const matched=clauses.map((clause,index)=>({index,match:extract.exec(clause.trim())})).filter(row=>row.match);
 if(matched.length!==1)return;
 const {index,match}=matched[0];
 const opensBlank=index===1&&tabObjective(clauses[0])?.operation==='new'&&tabObjective(clauses[0])?.count===1;
 if(!(index===0&&allowLeadingSearch)&&!(index===1&&(opensBlank||verifiedDestination)))return;
 const sourcePlacement=terminator.exec(match![2])?.[0];
 const query=(sourcePlacement?match![2].slice(0,-sourcePlacement.length):match![2]).trim();
 if(!query||query.length>200||unsafe.test(query)||relativeSectionQuery(query)||!normalized(query))return;
 let host:string|undefined;
 if(verifiedDestination)try{host=new URL(verifiedDestination).hostname}catch{return}
 const engine=match![1]?normalized(match![1])==='google'?'google':'youtube':
  host==='youtube.com'||host==='www.youtube.com'?'youtube':'google';
 const placement=opensBlank?'new':requestedTab(sourcePlacement??'','current');
 const next=clauses.length===index+2?clauses[index+1]:undefined;
 const ordinal=next&&contextualOrdinal(next);
 const result=ordinal&&ordinal.scope!=='user_presented'&&typeof ordinal.position==='number'&&
   (ordinal.action==='play'&&engine==='youtube'&&requestedTab(next,'current')==='current'||ordinal.action==='open'&&engine==='google')?
   {action:ordinal.action,position:ordinal.position,placement:requestedTab(next,'current')}:undefined;
 return {engine,query,placement,hasFollowUp:index<clauses.length-1,...(result?{result}:{})};
}
export function matchesPublicSearch(scope:PublicSearchAuthority,engine:PublicSearchAuthority['engine'],text:string){
 return engine===scope.engine&&!unsafe.test(text)&&normalized(scope.query)===normalized(text);
}
