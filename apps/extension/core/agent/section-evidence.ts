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
 const normalized=(value:string)=>clean(value.normalize('NFKC')).toLocaleLowerCase('en').replace(/\s*:\s*$/u,'');
 const needle=normalized(heading);
 if(!needle)return {status:'missing'};
 const headingSelector='h1,h2,h3,h4,h5,h6';
 const excluded='form,nav,aside,footer,[role="navigation"],[role="complementary"],[role="form"],[role="dialog"],[role="log"],[role="textbox"],[role="button"],[aria-live],[data-message-author-role],[data-private],[data-sensitive],[contenteditable],label,button,input,textarea,select,option,details:not([open]),pre,iframe,[hidden],[inert],[aria-hidden="true"]';
 const rendered=(node:HTMLElement,viewport=false)=>{
  if(node.closest(excluded))return false;
  const style=getComputedStyle(node);
  if(style.visibility!=='visible'||style.display==='none'||style.opacity==='0')return false;
  if(node.checkVisibility&&!node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  const rect=node.getBoundingClientRect();
  return !!(rect.width&&rect.height)&&(!viewport||rect.bottom>0&&rect.right>0&&rect.top<innerHeight&&rect.left<innerWidth);
 };
 const mains='main,article,[role="main"]';
 const candidates=document.querySelectorAll<HTMLElement>('main :is('+headingSelector+'),article :is('+headingSelector+'),[role="main"] :is('+headingSelector+')');
 // A truncated index cannot establish uniqueness.
 if(candidates.length>600)return {status:'unavailable'};
 const matches=Array.from(candidates).filter(h=>rendered(h)&&!h.querySelector(excluded)&&normalized(h.innerText)===needle);
 if(matches.length>1)return {status:'ambiguous'};
 const anchor=matches[0];
 if(!anchor)return {status:'missing'};
 if(!rendered(anchor,true))return {status:'unavailable'};
 const root=anchor.closest(mains);
 if(!root)return {status:'unavailable'};
 const level=Number(anchor.tagName.charAt(1));
 const nodes=root.querySelectorAll<HTMLElement>(headingSelector+',p,blockquote,li,dd');
 if(nodes.length>1200)return {status:'unavailable'};
 let within=false,total=0;
 const excerpts:string[]=[];
 for(const node of nodes){
  if(node===anchor){within=true;continue}
  if(!within||node.closest(mains)!==root||!rendered(node))continue;
  if(/^H[1-6]$/u.test(node.tagName)){
   if(Number(node.tagName.charAt(1))<=level)break;
   continue;
  }
  if(!rendered(node,true)||node.querySelector(excluded)||node.querySelector('p,blockquote,li,dd'))continue;
  const text=clean(node.innerText);
  if(!text)continue;
  const excerpt=text.slice(0,Math.min(420,1800-total)).trimEnd();
  if(!excerpt)break;
  excerpts.push(excerpt);total+=excerpt.length;
  if(excerpts.length>=8||total>=1800)break;
 }
 return excerpts.length?{status:'verified',heading:clean(anchor.innerText).slice(0,200),excerpts}:{status:'unavailable'};
}
