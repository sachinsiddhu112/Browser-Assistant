export type SectionEvidence=
 | {status:'verified';heading:string;excerpts:string[]}
 | {status:'missing'|'ambiguous'|'unavailable'};

/** Isolated-world read-only capture. Keep this function self-contained for executeScript.
 * An authorized call site must still enforce origin, document and provider policy. */
export function captureSectionEvidence(expectedUrl:string,heading:string):SectionEvidence{
 let url:URL;
 try{url=new URL(expectedUrl)}catch{return {status:'unavailable'}}
 if(url.protocol!=='https:'||url.username||url.password||location.href!==expectedUrl||
    typeof heading!=='string'||heading.length>200)return {status:'unavailable'};
 const clean=(value:string)=>value.replace(/\s+/gu,' ').trim();
 const normalized=(value:string)=>clean(value.normalize('NFKC')).toLocaleLowerCase('en').replace(/\s*[:：]\s*$/u,'');
 const terms=(value:string)=>clean(normalized(value).replace(/&/gu,' and ').replace(/[^\p{L}\p{M}\p{N}+#]+/gu,' '));
 const needle=normalized(heading),phrase=terms(needle);
 if(!phrase)return {status:'missing'};
 const headingSelector='h1,h2,h3,h4,h5,h6,[role="heading"][aria-level]';
 const levelFor=(node:HTMLElement)=>{
  if(/^H[1-6]$/u.test(node.tagName))return Number(node.tagName.charAt(1));
  const value=node.getAttribute('aria-level');
  return value&&/^[1-6]$/u.test(value)?Number(value):0;
 };
 const excluded='form,nav,aside,footer,[role="navigation"],[role="complementary"],[role="form"],[role="dialog"],[role="log"],[role="textbox"],[role="button"],[aria-live],[data-message-author-role],[data-private],[data-sensitive],[contenteditable],label,button,input,textarea,select,option,details:not([open]),pre,iframe,[hidden],[inert],[aria-hidden="true"]';
 const rendered=(node:HTMLElement)=>{
  if(node.closest(excluded))return false;
  const style=getComputedStyle(node);
  if(style.visibility!=='visible'||style.display==='none'||style.opacity==='0')return false;
  if(node.checkVisibility&&!node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  const rect=node.getBoundingClientRect();
  return !!(rect.width&&rect.height);
 };
 const mains='main,article,[role="main"]';
 const candidates=document.querySelectorAll<HTMLElement>('main :is('+headingSelector+'),article :is('+headingSelector+'),[role="main"] :is('+headingSelector+')');
 // A truncated index cannot establish uniqueness.
 if(candidates.length>600)return {status:'unavailable'};
 const eligible=Array.from(candidates).filter(h=>levelFor(h)&&rendered(h)&&!h.querySelector(excluded))
  .map(h=>({node:h,label:normalized(h.innerText)}));
 const exact=eligible.filter(h=>h.label===needle);
 // Exact labels outrank descriptive matches. If there is no exact label,
 // permit an ordered complete-word phrase, but never guess among multiple matches.
 const descriptive=exact.length?[]:eligible.map(h=>({...h,phrase:terms(h.label)}));
 const equivalent=descriptive.filter(h=>h.phrase===phrase);
 const matches=exact.length?exact:equivalent.length?equivalent:descriptive.filter(h=>(' '+h.phrase+' ').includes(' '+phrase+' '));
 if(matches.length>1)return {status:'ambiguous'};
 const anchor=matches[0]?.node;
 if(!anchor)return {status:'missing'};
 const root=anchor.closest(mains);
 if(!root)return {status:'unavailable'};
 const level=levelFor(anchor);
 const nodes=root.querySelectorAll<HTMLElement>(headingSelector+',p,blockquote,li,dd');
 if(nodes.length>1200)return {status:'unavailable'};
 let within=false,total=0;
 const excerpts:string[]=[];
 for(const node of nodes){
  if(node===anchor){within=true;continue}
  if(!within||node.closest(mains)!==root||!rendered(node))continue;
  const nextLevel=levelFor(node);
  if(nextLevel){
   if(nextLevel<=level)break;
   continue;
  }
  if(node.querySelector(excluded)||node.querySelector('p,blockquote,li,dd'))continue;
  const text=clean(node.innerText);
  if(!text)continue;
  const excerpt=text.slice(0,Math.min(420,1800-total)).trimEnd();
  if(!excerpt)break;
  excerpts.push(excerpt);total+=excerpt.length;
  if(excerpts.length>=8||total>=1800)break;
 }
 return excerpts.length?{status:'verified',heading:clean(anchor.innerText).slice(0,200),excerpts}:{status:'unavailable'};
}
