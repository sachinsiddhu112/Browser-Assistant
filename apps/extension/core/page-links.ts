import {LinkTarget,type GuidedCapture} from './guided-contract';
import {readYouTubeChoices} from './youtube';
import {readGuidedViewport} from './guided-page';
import {z} from 'zod';
import {discoverResearchSources,publicResearchUrl,validateResearchSources} from './research';

export function googleResultsPage(raw:string){
 try{
  const u=new URL(raw);
  return u.origin==='https://www.google.com'&&u.pathname==='/search';
 }catch{return false}
}

export function searchLinkCandidates(raw:unknown){
 return validateResearchSources(raw).map((source,i)=>({
  label:'Visible search result '+(i+1)+': '+source.title,url:source.url,
 }));
}

export async function visibleSearchLinks(target:{tabId:number;documentIds?:string[]},url:string){
 if(!googleResultsPage(url))return [];
 const [capture]=await browser.scripting.executeScript({target,func:discoverResearchSources,args:[true]});
 if(!capture?.documentId||(target.documentIds&&!target.documentIds.includes(capture.documentId)))throw new Error('The search page changed.');
 const latest=await browser.tabs.get(target.tabId);
 if(!latest.active||latest.url!==url)throw new Error('The search page changed.');
 return searchLinkCandidates(capture.result);
}

export function youtubeResultsQuery(raw:string){
 try{
  const u=new URL(raw),queries=u.searchParams.getAll('search_query');
  return u.origin==='https://www.youtube.com'&&u.pathname==='/results'&&queries.length===1&&queries[0].trim()?queries[0]:null;
 }catch{return null}
}

type BoundPage={tabId:number;documentIds:string[]};
type Item=z.infer<typeof LinkTarget>;
export async function visiblePageLinks(target:BoundPage,url:string,captured?:z.infer<typeof GuidedCapture>['links']):Promise<Item[]>{
 if(googleResultsPage(url)){
  const links=await visibleSearchLinks(target,url);
  return links.map(link=>({...link,id:crypto.randomUUID(),kind:'search_result'}));
 }
 const query=youtubeResultsQuery(url);
 if(query){
  const [r]=await browser.scripting.executeScript({target,func:readYouTubeChoices,args:[query,true]});
  if(!r?.documentId||!target.documentIds.includes(r.documentId))throw new Error('The results page changed.');
  return (r.result??[]).flatMap((choice,i)=>{
   if(!/^[\w-]{11}$/.test(choice.id))return [];
   const item=LinkTarget.safeParse({id:crypto.randomUUID(),kind:'youtube_video',label:('Visible video '+(i+1)+': '+choice.title).slice(0,160),
    url:'https://www.youtube.com/watch?v='+choice.id});
   return item.success?[item.data]:[];
  });
 }
 if(!captured){
  const [r]=await browser.scripting.executeScript({target,func:readGuidedViewport});
  if(!r?.documentId||!target.documentIds.includes(r.documentId)||r.result?.kind!=='snapshot')throw new Error('The page changed.');
  captured=r.result.links;
 }
 const origin=new URL(url).origin;
 return captured.filter(item=>new URL(item.url).origin===origin||publicResearchUrl(item.url)===item.url);
}

export function pageCatalogKind(url:string){
 return googleResultsPage(url)?'search_results':youtubeResultsQuery(url)?'video_results':'visible_items';
}

export function itemLabels(items:readonly Item[]){
 return items.map((item,index)=>item.kind?item.label:'Visible item '+(index+1)+': '+item.label);
}

// This token stays local. It binds a routed request to the originating
// document and ordered item list, without including this data in a model request.
export async function pageCatalogKey(documentId:string,items:readonly Item[]){
 const bytes=new TextEncoder().encode(JSON.stringify([documentId,items.map(item=>[item.kind??'link',item.label,item.url])]));
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
