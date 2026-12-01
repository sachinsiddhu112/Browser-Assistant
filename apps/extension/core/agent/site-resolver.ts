import {requestedTab} from '../navigation-intent';
import type {SiteIntent,TabPlacement} from '../site-intent';

export type DestinationRequest={name:string;userReference:string;suggestedUrl:string|null;placement:TabPlacement};
type VerifiedSite={key:string;url:string;at:number};
export const SAVED_DESTINATIONS='assistant.approvedDestinations';
const ttl=30*24*60*60*1000;
const norm=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const opener=/^(?:(?:please|could you|can you|would you|i (?:want|need) you to)\s+)*(?:open(?: up)?|launch|(?:bring|pull) up|go to|navigate to|take me to|visit)\s+/i;
const sequence=/\s+(?:and then|then|after that|and)\s+(?=(?:please\s+)?(?:ask|draft|write|search|find|read|summari[sz]e|show|scroll|open|go|compare|inspect|check|describe|list|play|see|look|launch|visit)\b)|[,;]\s*/i;
const clean=(x:string)=>x.trim().replace(/^the\s+/i,'').replace(/\s+(?:website|site|homepage)$/i,'').replace(/^["'“”]|["'“”]$/g,'').trim();

/** Match the copied target against the navigation clause, not the remainder of a prompt. */
export function groundedDestination(goal:string,request:DestinationRequest){
 if(/[\r\n]/.test(goal)||!norm(request.name)||!norm(request.userReference))return null;
 const parts=goal.trim().replace(/[!?]+$/,'').split(sequence);
 const first=parts[0];
 if(!first||/\b(?:do not|don't|don’t|never|instead|unless|except)\b/i.test(first))return null;
 const match=first.match(opener);
 if(!match)return null;
 const address=first.slice(match[0].length)
  .replace(/^(?:(?:a|another) )?new tab (?:for|to|with) /i,'')
  .replace(/\s+(?:in|on|into)\s+(?:(?:a|another|the|its)\s+)?(?:new|fresh|same|current|this|existing|own|separate)\s+(?:browser\s+)?tab$/i,'')
  .replace(/\s+please$/i,'').trim();
 const reference=clean(address);
 if(!reference||reference.length>80||/\b(?:or|instead|except|some|somewhere|anywhere|first|second|third|result|link)\b/i.test(reference)||
   /^(?:it|that|this|the site|my tab|a tab|tab)$/i.test(reference))return null;
 let literal:string|undefined;
 if(/^(?:https:\/\/)?[A-Za-z0-9.-]+\.[A-Za-z]{2,63}(?:\/[^\s]*)?$/.test(reference))literal=/^https:\/\//i.test(reference)?reference:'https://'+reference;
 // For a supplied URL the user literal, not the model's URL, is authoritative.
 if(!literal&&(!/^[\p{L}\p{N}][\p{L}\p{N} &'.-]{1,79}$/u.test(reference)||norm(clean(request.userReference))!==norm(reference)))return null;
 const next=goal.match(sequence);
 const follow=next?.index===undefined?undefined:goal.slice(next.index+next[0].length).trim().slice(0,450);
 const tab=requestedTab(first,/\b(?:fresh|own) (?:browser )?tab\b/i.test(first)?'new':request.placement);
 return {reference,literal,tab,follow,key:norm(reference)};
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

export function verifiedSiteRecords(raw:unknown,now=Date.now()):VerifiedSite[]{
 if(!Array.isArray(raw))return [];
 return raw.slice(0,24).filter((v):v is VerifiedSite=>!!v&&typeof v==='object'&&typeof v.key==='string'&&
  !!v.key&&v.key.length<=100&&v.key===norm(v.key)&&typeof v.url==='string'&&!!checkedSite(v.url,'current')&&
  typeof v.at==='number'&&Number.isFinite(v.at)&&v.at<=now&&v.at>=now-ttl);
}
export function rememberSite(raw:unknown,key:string,url:string,now=Date.now()){
 const record=verifiedSiteRecords([{key,url,at:now}],now)[0];
 const rest=verifiedSiteRecords(raw,now).filter(x=>x.key!==key);
 return record?[record,...rest].slice(0,24):rest;
}
