import {authorizedTabPlan} from './browser-objectives';
import {requestedTab} from '../navigation-intent';
import {parseNamedSite,type SiteIntent,type TabPlacement} from '../site-intent';

export type DestinationRequest={name:string;userReference:string;suggestedUrl:string|null;placement:TabPlacement|'background'};
export type VerifiedSite={key:string;url:string;at:number;name?:string;aliases?:string[];source?:'user_saved'|'verified_navigation'};
export const SAVED_DESTINATIONS='assistant.approvedDestinations';
const ttl=30*24*60*60*1000;
export const destinationKey=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const opener=/^(?:(?:please|could you|can you|would you|i (?:want|need) you to)\s+)*(?:open(?: up)?|launch|(?:bring|pull) up|go to|navigate to|take me to|visit)\s+/i;
const sequence=/\s+(?:and then|then|after that|followed by)\s+|\s+and\s+(?=(?:please\s+)?(?:ask|draft|write|search|find|read|summari[sz]e|show|scroll|open|go|compare|inspect|check|describe|list|play|see|look|launch|visit|fill|type|enter|select|click|send|submit|review|extract|count|close|delete|download|upload|print|copy|save|archive|sort|filter|translate)\b)|[,;]\s*(?:(?:and then|then|after that|followed by)\s+)?/i;
export const destinationFollowUp=(goal:string)=>goal.split(sequence).length>1;
const clean=(x:string)=>x.trim().replace(/^the\s+/i,'').replace(/\s+(?:website|site|homepage)$/i,'').replace(/^["'“”]|["'“”]$/g,'').trim();

/** Match the copied target against the navigation clause, not the remainder of a prompt. */
export function groundedDestination(goal:string,request?:DestinationRequest){
 if(/[\r\n]/.test(goal)||(request&&(!destinationKey(request.name)||!destinationKey(request.userReference))))return null;
 const parts=goal.trim().replace(/[!?]+$/,'').split(sequence);
 const first=parts[0];
 if(!first||authorizedTabPlan(first).length||/\b(?:do not|don't|don’t|never|instead|unless|except)\b/i.test(first))return null;
 const match=first.match(opener);
 if(!match)return null;
 const address=first.slice(match[0].length)
  .replace(/^(?:(?:a|another) )?new tab (?:for|to|with) /i,'')
  .replace(/\s+(?:in|on|into)\s+(?:(?:a|another|the|its)\s+)?(?:new|fresh|same|current|this|existing|own|separate|background)\s+(?:browser\s+)?tab[.]?$/i,'')
  .replace(/\s+please$/i,'').trim();
 const savedOnly=/^(?:my |the )?saved\s+/i.test(address);
 const reference=clean(savedOnly?address.replace(/^(?:my |the )?saved\s+/i,''):address);
 if(!reference||reference.length>80||/\b(?:or|instead|except|some|somewhere|anywhere|first|second|third|result|link)\b/i.test(reference)||
   /^(?:it|that|this|the site|my tab|a tab|tab)$/i.test(reference))return null;
 let literal:string|undefined;
 if(!savedOnly&&/^(?:https:\/\/)?[A-Za-z0-9.-]+\.[A-Za-z]{2,63}(?:\/[^\s]*)?$/.test(reference))literal=/^https:\/\//i.test(reference)?reference:'https://'+reference;
 // For a supplied URL the user literal, not the model's URL, is authoritative.
 if(!literal&&(!/^[\p{L}\p{N}][\p{L}\p{N} &'.()’-]{1,79}$/u.test(reference)||request&&destinationKey(clean(request.userReference))!==destinationKey(reference)))return null;
 const next=goal.match(sequence);
 const follow=next?.index===undefined?undefined:goal.slice(next.index+next[0].length).trim().slice(0,450);
 const background=request?.placement==='background'||/\bbackground (?:browser )?tab\b/i.test(first);
 const placement=request?.placement==='current'?'current':'new';
 const tab=requestedTab(first,background||/\b(?:fresh|own) (?:browser )?tab\b/i.test(first)?'new':placement);
 return {reference,literal,tab,follow,...(background&&tab==='new'?{background:true as const}:{}),...(savedOnly?{savedOnly:true as const}:{}),key:destinationKey(reference),explicitSite:!!literal||!!parseNamedSite(first)};
}

/** Syntactic public HTTPS policy. This does not establish publisher identity. */
export function checkedSite(raw:string,tab:TabPlacement,goal?:string):SiteIntent|null{
 try{
  if(raw.length>450||!/^https:\/\//i.test(raw)||/[\s\\\x00-\x1f]/.test(raw))return null;
  const u=new URL(raw);
  const host=u.hostname;
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||
    !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)||
    /(?:^|\.)(?:local|localhost|internal|test|invalid|onion|lan|home|corp|arpa|example)$/i.test(host)||
    host.split('.').some(label=>label.startsWith('xn--')||label.length>63)||
    /%(?:25|2f|5c)/i.test(u.pathname)||
    /(?:^|[/_.-])(?:logout|signout|delete|remove|purchase|unsubscribe|checkout|cancel|submit|download|admin|billing)(?:[/_.-]|$)/i.test(decodeURIComponent(u.pathname))||
    /\.(?:zip|exe|dmg|msi|deb|apk|pdf|csv|docx?|xlsx?|xml|json)$/i.test(u.pathname))return null;
  return {url:u.href,origin:u.origin,tab,goal};
 }catch{return null}
}

/** Limit redirects to the same resource. Only the standard www alias can change origin. */
export function verifiedNamedLanding(requested:string,landed:string){
 const a=checkedSite(requested,'current'),b=checkedSite(landed,'current');
 if(!a||!b)return false;
 const u=new URL(a.url),v=new URL(b.url);
 return (u.origin===v.origin||u.hostname==='www.'+v.hostname||v.hostname==='www.'+u.hostname)&&
  u.pathname.replace(/\/$/,'')===v.pathname.replace(/\/$/,'');
}

export function verifiedSiteRecords(raw:unknown,now=Date.now(),persistent=false):VerifiedSite[]{
 if(!Array.isArray(raw))return [];
 return raw.slice(0,24).filter((v):v is VerifiedSite=>!!v&&typeof v==='object'&&typeof v.key==='string'&&
  !!v.key&&v.key.length<=100&&v.key===destinationKey(v.key)&&typeof v.url==='string'&&!!checkedSite(v.url,'current')&&
  typeof v.at==='number'&&Number.isFinite(v.at)&&v.at<=now&&v.at>=0&&(persistent||v.at>=now-ttl)).map(v=>({
   key:v.key,url:v.url,at:v.at,
   ...(persistent?{name:typeof v.name==='string'&&v.name.length<=80&&destinationKey(v.name)===v.key?v.name:v.key,
    aliases:Array.isArray(v.aliases)?[...new Set(v.aliases.filter(x=>typeof x==='string'&&x.length<=80).map(destinationKey).filter(Boolean))].slice(0,8):[],
    source:v.source==='user_saved'?'user_saved' as const:'verified_navigation' as const}:{})}));
}
export function rememberSite(raw:unknown,key:string,url:string,now=Date.now(),persistent=false){
 const records=verifiedSiteRecords(raw,now,persistent);
 const existing=records.find(x=>x.key===key||x.aliases?.includes(key));
 if(persistent&&existing)return records;
 const record=verifiedSiteRecords([{key,url,at:now}],now,persistent)[0];
 const rest=records.filter(x=>x.key!==key);
 if(persistent&&rest.length>=24)return records;
 return record?[record,...rest].slice(0,24):rest;
}

/** One priority order for grounded names, independent of provider availability. */
export function trustedDestination(request:NonNullable<ReturnType<typeof groundedDestination>>,
 saved:readonly VerifiedSite[],conversation:readonly VerifiedSite[]){
 const place=(site:SiteIntent):SiteIntent=>request.background?{...site,background:true}:site;
 if(request.literal){
  const site=checkedSite(request.literal,request.tab,request.follow);
  return site?{site:place(site),source:'explicit' as const}:undefined;
 }
 // A request for the named official publisher must not inherit a similarly
 // named saved or previously visited third-party destination.
 if(!request.savedOnly&&request.key==='official react documentation'){
  const site=checkedSite('https://react.dev/',request.tab,request.follow);
  return site?{site:place(site),source:'known_origin' as const}:undefined;
 }
 for(const [source,records] of [['saved',saved],['conversation',conversation]] as const){
  if(request.savedOnly&&source!=='saved')break;
  const matches=records.filter(record=>record.key===request.key||record.aliases?.includes(request.key));
  if(matches.length>1)return;
  const record=matches[0];
  if(record){
   const site=checkedSite(record.url,request.tab,request.follow);
   if(site)return {site:place(site),source};
  }
 }
 if(request.savedOnly)return;
 const known=parseNamedSite('Open '+request.reference.replace(/^my (?=(?:gmail|google mail)$)/i,'')+' in a new tab')?.known;
 const site=known&&checkedSite(known.url,request.tab,request.follow);
 return site?{site:place(site),source:'known_origin' as const}:undefined;
}

/** The Gmail home entry point commonly canonicalizes to the selected account's
 * inbox. This exception does not authorize individual message URLs or redirects. */
export function verifiedMailboxLanding(requested:string,landed:string){
 try{
  const from=new URL(requested),to=new URL(landed);
  return from.href==='https://mail.google.com/'&&to.origin===from.origin&&
   !to.username&&!to.password&&!to.search&&/^\/mail\/(?:u\/\d+\/)?$/.test(to.pathname)&&
   (!to.hash||/^#(?:inbox|all)$/.test(to.hash));
 }catch{return false}
}
