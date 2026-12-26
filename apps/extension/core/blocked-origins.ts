/** User policy for assistant actions, not a Chrome-wide network filter. */
export const BLOCKED_ORIGINS_KEY='assistant.blockedOrigins';
export const BLOCKED_ORIGIN_LIMIT=100;
export const ORIGIN_BLOCKED='This website is blocked in Browser Assistant. Manage it in Website access.';
export const UNKNOWN_HISTORY='Browser Assistant can’t check the previous page against your blocked list. Use Chrome’s Back button instead.';

export function webOrigin(value:string):string|null{
 try{
  const url=new URL(value);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname||url.hostname.includes('*'))return null;
  url.hostname=url.hostname.replace(/\.$/,'');
  return url.origin;
 }catch{return null}
}
export function originFromInput(value:string){
 const input=value.trim();
 if(!input||input.length>2048||/\s|\\/.test(input)||(/^[a-z][a-z\d+.-]*:/i.test(input)&&!/^https?:\/\//i.test(input)&&!/^[-.\w]+:\d+(?:\/|$)/.test(input)))return null;
 try{const u=new URL(/^https?:\/\//i.test(input)?input:'https://'+input);const origin=webOrigin(u.href);if(!origin)return null;const path=u.pathname.replace(/\/\*$/,'').replace(/\/+$/,'');return origin+path+(u.search||'')+(u.hash||'')}catch{return null}
}
export async function readBlockedOrigins(){
 const settings=await browser.storage.local.get(BLOCKED_ORIGINS_KEY);
 const raw:unknown=settings[BLOCKED_ORIGINS_KEY];
 if(raw===undefined)return [];
 if(!Array.isArray(raw)||raw.length>BLOCKED_ORIGIN_LIMIT||raw.some(v=>typeof v!=='string'||originFromInput(v)!==v))
  throw new Error('Could not verify your blocked websites. Check Website access.');
 return raw as string[];
}
export async function assertOriginAllowed(...addresses:(string|undefined)[]){
 const blocked=await readBlockedOrigins();
 if(addresses.some(address=>address&&blocked.some(rule=>matchesBlockedRule(rule,address))))throw new Error(ORIGIN_BLOCKED);
}
export async function assertTabOriginAllowed(tab:{url?:string;pendingUrl?:string},requireKnown=false){
 const blocked=await readBlockedOrigins();
 if(blocked.length&&requireKnown&&!tab.url)throw new Error('Browser Assistant can’t verify this tab’s address against your blocked list.');
 if([tab.url,tab.pendingUrl].some(url=>url&&blocked.some(rule=>matchesBlockedRule(rule,url))))throw new Error(ORIGIN_BLOCKED);
}

/** A host entry covers its origin; a path entry covers that path and descendants.
 * Query/fragment, if provided, constrain the rule to the exact specified part. */
export function matchesBlockedRule(rule:string,address:string){
 try{
  const r=new URL(rule),u=new URL(address);
  if(webOrigin(rule)!==webOrigin(address))return false;
  const path=(v:URL)=>decodeURIComponent(v.pathname).replace(/\/+$/,'')||'/';
  const base=path(r),actual=path(u);
  return (base==='/'||actual===base||actual.startsWith(base+'/'))&&(!r.search||r.search===u.search)&&(!r.hash||r.hash===u.hash);
 }catch{return webOrigin(rule)===webOrigin(address)}
}
