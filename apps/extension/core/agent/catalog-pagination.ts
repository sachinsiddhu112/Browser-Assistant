/** Read-only evidence for one ordinary explicitly labeled pagination control.
 * The caller separately binds browser permission, approval, document and
 * dispatch; no page scripts or model output can supply a destination.
 * Keep this function self-contained for browser.scripting.executeScript. */
export function inspectCatalogPage(expectedUrl:string,allowBackground=false){
 if(location.href!==expectedUrl||location.protocol!=='https:'||(!allowBackground&&document.visibilityState!=='visible')||
    document.querySelector('dialog[open],[aria-modal="true"]'))return;
 const page=new URL(expectedUrl);
 if(page.search||page.hash||page.username||page.password||page.port)return;
 const excluded='[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive],[role="dialog"],form,[contenteditable]';
 const rendered=(node:HTMLElement)=>!node.closest(excluded)&&node.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})&&
    node.getBoundingClientRect().width>0&&node.getBoundingClientRect().height>0;
 const clean=(text:string)=>text.normalize('NFKC').trim().replace(/\s+/gu,' ');
 const main=Array.from(document.querySelectorAll<HTMLElement>('main,[role="main"]')).filter(rendered);
 if(main.length!==1)return;
 const pager=Array.from(main[0].querySelectorAll<HTMLElement>('nav[aria-label],[role="navigation"][aria-label]'))
  .filter(node=>rendered(node)&&/^pagination$/i.test(clean(node.getAttribute('aria-label')??'')));
 const lists=Array.from(main[0].querySelectorAll<HTMLElement>('ol[aria-label],ul[aria-label],[role="list"][aria-label]'))
  .filter(node=>rendered(node)&&!node.closest('nav,[role="navigation"],aside,header,footer'));
 if(pager.length!==1||lists.length!==1)return;
 const group=clean(lists[0].getAttribute('aria-label')??'');
 if(!group||group.length>95||lists[0].children.length<1||lists[0].children.length>30)return;
 const localUrl=(href:string)=>{
  try{
   const url=new URL(href);
   if(url.origin===page.origin&&!url.username&&!url.password&&!url.search&&!url.hash&&!url.port&&url.href.length<=450)return url.href;
  }catch{/* malformed destinations are not evidence */}
 };
 const safeLink=(link:HTMLAnchorElement)=>rendered(link)&&!link.hasAttribute('download')&&
  (!link.target||link.target==='_self')&&!link.hasAttribute('ping')&&!link.relList.contains('sponsored')&&
  !Array.from(link.attributes).some(({name})=>name.startsWith('on'));
 const items:string[]=[];
 for(const row of Array.from(lists[0].children)){
  if(!(row instanceof HTMLElement)||!row.matches('li,[role="listitem"]')||!rendered(row))return;
  const anchors=Array.from(row.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(safeLink);
  if(anchors.length!==1||!clean(anchors[0].innerText))return;
  const href=localUrl(anchors[0].href);
  if(!href||href===expectedUrl||items.includes(href))return;
  items.push(href);
 }
 const state=globalThis as typeof globalThis&{__browserAssistantPagerWitness?:WeakMap<Element,string>};
 const witnesses=state.__browserAssistantPagerWitness??=new WeakMap<Element,string>();
 const identity=(node:Element)=>{
  let value=witnesses.get(node);
  if(!value){value=crypto.randomUUID();witnesses.set(node,value)}
  return value;
 };
 const links=pager[0].querySelectorAll<HTMLAnchorElement>('a[rel~="next"],a[rel~="prev"]');
 if(links.length>2)return;
 const controls:{next?:{url:string;witness:string};prev?:{url:string;witness:string}}={};
 for(const link of Array.from(links)){
  if(!safeLink(link)||!link.hasAttribute('href'))return;
  const next=link.relList.contains('next'),prev=link.relList.contains('prev');
  if(next===prev)return;
  const type=next?'next':'prev';
  const exact=next?/^next(?: page)?$/i:/^(?:previous|prev)(?: page)?$/i;
  if(controls[type]||!exact.test(clean(link.innerText))||
     link.hasAttribute('aria-label')&&!exact.test(clean(link.getAttribute('aria-label')??'')))return;
  const bounds=link.getBoundingClientRect();
  if(bounds.bottom<=0||bounds.top>=innerHeight||bounds.right<=0||bounds.left>=innerWidth)return;
  const href=localUrl(link.href);
  if(!href||href===expectedUrl)return;
  controls[type]={url:href,witness:identity(link)};
 }
 return {group,items,listWitness:identity(lists[0]),pagerWitness:identity(pager[0]),...controls};
}

export type CatalogPageEvidence=NonNullable<ReturnType<typeof inspectCatalogPage>>;

export function nextCatalogPage(source:string,evidence:CatalogPageEvidence){
 if(!evidence.next)return;
 const from=new URL(source),to=new URL(evidence.next.url);
 const old=/^(.+?)\/page\/([1-9][0-9]?)\/?$/.exec(from.pathname);
 const current=old?Number(old[2]):1;
 const root=old?.[1]??from.pathname.replace(/\/$/,'');
 if(!root||to.origin!==from.origin||to.search||to.hash||to.username||to.password||current>=12||
    to.pathname.replace(/\/$/,'')!==root+'/page/'+(current+1))return;
 return to.href;
}

export function verifiesAdjacentCatalog(source:string,previous:CatalogPageEvidence,current:CatalogPageEvidence){
 return current.prev?.url===source&&previous.group===current.group&&
  current.items.length>0&&current.items.every(item=>!previous.items.includes(item));
}
