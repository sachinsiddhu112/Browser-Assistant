import {safeNavigationUrl} from './conversation-navigation';
type Target={name:string;role:string;href?:string;formDestination?:string;editable?:boolean};
const explicit=/\b(?:open|opne|visit|navigate|take me to|go|move|switch|search|find|play|pause|select|click|show|return|next|previous|back|browse)\b/i;
const sensitive=/\b(?:publish|post|send|submit|delete|remove|purchase|buy|pay|transfer|checkout|logout|sign out|unsubscribe|download|upload|install|authorize|confirm|approve|accept|follow|unfollow|like|subscribe|share|block|report|save)\b/i;
const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const negation=/\b(?:do not|don't|never|instead of|without clicking)\b/i;
export const hasNavigationIntent=(goal:string)=>explicit.test(goal)&&!negation.test(goal);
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
 if(!hasNavigationIntent(goal)||!safeNavigationUrl(url))return false;
 if(kind==='search')return /\b(?:search|find|look up)\b/i.test(goal);
 if(kind==='open_item')return /\b(?:open|play|select|find|latest|result|video|first|second|third)\b/i.test(goal);
 const literals=literalUrls(goal);
 if(literals.length&&literals.includes(new URL(url).href))return true;
 // One model-resolved opening is authorized by the explicit website request.
 // Later direct destinations must stay within the selected site's origin and
 // be explicitly named by the user; use observed link/collection otherwise.
 if(!alreadyNavigated&&/\b(?:open|opne|visit|navigate|go to|take me to)\b/i.test(goal)&&!literals.length)return !/\b(?:an? (?:unfamiliar|unknown|random|some) (?:site|website)|some website|any website)\b/i.test(goal)&&!new URL(url).search&&!new URL(url).hash;
 if(currentUrl&&new URL(currentUrl).origin===new URL(url).origin){
  const path=normalized(new URL(url).pathname);
  return !!path&&normalized(goal).includes(path)&&!new URL(url).search;
 }
 return false;
}
export function automaticallyClick(goal:string,element:Target,source:string){
 if(!hasNavigationIntent(goal)||element.formDestination||element.editable||sensitive.test(element.name)||sensitive.test(goal))return false;
 if(!['link','tab'].includes(element.role))return false;
 if(element.href){
  if(!safeNavigationUrl(element.href))return false;
  if(new URL(element.href).origin!==new URL(source).origin)return false;
 }
 const label=normalized(element.name),request=normalized(goal);
 if(!label)return false;
 // Require the observed label to be part of the requested objective, not
 // merely a model-supplied assertion that a generic control is harmless.
 return (' '+request+' ').includes(' '+label+' ')||/^(?:videos|latest|home)$/.test(label)&&/\b(?:latest|channel|video|home)\b/i.test(goal);
}
export function automaticallyMedia(goal:string,operation:string){
 return operation==='play'?/\b(?:play|resume|start playback)\b/i.test(goal)&&!negation.test(goal):
 operation==='pause'?/\b(?:pause|stop playback)\b/i.test(goal)&&!negation.test(goal):false;
}
export function automaticallyTab(goal:string,operation:string){
 if(negation.test(goal))return false;
 return operation==='open'?!requestsSameTab(goal)&&/\b(?:open|opne|create|new|another)\b.*\btab\b/i.test(goal):
 operation==='activate'?/\b(?:switch|activate|focus|bring|move)\b.*\btab\b/i.test(goal):
 operation==='mute'||operation==='unmute'?new RegExp('\\b'+operation+'\\b','i').test(goal):
 operation.startsWith('zoom')?/\bzoom\b/i.test(goal):false;
}
