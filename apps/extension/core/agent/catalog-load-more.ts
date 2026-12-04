export type CatalogLoadMorePhase='capture'|'dispatch'|'verify';
type CatalogLoadMoreResult='ready'|'not_dispatched'|'dispatched'|'pending'|'changed'|{kind:'verified';url:string};

/** One reviewed native button, attached to one bounded public link catalog.
 * The page cannot substitute a new button or a changed ordered prefix. */
export function catalogLoadMore(expectedUrl:string,title:string,nonce:string,phase:CatalogLoadMorePhase):CatalogLoadMoreResult{
 const refused=phase==='verify'?'changed':'not_dispatched';
 if(location.href!==expectedUrl||location.protocol!=='https:'||document.visibilityState!=='visible'||
    document.querySelector('dialog[open],[aria-modal="true"]')||!title.trim()||title.length>100||!/^[a-f\d-]{36}$/i.test(nonce))return refused;
 const excluded='form,header,footer,nav,aside,[role="navigation"],[role="dialog"],[role="log"],[contenteditable],[data-private],[data-sensitive],[data-ad],[hidden],[inert],[aria-hidden="true"]';
 const visible=(node:HTMLElement)=>!node.closest(excluded)&&node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  node.getBoundingClientRect().width>0&&node.getBoundingClientRect().height>0;
 const norm=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const buttons=document.querySelectorAll<HTMLButtonElement>('button');
 if(buttons.length>160)return refused;
 const matches=Array.from(buttons).filter(button=>visible(button)&&norm(button.innerText)==='load more');
 if(matches.length!==1)return refused;
 const button=matches[0],root=button.closest('main,[role="main"],article');
 const regionId=button.getAttribute('aria-controls')??'';
 if(!root||button.form||button.getAttribute('type')!=='button'||button.hasAttribute('formaction')||
    button.hasAttribute('onclick')||button.getAttribute('aria-label')&&norm(button.getAttribute('aria-label')!)!=='load more'||
    !/^[A-Za-z][\w-]{0,63}$/.test(regionId))return refused;
 const regions=document.querySelectorAll<HTMLElement>('#'+regionId);
 const list=regions[0];
 if(regions.length!==1||!list.matches('ul,ol,[role="list"]')||!root.contains(list)||list.contains(button)||!visible(list))return refused;
 const links=list.querySelectorAll<HTMLAnchorElement>('a[href]');
 if(!links.length||links.length>48)return refused;
 const rows:Array<{identity:string;label:string;url:string}>=[];
 for(const link of links){
  if(!visible(link)||link.hasAttribute('download')||link.relList.contains('sponsored')||
     !link.closest('li,[role="listitem"]')||!list.contains(link.closest('li,[role="listitem"]')))return refused;
  let destination:URL,path:string;
  try{destination=new URL(link.href);path=decodeURIComponent(destination.pathname)}catch{return refused}
  if(destination.origin!==location.origin||destination.username||destination.password||destination.search||destination.hash||
     /(?:^|\/)(?:checkout|billing|accounts?|admin|auth|api|delete|logout|remove|purchase|unsubscribe)(?:\/|$)/i.test(path))return refused;
  const label=norm(link.innerText);
  if(!label)return refused;
  rows.push({label,url:destination.href,identity:JSON.stringify([destination.href,label])});
 }
 const identities=rows.map(row=>row.identity);
 if(new Set(identities).size!==identities.length)return refused;
 const enabled=()=>!button.disabled&&!button.matches(':disabled')&&button.getAttribute('aria-disabled')!=='true';
 const unobscured=()=>{
  const box=button.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2;
  const top=document.elementFromPoint(x,y);
  return top!==null&&button.contains(top);
 };
 const named=rows.filter(row=>row.label===norm(title));
 const existing=named.length>0;
 type Proof={nonce:string;button:HTMLButtonElement;list:HTMLElement;identities:string[];sent:boolean};
 const state=globalThis as typeof globalThis&{__browserAssistantCatalogLoadMore?:Proof};
 if(phase==='capture'){
  if(existing||!enabled()||!unobscured())return refused;
  state.__browserAssistantCatalogLoadMore={nonce,button,list,identities,sent:false};
  return 'ready';
 }
 const prior=state.__browserAssistantCatalogLoadMore;
 if(!prior||prior.nonce!==nonce||prior.button!==button||prior.list!==list||
    prior.identities.some((value,index)=>identities[index]!==value))return refused;
 if(phase==='dispatch'){
  if(prior.sent||existing||!enabled()||!unobscured()||identities.length!==prior.identities.length)return refused;
  prior.sent=true;
  HTMLButtonElement.prototype.click.call(button);
  return 'dispatched';
 }
 if(!prior.sent)return refused;
 if(identities.length===prior.identities.length||!named.length)return 'pending';
 if(named.length!==1)return 'changed';
 delete state.__browserAssistantCatalogLoadMore;
 return {kind:'verified',url:named[0].url};
}
