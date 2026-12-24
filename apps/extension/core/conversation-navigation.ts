import {sameYouTubeDestination} from './youtube';
import {assertSiteAccess} from './page-access';
import {privateInferenceSurface} from './agent/data-policy';

const hazardous=/(?:^|[/_.-])(?:logout|signout|delete|remove|purchase|unsubscribe|checkout|cancel|submit|download|publish|send|transfer|billing|admin)(?:[/_.-]|$)/i;
export function safeNavigationUrl(value:string){
 try{
  const u=new URL(value);
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!privateInferenceSurface(u.href)&&!hazardous.test(decodeURIComponent(u.pathname))&&!/\.(?:exe|zip|msi|dmg|apk)$/i.test(u.pathname);
 }catch{return false}
}
/** Canonical redirects may satisfy a site-opening goal, not a specific resource.
 * Search queries and video IDs must match, not merely the destination origin. */
export function matchesDestination(expected:string,actual:string){
 try{
  const e=new URL(expected),a=new URL(actual);
  if(e.href===a.href)return true;
  if(!safeNavigationUrl(e.href)||!safeNavigationUrl(a.href))return false;
  if(sameYouTubeDestination(a.href,e.href))return true;
  const sameHost=e.origin===a.origin||e.hostname==='www.'+a.hostname||a.hostname==='www.'+e.hostname;
  if(!sameHost)return false;
  if(e.pathname.replace(/\/$/,'')===a.pathname.replace(/\/$/,'')&&e.hash===a.hash){
   const params=(u:URL)=>JSON.stringify([...u.searchParams.entries()].sort());
   if(params(e)===params(a))return true;
   // Only ignore explicitly recognized presentation parameters.
   const relevant=(u:URL)=>JSON.stringify([...u.searchParams.entries()].filter(([key])=>!['utm_source','utm_medium','utm_campaign','utm_content','utm_term'].includes(key)).sort());
   if(relevant(e)===relevant(a))return true;
  }
  return e.pathname==='/'&&!e.search&&!e.hash&&!a.search&&!a.hash&&/^\/(?:home|feed|dashboard)?\/?$/i.test(a.pathname);
 }catch{return false}
}
export async function verifiedDestination(expected:string,actual:string){
 if(!matchesDestination(expected,actual))return false;
 await assertSiteAccess(actual);
 return true;
}
/** Use the tab update event as a wake-up hint; poll as fallback for SPA changes.
 * No events from another tab are accepted as evidence. */
export function waitForTabUpdate(tabId:number,signal:AbortSignal,ms=250){
 return new Promise<void>((resolve,reject)=>{
  let timer:ReturnType<typeof setTimeout>;
  const event=browser.tabs.onUpdated;
  const clean=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);event?.removeListener(listener)};
  const done=()=>{clean();resolve()};
  const abort=()=>{clean();reject(signal.reason)};
  const listener=(id:number)=>{if(id===tabId)done()};
  if(signal.aborted){reject(signal.reason);return}
  timer=setTimeout(done,ms);signal.addEventListener('abort',abort,{once:true});event?.addListener(listener);
 });
}
