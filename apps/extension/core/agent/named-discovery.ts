/** Read-only census and one separately journaled reveal of an exact, rendered
 * link. This never clicks, fetches or grants permission to open the link. */
type ApprovedDiscovery={url:string;direction:'up'|'down';viewportKey:string}|{viewportKey:string;prefix:readonly string[]};
export async function discoverRenderedExactLink(expectedUrl:string,title:string,approved?:ApprovedDiscovery|null,mode:'title'|'description'='title',inventory=false){
 if(location.href!==expectedUrl||location.protocol!=='https:'||document.visibilityState!=='visible'||
    document.querySelector('dialog[open],[aria-modal="true"]'))return {kind:'not_dispatched'} as const;
 const norm=(x:string)=>x.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const needle=norm(title);
 if(!needle)return {kind:'not_dispatched'} as const;
 const excluded='form,nav,header,footer,[role="navigation"],[contenteditable],[role="dialog"],[role="log"],[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive],[data-ad],[data-ad-slot],details:not([open])';
 const links=document.querySelectorAll<HTMLAnchorElement>('main a[href],article a[href],[role="main"] a[href]');
 if(links.length>1400)return {kind:approved?'not_dispatched':'unavailable'} as const;
 const rows=Array.from(links).flatMap(link=>{
  if(link.closest(excluded)||link.hasAttribute('download')||link.relList.contains('sponsored'))return [];
  const box=link.getBoundingClientRect(),style=getComputedStyle(link);
  if(!box.width||!box.height||style.visibility!=='visible'||style.opacity==='0')return [];
  const labelled=(link.getAttribute('aria-labelledby')??'').split(/\s+/).map(id=>document.getElementById(id)?.textContent??'').join(' ').trim();
  const label=norm((link.getAttribute('aria-label')||labelled||link.innerText||link.title).trim());
  return label?[{link,label}]:[];
 });
 // A lazy expansion must preserve an ordered prefix of already rendered
 // public link identities. A recycler that replaces its anchors fails closed.
 const prefix=inventory?await Promise.all(rows.slice(0,16).map(async row=>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(row.link.href+'\n'+row.label));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
 })):undefined;
 if(location.href!==expectedUrl||document.visibilityState!=='visible'||document.querySelector('dialog[open],[aria-modal="true"]'))
  return {kind:'not_dispatched'} as const;
 // Expand a nested list only if every eligible link points to the same
 // ordinary scroll container. Never select among competing content lists.
 const autoContainer=(link:HTMLAnchorElement)=>{
  for(let parent=link.parentElement;parent&&parent!==document.scrollingElement;parent=parent.parentElement){
   if(['auto','scroll'].includes(getComputedStyle(parent).overflowY)&&parent.clientHeight>0&&parent.scrollHeight>parent.clientHeight+8)
    return parent;
  }
 };
 const nests=new Set(rows.map(row=>autoContainer(row.link)));
 const nested=nests.size===1?[...nests][0]:undefined;
 const inOneContainer=!!nested;
 const root=document.scrollingElement;
 const scroller=nests.size!==1?undefined:nested??root;
 // A DOM position alone would let a replaced element inherit authorization.
 const isolation=globalThis as typeof globalThis&{__browserAssistantDiscoveryViewports?:WeakMap<Element,string>};
 const keys=isolation.__browserAssistantDiscoveryViewports??=new WeakMap<Element,string>();
 let expansionViewport:string|undefined;
 if(scroller){
  if(scroller===root)expansionViewport='document';
  else{
   expansionViewport=keys.get(scroller);
   if(!expansionViewport){expansionViewport='container:'+crypto.randomUUID();keys.set(scroller,expansionViewport)}
  }
 }
 const room=scroller?scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight:0;
 const rect=nested?.getBoundingClientRect();
 const canExpand=!!prefix?.length&&!!scroller&&!!expansionViewport&&room>8&&
  (!inOneContainer||!!rect&&(rect.top>=0&&rect.bottom<=innerHeight&&rect.left>=0&&rect.right<=innerWidth));
 const exact=rows.filter(row=>row.label===needle);
 const matches=exact.length||mode==='title'?exact:rows.filter(row=>(' '+row.label+' ').includes(' '+needle+' '));
 if(approved&&!('url' in approved)){
  if(matches.length||!canExpand||!scroller||expansionViewport!==approved.viewportKey||
     !prefix||!approved.prefix.length||!approved.prefix.every((key,i)=>prefix[i]===key))return {kind:'not_dispatched'} as const;
  const before=scroller.scrollTop;
  if(scroller===root){
   scrollBy({top:Math.round(innerHeight*.78),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }else scroller.scrollBy({top:Math.round(scroller.clientHeight*.78),behavior:'instant'});
  await new Promise<void>(resolve=>setTimeout(resolve,490));
  return {kind:location.href===expectedUrl&&document.visibilityState==='visible'&&scroller.isConnected&&
   scroller.scrollTop>before+1?'verified':'uncertain'} as const;
 }
 if(matches.length!==1)return {kind:approved?'not_dispatched':matches.length?'ambiguous':'missing',prefix,canExpand,expansionViewport} as const;
 const {link}=matches[0];
 let url:URL;
 try{url=new URL(link.href)}catch{return {kind:approved?'not_dispatched':'unavailable'} as const}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port)return {kind:approved?'not_dispatched':'unavailable'} as const;
 const view=(anchor:HTMLAnchorElement)=>{
  const box=anchor.getBoundingClientRect();
  let top=0,bottom=innerHeight,left=0,right=innerWidth;
  let clipped:{top:number;bottom:number;scroller:HTMLElement;viewportKey:string}|undefined;
  let limit=0;
  for(let parent=anchor.parentElement;parent&&parent!==document.documentElement;parent=parent.parentElement){
   if(++limit>32)return;
   if(parent===document.scrollingElement)continue;
   const style=getComputedStyle(parent);
   const clipX=style.overflowX!=='visible',clipY=style.overflowY!=='visible';
   if(!clipX&&!clipY)continue;
   const rect=parent.getBoundingClientRect(),y=rect.top+parent.clientTop,x=rect.left+parent.clientLeft;
   if(clipX){left=Math.max(left,x);right=Math.min(right,x+parent.clientWidth)}
   if(clipY){
    if(box.bottom<=y||box.top>=y+parent.clientHeight){
     if(clipped||!['auto','scroll'].includes(style.overflowY)||parent.scrollHeight<=parent.clientHeight)return;
     const path:number[]=[];
     for(let node:Element|null=parent;node?.parentElement;node=node.parentElement){
      if(path.length>=32||node.parentElement.children.length>2000)return;
      path.push(Array.prototype.indexOf.call(node.parentElement.children,node));
     }
     clipped={top:y,bottom:y+parent.clientHeight,scroller:parent,viewportKey:'container:'+path.join('.')};
    }
    top=Math.max(top,y);bottom=Math.min(bottom,y+parent.clientHeight);
   }
  }
  if(top>=bottom||left>=right||box.right<=left||box.left>=right)return;
  if(!clipped&&box.bottom>top&&box.top<bottom)return {visible:true as const};
  const direction: 'up'|'down'=box.bottom<=(clipped?.top??top)?'up':'down';
  if(clipped){
   const {scroller,viewportKey}=clipped;
   const delta=box.top-(clipped.top+clipped.bottom-box.height)/2;
   if(direction==='up'&&scroller.scrollTop<1||direction==='down'&&scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop<1)return;
   return {visible:false as const,direction,scroller,viewportKey,delta};
  }
  return {visible:false as const,direction,scroller:document.scrollingElement,viewportKey:'document',
   delta:box.top-(innerHeight-box.height)/2};
 };
 const viewport=view(link);
 if(!viewport)return {kind:approved?'not_dispatched':'unavailable'} as const;
 if(!approved)return viewport.visible?{kind:'rendered',url:url.href,prefix,canExpand,expansionViewport} as const:
  {kind:'offscreen',url:url.href,direction:viewport.direction,viewportKey:viewport.viewportKey,prefix,canExpand,expansionViewport} as const;
 if(viewport.visible||url.href!==approved.url||viewport.direction!==approved.direction||viewport.viewportKey!==approved.viewportKey||
    !viewport.scroller||!Number.isFinite(viewport.delta)||Math.abs(viewport.delta)<1)return {kind:'not_dispatched'} as const;
 const before=viewport.scroller.scrollTop;
 viewport.scroller.scrollBy({top:viewport.delta,behavior:'instant'});
 await new Promise<void>(resolve=>setTimeout(resolve,120));
 return {kind:location.href===expectedUrl&&document.visibilityState==='visible'&&link.isConnected&&
  link.href===approved.url&&viewport.scroller.scrollTop!==before&&view(link)?.visible?'verified':'uncertain'} as const;
}
