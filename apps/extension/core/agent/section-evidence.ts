export type SectionEvidence=
 | {status:'verified';heading:string;excerpts:string[]}
 | {status:'missing'|'ambiguous'|'unavailable'};

/** Isolated-world read-only capture. Keep this function self-contained for executeScript.
 * An authorized call site must still enforce origin, document and provider policy. */
export function captureSectionEvidence(expectedUrl:string,heading:string|number,paragraphsOnly=false):SectionEvidence{
 let url:URL;
 try{url=new URL(expectedUrl)}catch{return {status:'unavailable'}}
 if(url.protocol!=='https:'||url.username||url.password||location.href!==expectedUrl||
    (typeof heading==='string'?heading.length>200:!Number.isInteger(heading)||heading<1||heading>8))return {status:'unavailable'};
 const clean=(value:string)=>value.replace(/\s+/gu,' ').trim();
 const normalized=(value:string)=>clean(value.normalize('NFKC')).toLocaleLowerCase('en').replace(/\s*[:：]\s*$/u,'');
 const terms=(value:string)=>clean(normalized(value).replace(/&/gu,' and ').replace(/[^\p{L}\p{M}\p{N}+#]+/gu,' '));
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
 let anchor:HTMLElement|undefined;
 if(typeof heading==='number'){
  // A document title is not a section. Require one shared structural root and
  // use its outermost visible section-heading level.
  const sections=eligible.filter(h=>h.label&&levelFor(h.node)>1);
  const roots=new Set(sections.map(h=>h.node.closest(mains)));
  if(roots.size>1)return {status:'ambiguous'};
  const level=Math.min(...sections.map(h=>levelFor(h.node)));
  anchor=sections.filter(h=>levelFor(h.node)===level)[heading-1]?.node;
 }else{
  const needle=normalized(heading),phrase=terms(needle);
  if(!phrase)return {status:'missing'};
  const exact=eligible.filter(h=>h.label===needle);
  // Exact labels outrank descriptive matches, but never guess among matches.
  const descriptive=exact.length?[]:eligible.map(h=>({...h,phrase:terms(h.label)}));
  const equivalent=descriptive.filter(h=>h.phrase===phrase);
  const matches=exact.length?exact:equivalent.length?equivalent:descriptive.filter(h=>(' '+h.phrase+' ').includes(' '+phrase+' '));
  if(matches.length>1)return {status:'ambiguous'};
  anchor=matches[0]?.node;
 }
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
   if(paragraphsOnly||nextLevel<=level)break;
   continue;
  }
  if(paragraphsOnly&&node.tagName!=='P')continue;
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

/** Read only: an exact, uniquely identified same-origin documentation link.
 * Exact labels outrank a unique descriptive phrase match. Links from sensitive controls, fragments and ambiguous destinations are
 * intentionally excluded. The caller independently validates URL policy. */
export function captureSectionLink(expectedUrl:string,heading:string){
 if(location.href!==expectedUrl||location.protocol!=='https:'||!heading.trim()||heading.length>88)return null;
 const norm=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu,' ').trim();
 const needle=norm(heading);
 if(!needle)return null;
 const excluded='form,[contenteditable],[role="dialog"],[role="log"],[data-private],[data-sensitive],[hidden],[inert],[aria-hidden="true"]';
 const anchors=document.querySelectorAll<HTMLAnchorElement>('main a[href],article a[href],nav a[href],aside a[href],[role="main"] a[href],[role="navigation"] a[href]');
 if(anchors.length>1600)return null;
 const exact=new Set<string>(),descriptive=new Set<string>();
 for(const a of anchors){
  if(a.closest(excluded)||a.querySelector(excluded)||a.hasAttribute('download'))continue;
  const box=a.getBoundingClientRect(),style=getComputedStyle(a);
  if(!box.width||!box.height||style.visibility!=='visible'||style.display==='none'||style.opacity==='0')continue;
  const label=norm(a.innerText);
  if(label!==needle&&!(' '+label+' ').includes(' '+needle+' '))continue;
  try{
   const u=new URL(a.href,expectedUrl);
   if(u.origin!==location.origin||u.username||u.password||u.search||u.hash||u.href===expectedUrl)continue;
   (label===needle?exact:descriptive).add(u.href);
  }catch{}
 }
 const urls=exact.size?exact:descriptive;
 return urls.size===1?[...urls][0]:null;
}
