export type SectionEvidence=
 | {status:'verified';heading:string;excerpts:string[];headingWitness?:string}
 | {status:'missing'|'ambiguous'|'unavailable'};

/** Isolated-world read-only capture. Keep this function self-contained for executeScript.
 * An authorized call site must still enforce origin, document and provider policy. */
export function captureSectionEvidence(expectedUrl:string,heading:string|number,paragraphsOnly=false,exactHeading=false,exactParagraphLimit=4,witnessHeading=false):SectionEvidence{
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
 if(exactHeading){
  // A definite miss is only about eligible rendered headings in the current
  // primary document. Incomplete or inaccessible page state is not a miss.
  const roots=Array.from(document.querySelectorAll<HTMLElement>(mains));
  if(typeof heading!=='string'||!paragraphsOnly||!Number.isInteger(exactParagraphLimit)||exactParagraphLimit<(witnessHeading?0:1)||exactParagraphLimit>4||document.readyState!=='complete'||document.visibilityState!=='visible'||
     roots.length>80||!roots.some(rendered)||document.querySelector('dialog[open],[aria-modal="true"]')||
     roots.some(root=>rendered(root)&&(root.matches('[aria-busy="true"]')||
      root.querySelector('[aria-busy="true"],[data-loading="true"],[role="progressbar"],iframe'))))return {status:'unavailable'};
 }
 const regions='section:is([aria-label],[aria-labelledby]),article:is([aria-label],[aria-labelledby]),[role="region"]:is([aria-label],[aria-labelledby])';
 const candidates=document.querySelectorAll<HTMLElement>('main :is('+headingSelector+'),article :is('+headingSelector+'),[role="main"] :is('+headingSelector+')');
 // A truncated index cannot establish uniqueness.
 if(candidates.length>600)return {status:'unavailable'};
 const eligible=Array.from(candidates).filter(h=>levelFor(h)&&rendered(h)&&!h.querySelector(excluded))
  .map(h=>({node:h,label:clean(h.innerText),isRegion:false}));
 let selected:(typeof eligible)[number]|undefined;
 if(typeof heading==='number'){
  // A document title is not a section. Require one shared structural root and
  // use its outermost visible section-heading level.
  const sections=eligible.filter(h=>h.label&&levelFor(h.node)>1);
  const roots=new Set(sections.map(h=>h.node.closest(mains)));
  if(roots.size>1)return {status:'ambiguous'};
  const level=Math.min(...sections.map(h=>levelFor(h.node)));
  selected=sections.filter(h=>levelFor(h.node)===level)[heading-1];
 }else if(exactHeading){
  const key=(label:string)=>clean(label.normalize('NFC')).toLocaleLowerCase('en');
  const matches=eligible.filter(candidate=>key(candidate.label)===key(heading));
  if(matches.length>1)return {status:'ambiguous'};
  selected=matches[0];
 }else{
  const needle=normalized(heading),phrase=terms(needle);
  if(!phrase)return {status:'missing'};
  const landmarks=document.querySelectorAll<HTMLElement>(regions);
  if(landmarks.length>300)return {status:'unavailable'};
  for(const node of landmarks){
   if(!rendered(node)||!node.closest(mains))continue;
   const references=node.getAttribute('aria-labelledby');
   let label='';
   if(references!==null){
    const ids=clean(references).split(' ');
    if(!ids[0]||ids.length>4||ids.some(id=>id.length>200))continue;
    const sources=ids.map(id=>document.getElementById(id));
    // Resolve only visible label text from this exact region, never from
    // unrelated headings, hidden accessible names, or private descendants.
    if(sources.some(source=>!source||source===node||!node.contains(source)||
      source.closest(regions)!==node||!rendered(source)||source.querySelector(excluded)))continue;
    label=clean(sources.map(source=>source!.innerText).join(' '));
   }else{
    label=clean(node.getAttribute('aria-label')??'');
   }
   if(label&&label.length<=200)eligible.push({node,label,isRegion:true});
  }
  const queryWords=[...new Set(phrase.split(' ').filter(word=>!['a','the','for','of','with','and','on','in','to'].includes(word)))];
  const ranked=eligible.map(candidate=>{
   const key=normalized(candidate.label),words=terms(key);
   const wordSet=new Set(words.split(' '));
   const rank=key===needle?4:words===phrase?3:(' '+words+' ').includes(' '+phrase+' ')?2:
    queryWords.length>=2&&queryWords.length<=8&&queryWords.every(word=>wordSet.has(word))?1:0;
   return {...candidate,rank,words};
  });
  const best=Math.max(0,...ranked.map(candidate=>candidate.rank));
  const matches=best?ranked.filter(candidate=>candidate.rank===best):[];
  // A landmark and its own identically named heading identify one section.
  // Distinct matching headings/regions still fail closed.
  const distinct=matches.filter(candidate=>!candidate.isRegion||
   !matches.some(other=>!other.isRegion&&other.words===candidate.words&&other.node.closest(regions)===candidate.node));
  if(distinct.length>1)return {status:'ambiguous'};
  selected=distinct[0];
 }
 if(!selected)return {status:'missing'};
 const {node:anchor,isRegion}=selected;
 let headingWitness:string|undefined;
 if(witnessHeading){
  if(!exactHeading||isRegion)return {status:'unavailable'};
  // The extension's isolated world owns this identity; a same-label node
  // inserted later does not inherit the replaced heading's receipt.
  const isolated=globalThis as typeof globalThis & {baHeadingWitness?:WeakMap<HTMLElement,string>};
  const witnesses=isolated.baHeadingWitness??=new WeakMap();
  headingWitness=witnesses.get(anchor)??crypto.randomUUID();
  witnesses.set(anchor,headingWitness);
  if(exactParagraphLimit===0)return {status:'verified',heading:selected.label.slice(0,200),excerpts:[],headingWitness};
 }
 const main=anchor.closest<HTMLElement>(mains);
 if(!main)return {status:'unavailable'};
 const region=anchor.closest<HTMLElement>(regions);
 const root=region??main;
 const level=levelFor(anchor);
 const nodes=root.querySelectorAll<HTMLElement>(headingSelector+',p,blockquote,li,dd');
 if(nodes.length>1200)return {status:'unavailable'};
 let within=isRegion,total=0;
 const excerpts:string[]=[];
 for(const node of nodes){
  if(node===anchor){within=true;continue}
  if(!within||node.closest(mains)!==main||!rendered(node))continue;
  const nodeRegion=node.closest(regions);
  if(nodeRegion!==region){
   // Do not let a seemingly flat section resume after a different labeled region.
   if(!isRegion&&!region&&nodeRegion)break;
   continue;
  }
  const nextLevel=levelFor(node);
  if(nextLevel){
   // A region can have its own heading; subsection headings stop paragraph-only extraction.
   if(isRegion&&(!paragraphsOnly||(!excerpts.length&&terms(node.innerText)===terms(selected.label))))continue;
   if(paragraphsOnly||nextLevel<=level)break;
   continue;
  }
  if(paragraphsOnly&&node.tagName!=='P')continue;
  if(node.querySelector(excluded)||node.querySelector('p,blockquote,li,dd'))continue;
  const text=clean(node.innerText);
  if(!text)continue;
  const limit=Math.min(420,1800-total);
  if(exactHeading&&text.length>limit)return {status:'unavailable'};
  const excerpt=text.slice(0,limit).trimEnd();
  if(!excerpt)break;
  excerpts.push(excerpt);total+=excerpt.length;
  if(excerpts.length>=(exactHeading?exactParagraphLimit:8)||total>=1800)break;
 }
 return excerpts.length||exactHeading?{status:'verified',heading:selected.label.slice(0,200),excerpts,...(headingWitness?{headingWitness}:{})}:{status:'unavailable'};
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
