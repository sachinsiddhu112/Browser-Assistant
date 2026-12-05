/** Read-only census and one separately journaled reveal of an exact, rendered
 * link. This never clicks, fetches or grants permission to open the link. */
type ApprovedDiscovery={url:string;direction:'up'|'down';viewportKey:string;targetKey:string}|{viewportKey:string;prefix:readonly string[];completePrefix?:true};
export async function discoverRenderedExactLink(expectedUrl:string,title:string,approved?:ApprovedDiscovery|null,mode:'title'|'description'='title',inventory=false){
 if(location.href!==expectedUrl||location.protocol!=='https:'||document.visibilityState!=='visible'||
    document.querySelector('dialog[open],[aria-modal="true"]'))return {kind:'not_dispatched'} as const;
 const norm=(x:string)=>x.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const needle=norm(title);
 if(!needle)return {kind:'not_dispatched'} as const;
 const excluded='form,nav,header,footer,[role="navigation"],[contenteditable],[role="dialog"],[role="log"],[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive],[data-ad],[data-ad-slot],details:not([open])';
 const cardSelector='article,li,[role="article"],[role="listitem"]';
 const description=(link:HTMLAnchorElement)=>{
  // Only an author-linked, same-card rendered description is evidence for the
  // link. Never search neighboring cards or use hidden ARIA content in the
  // assistant's local item criterion.
  const id=link.getAttribute('aria-describedby')?.trim()??'';
  const card=link.closest(cardSelector);
  if(!card||!/^[A-Za-z][\w-]{0,63}$/.test(id))return;
  const nodes=document.querySelectorAll<HTMLElement>('#'+id);
  const node=nodes[0];
  if(nodes.length!==1||node===link||node.contains(link)||link.contains(node)||node.closest(cardSelector)!==card||
     node.closest(excluded)||node.matches('a,input,textarea,button')||
     node.querySelector('a,input,textarea,button,'+excluded)||
     !node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})||
     node.getBoundingClientRect().width<=0||node.getBoundingClientRect().height<=0)return;
  const text=node.innerText.trim();
  if(!text||text.length>300)return;
  return {node,text:norm(text)};
 };
 const collect=()=>{
  const links=document.querySelectorAll<HTMLAnchorElement>('main a[href],article a[href],[role="main"] a[href]');
  if(links.length>1400)return;
  return Array.from(links).flatMap(link=>{
   if(link.closest(excluded)||link.hasAttribute('download')||link.relList.contains('sponsored'))return [];
   const box=link.getBoundingClientRect(),style=getComputedStyle(link);
   if(!box.width||!box.height||style.visibility!=='visible'||style.opacity==='0')return [];
   const labelled=(link.getAttribute('aria-labelledby')??'').split(/\s+/).map(id=>document.getElementById(id)?.textContent??'').join(' ').trim();
   const label=norm((link.getAttribute('aria-label')||labelled||link.innerText||link.title).trim());
   return label?[{link,label,href:link.href,description:mode==='description'?description(link):undefined}]:[];
  });
 };
 const rows=collect();
 if(!rows)return {kind:approved?'not_dispatched':'unavailable'} as const;
 const completePrefix=rows.length<=16;
 const identities=globalThis as typeof globalThis&{__browserAssistantNamedLinkIdentity?:WeakMap<Element,string>};
 const identity=identities.__browserAssistantNamedLinkIdentity??=new WeakMap<Element,string>();
 const key=(node:Element)=>{
  let id=identity.get(node);
  if(!id){id=crypto.randomUUID();identity.set(node,id)}
  return id;
 };
 // A lazy expansion must preserve an ordered prefix of already rendered
 // public link identities. A recycler that replaces its anchors fails closed.
 const prefix=inventory?await Promise.all(rows.slice(0,16).map(async row=>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([key(row.link),row.href,row.label,row.description?.node?key(row.description.node):null,row.description?.text])));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
 })):undefined;
 if(location.href!==expectedUrl||document.visibilityState!=='visible'||document.querySelector('dialog[open],[aria-modal="true"]'))
  return {kind:'not_dispatched'} as const;
 // Hashing yields to the page. Do not approve movement or selection using
 // a prefix minted from a different census than the one now on the page.
 if(inventory){
  const after=collect();
  if(!after||after.length!==rows.length||after.some((row,i)=>row.link!==rows[i].link||row.href!==rows[i].href||row.label!==rows[i].label||
   row.description?.node!==rows[i].description?.node||row.description?.text!==rows[i].description?.text))
   return {kind:approved?'not_dispatched':'unavailable'} as const;
 }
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
 const viewportIdentity=(element:Element)=>{
  if(element===root)return 'document';
  let identity=keys.get(element);
  if(!identity){identity='container:'+crypto.randomUUID();keys.set(element,identity)}
  return identity;
 };
 const expansionViewport=scroller?viewportIdentity(scroller):undefined;
 const room=scroller?scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight:0;
 const rect=nested?.getBoundingClientRect();
 const canExpand=!!prefix?.length&&!!scroller&&!!expansionViewport&&room>8&&
  (!inOneContainer||!!rect&&(rect.top>=0&&rect.bottom<=innerHeight&&rect.left>=0&&rect.right<=innerWidth));
 const exact=rows.filter(row=>row.label===needle);
 const terms=[...new Set(needle.split(' ').filter(word=>word.length>=3&&
  !['the','with','about','that','for','and','has'].includes(word)))];
 const described=(field:string)=>(' '+field+' ').includes(' '+needle+' ')||
  terms.length>=2&&terms.length<=8&&terms.every(word=>(' '+field+' ').includes(' '+word+' '));
 const matches=exact.length||mode==='title'?exact:
  rows.filter(row=>described(row.label)||row.description&&described(row.description.text));
 if(approved&&!('url' in approved)){
  if(matches.length||!canExpand||!scroller||expansionViewport!==approved.viewportKey||approved.completePrefix&&(!completePrefix||rows.length!==approved.prefix.length)||
     !prefix||!approved.prefix.length||!approved.prefix.every((key,i)=>prefix[i]===key))return {kind:'not_dispatched'} as const;
  const before=scroller.scrollTop;
  if(scroller===root){
   scrollBy({top:Math.round(innerHeight*.78),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }else scroller.scrollBy({top:Math.round(scroller.clientHeight*.78),behavior:'instant'});
  await new Promise<void>(resolve=>setTimeout(resolve,490));
  return {kind:location.href===expectedUrl&&document.visibilityState==='visible'&&scroller.isConnected&&
   scroller.scrollTop>before+1?'verified':'uncertain'} as const;
 }
 if(matches.length!==1)return {kind:approved?'not_dispatched':matches.length?'ambiguous':'missing',prefix,canExpand,expansionViewport,completePrefix} as const;
 const {link,label,description:matchedDescription}=matches[0];
 // A replacement anchor with the same URL and title is not the previously
 // observed target. This proof remains local to the active task/document.
 const targetKey=JSON.stringify([key(link),label,matchedDescription?key(matchedDescription.node):null,matchedDescription?.text??null]);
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
     clipped={top:y,bottom:y+parent.clientHeight,scroller:parent,viewportKey:viewportIdentity(parent)};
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
 if(!approved)return viewport.visible?{kind:'rendered',url:url.href,targetKey,prefix,canExpand,expansionViewport} as const:
  {kind:'offscreen',url:url.href,targetKey,direction:viewport.direction,viewportKey:viewport.viewportKey,prefix,canExpand,expansionViewport} as const;
 if(viewport.visible||targetKey!==approved.targetKey||url.href!==approved.url||viewport.direction!==approved.direction||viewport.viewportKey!==approved.viewportKey||
    !viewport.scroller||!Number.isFinite(viewport.delta)||Math.abs(viewport.delta)<1)return {kind:'not_dispatched'} as const;
 const before=viewport.scroller.scrollTop;
 viewport.scroller.scrollBy({top:viewport.delta,behavior:'instant'});
 await new Promise<void>(resolve=>setTimeout(resolve,120));
 return {kind:location.href===expectedUrl&&document.visibilityState==='visible'&&link.isConnected&&
  link.href===approved.url&&viewport.scroller.scrollTop!==before&&view(link)?.visible?'verified':'uncertain'} as const;
}
