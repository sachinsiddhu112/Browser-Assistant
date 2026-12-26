import {pageTarget,assertSiteAccess} from './page-access';
import {safeNavigationUrl} from './conversation-navigation';
import {maskCloudText} from './cloud-client';
import type {PageSnapshot} from './conversation-perception';

// Serialized into the isolated world. Read rendered text, not hidden fields,
// scripts, raw HTML or input values. Below-fold rendered content is included.
export function inspectRenderedPage(expected:string,limit:number){
 if(location.href!==expected)return null;
 const root=document.querySelector('main,[role=main],article')??document.body;
 if(!root)return null;
 const visible=(el:Element)=>el.getClientRects().length>0&&getComputedStyle(el).visibility==='visible'&&!el.closest('[hidden],[inert],[aria-hidden=true]');
 const links=[...document.querySelectorAll('a[href]')].filter(visible).flatMap(el=>{
  const a=el as HTMLAnchorElement;
  try{const u=new URL(a.href);return u.protocol==='https:'&&!u.username&&!u.password?[{url:u.href.slice(0,2000),name:(a.innerText||a.getAttribute('aria-label')||a.title||'').trim().slice(0,180)}]:[]}catch{return []}
 });
 const headings=[...root.querySelectorAll('h1,h2,h3,h4,[role=heading]')].filter(visible).map(el=>(el.textContent??'').trim().slice(0,180)).filter(Boolean).slice(0,80);
 return {url:location.href,title:document.title.slice(0,200),text:(root instanceof HTMLElement?root.innerText:root.textContent??'').slice(0,limit),headings,links:[...new Map(links.map(l=>[l.url,l])).values()].slice(0,100)};
}
export async function readRenderedPage(snapshot:PageSnapshot,limit=12000){
 const target=await pageTarget({tabId:snapshot.tabId,documentIds:[snapshot.documentId]});
 const [r]=await browser.scripting.executeScript({target,func:inspectRenderedPage,args:[snapshot.url,limit]});
 if(!r?.result||r.documentId!==snapshot.documentId||(await browser.tabs.get(snapshot.tabId)).url!==snapshot.url)throw Error('Page changed during collection.');
 await assertSiteAccess(snapshot.url);
 const links=[];
 for(const link of r.result.links)if(safeNavigationUrl(link.url))try{await assertSiteAccess(link.url);links.push({url:link.url,name:maskCloudText(link.name)})}catch{}
 return {...r.result,title:maskCloudText(r.result.title),text:maskCloudText(r.result.text),headings:r.result.headings.map(maskCloudText),links};
}
