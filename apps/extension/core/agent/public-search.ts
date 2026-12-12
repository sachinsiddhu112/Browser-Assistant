import type {BrowserAdapter, BrowserTab} from './browser-adapter';
import {assertSiteAccess} from '../page-access';

export type SearchProvider='google'|'youtube';
type SearchPlacement='current'|'new'|'background';
const endpoints={
 google:{origin:'https://www.google.com',path:'/search',parameter:'q',label:'Google'},
 youtube:{origin:'https://www.youtube.com',path:'/results',parameter:'search_query',label:'YouTube'},
} as const;

export function publicSearchDestination(provider:SearchProvider,query:string){
 const {origin,path,parameter,label}=endpoints[provider];
 const url=origin+path+'?'+parameter+'='+encodeURIComponent(query);
 function accepts(raw:string){
  try{
   const actual=new URL(raw);
   const values=actual.searchParams.getAll(parameter);
   return actual.origin===origin&&actual.pathname===path&&!actual.username&&!actual.password&&!actual.hash&&
    values.length===1&&values[0]===query;
  }catch{return false}
 }
 return {url,label,accepts};
}

/** Dispatch once from a verified source. Navigation by itself is not a receipt. */
export async function dispatchPublicSearch(
 adapter:Pick<BrowserAdapter,'createTab'|'navigateTab'>,
 search:ReturnType<typeof publicSearchDestination>,
 input:{sourceId:number;windowId:number;placement:SearchPlacement;signal:AbortSignal;revalidate():Promise<boolean>},
):Promise<{kind:'source_changed'}|{kind:'dispatched';tab:BrowserTab|undefined}>{
 input.signal.throwIfAborted();
 await assertSiteAccess(search.url);
 if(!await input.revalidate())return {kind:'source_changed'};
 input.signal.throwIfAborted();
 const tab=input.placement==='current'?await adapter.navigateTab(input.sourceId,search.url):
  await adapter.createTab(input.windowId,search.url,input.placement==='new');
 return {kind:'dispatched',tab};
}
