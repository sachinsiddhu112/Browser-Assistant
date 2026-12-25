import {safeNavigationUrl} from './conversation-navigation';
type Target={name:string;role:string;href?:string;formDestination?:string;editable?:boolean;searchField?:boolean;searchSubmit?:boolean;navigation?:boolean;disclosure?:boolean};
const explicit=/\b(?:open|opne|visit|navigate|take me to|go|move|switch|search|find|look up|look for|play|pause|select|click|show|return|next|previous|back|browse)\b/i;
const sensitive=/\b(?:publish|post|send|submit|delete|remove|purchase|buy|pay|transfer|checkout|logout|sign out|unsubscribe|download|upload|install|authorize|confirm|approve|accept|follow|unfollow|like|subscribe|share|block|report|save)\b/i;
const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const negation=/\b(?:do not|don't|never|instead of|without clicking)\b/i;
const tabContext=/\b(?:in|on)\s+(?:a|the|another)\s+(?:new|fresh|separate|background)\b[^.;]{0,70}\btab\b/i;
export const hasNavigationIntent=(goal:string)=>(explicit.test(goal)||tabContext.test(goal))&&!negation.test(goal);
const compact=(s:string)=>normalized(s).replace(/ /g,'');
const researchIntent=(goal:string)=>/\b(?:read|check|inspect|compare|research|list|summari[sz]e|tell|extract|identify|continue|next)\b/i.test(goal)&&!negation.test(goal);
const searchIntent=(goal:string)=>/\b(?:search|find|look up|look for)\b/i.test(goal)&&!negation.test(goal);
const words=(s:string)=>normalized(s).split(" ").filter(w=>w.length>2&&!["the","for","and","open","official","result","website","page","new","tab","background","documentation","docs","search","google","youtube","using","with","repositories","repos"].includes(w));
export function namedSearchProvider(goal:string){
 const match=/\b(?:google search|search (?:on |in )?google|search using google)\b/i.test(goal);
 const youtube=/\b(?:youtube search|search (?:on |in )?youtube|search using youtube)\b/i.test(goal);
 return match&&!youtube?"google":youtube&&!match?"youtube":undefined;
}
export function matchesExplicitSearchQuery(goal:string,query:string){
 const subject=/\bsearch(?:\s+(?:google|youtube|on google|on youtube|using google|using youtube))?\s+for\s+(.+?)(?:\s+and\s+|\s+then\s+|[,;]|[.!?]$|$)/i.exec(goal)?.[1];
 if(!subject)return true;
 const terms=words(subject),actual=normalized(query).split(' ');
 return !terms.length||terms.every(word=>actual.includes(word))||compact(query).includes(compact(terms.join(' ')));
}
export const latestVideoIntent=(goal:string)=>/\blatest\b/i.test(goal)&&/\b(?:video|upload|play)\b/i.test(goal);
export function automaticallySearchInput(goal:string,element:Target,value?:string){
 if(!searchIntent(goal)||!element.searchField||!element.editable||sensitive.test(element.name))return false;
 return value===undefined||!!normalized(value)&&compact(goal).includes(compact(value));
}
// Explicit same-tab instructions take precedence over positive "another tab"
// wording embedded in a negated clause. This is a placement constraint, not a website alias.
export function requestsSameTab(goal:string){
 return /\b(?:in|on|using|within)\s+(?:the\s+)?(?:this|current|same|existing|original)\s+(?:browser\s+)?tab\b/i.test(goal)||
  /\b(?:without\s+(?:opening|creating|using)|(?:do not|don't|never)\s+(?:open|create|use))\s+(?:a\s+|an\s+)?(?:new|another|separate|fresh|background)\s+(?:browser\s+)?tab\b/i.test(goal);
}
function literalUrls(goal:string){
 return (goal.match(/https?:\/\/[^\s,;]+/gi)??[]).map(s=>{try{return new URL(s.replace(/[.!?]+$/,'')).href}catch{return ''}}).filter(Boolean);
}
export function automaticallyNavigate(goal:string,url:string,kind:'navigate'|'search'|'open_item',alreadyNavigated:boolean,currentUrl?:string){
 if(!(hasNavigationIntent(goal)||researchIntent(goal))||!safeNavigationUrl(url))return false;
 if(kind==='search')return searchIntent(goal);
 if(kind==='open_item')return /\b(?:open|play|select|find|visit|latest|result|video|first|second|third|top|winner|highest|number)\b/i.test(goal);
 const requested=namedSearchProvider(goal),destination=new URL(url);
 const query=destination.searchParams.get('q')??destination.searchParams.get('search_query');
 const provider=destination.origin==='https://www.google.com'&&destination.pathname==='/search'?'google':destination.origin==='https://www.youtube.com'&&destination.pathname==='/results'?'youtube':undefined;
 if(provider&&query&&searchIntent(goal)&&(!requested||requested===provider)&&compact(goal).includes(compact(query)))return true;
 const literals=literalUrls(goal);
 if(literals.length&&literals.includes(new URL(url).href))return true;
 // One model-resolved opening is authorized by the explicit website request.
 // Later direct destinations must stay within the selected site's origin and
 // be explicitly named by the user; use observed link/collection otherwise.
 if(!alreadyNavigated&&(/\b(?:open|opne|visit|navigate|go to|take me to)\b/i.test(goal)||tabContext.test(goal))&&!literals.length)return !/\b(?:an? (?:unfamiliar|unknown|random|some) (?:site|website)|some website|any website)\b/i.test(goal)&&!new URL(url).search&&!new URL(url).hash;
 if(currentUrl&&new URL(currentUrl).origin===new URL(url).origin){
  const path=normalized(new URL(url).pathname);
  return !!path&&normalized(goal).includes(path)&&!new URL(url).search;
 }
 return false;
}
export function automaticallyClick(goal:string,element:Target,source:string){
 if(!(hasNavigationIntent(goal)||researchIntent(goal))||sensitive.test(element.name))return false;
 if(automaticallySearchInput(goal,element))return true;
 if(element.searchSubmit&&searchIntent(goal)&&element.formDestination&&safeNavigationUrl(element.formDestination))return true;
 if(element.formDestination||element.editable)return false;
 if(element.role==='button'&&element.disclosure&&/\b(?:search|filter|sort|menu|latest|next|previous|expand|show|more)\b/i.test(element.name))return true;
 if(!['link','tab'].includes(element.role))return false;
 const label=normalized(element.name),request=normalized(goal);
 if(!label)return false;
 if(element.href&&!safeNavigationUrl(element.href))return false;
 const exact=(' '+request+' ').includes(' '+label+' ');
 const channel=/^(?:videos|latest|home)$/.test(label)&&/\b(?:latest|channel|video|home)\b/i.test(goal);
 if(!element.href||new URL(element.href).origin===new URL(source).origin)return exact||channel||!!element.href&&researchIntent(goal)||!!element.href&&element.navigation===true&&hasNavigationIntent(goal);
 // Cross-origin public search results: require a meaningful requested term
 // in the actual observed label or destination, not just "official" or "docs".
 const from=new URL(source),dest=new URL(element.href);
 if(!(/\/(?:search|results)\/?$/.test(from.pathname)))return false;
 const target=normalized(element.name+' '+dest.hostname+' '+dest.pathname);
 return exact||words(goal).some(word=>target.split(' ').includes(word));
}
export function automaticallyMedia(goal:string,operation:string){
 return operation==='play'?/\b(?:play|resume|start playback|start the top result|start the video)\b/i.test(goal)&&!negation.test(goal):
 operation==='pause'?/\b(?:pause|stop playback)\b/i.test(goal)&&!negation.test(goal):false;
}
export function automaticallyTab(goal:string,operation:string){
 if(negation.test(goal))return false;
 return operation==='open'?!requestsSameTab(goal)&&/\b(?:open|opne|create|new|another)\b.*\btab\b/i.test(goal):
 operation==='activate'?/\b(?:switch|activate|focus|bring|move)\b.*\btab\b/i.test(goal):
 operation==='mute'?/\b(?:mute|silence)\b/i.test(goal):operation==='unmute'?/\b(?:unmute|restore audio)\b/i.test(goal):
 operation.startsWith('zoom')?/\bzoom\b/i.test(goal):false;
}
