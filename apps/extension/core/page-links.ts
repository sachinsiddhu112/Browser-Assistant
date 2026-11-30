import {discoverResearchSources,validateResearchSources} from './research';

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
