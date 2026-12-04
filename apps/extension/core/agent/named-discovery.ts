/** Read-only census and one separately journaled reveal of an exact, rendered
 * link. This never clicks, fetches or grants permission to open the link. */
export async function discoverRenderedExactLink(expectedUrl:string,title:string,approved?:{url:string;direction:'up'|'down'}|null,mode:'title'|'description'='title',inventory=false){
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
 const prefix=inventory?await Promise.all(rows.slice(0,6).map(async row=>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(row.link.href+'\n'+row.label));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
 })):undefined;
 const canExpand=!!prefix?.length&&!!document.scrollingElement&&
  document.scrollingElement.scrollHeight-scrollY-innerHeight>8;
 const exact=rows.filter(row=>row.label===needle);
 const matches=exact.length||mode==='title'?exact:rows.filter(row=>(' '+row.label+' ').includes(' '+needle+' '));
 if(matches.length!==1)return {kind:approved?'not_dispatched':matches.length?'ambiguous':'missing',prefix,canExpand} as const;
 const {link}=matches[0];
 let url:URL;
 try{url=new URL(link.href)}catch{return {kind:approved?'not_dispatched':'unavailable'} as const}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port)return {kind:approved?'not_dispatched':'unavailable'} as const;
 const box=link.getBoundingClientRect();
 const direction=box.bottom<=0?'up':box.top>=innerHeight?'down':undefined;
 if(!approved)return direction?{kind:'offscreen',url:url.href,direction,prefix,canExpand} as const:{kind:'rendered',url:url.href,prefix,canExpand} as const;
 if(url.href!==approved.url||direction!==approved.direction)return {kind:'not_dispatched'} as const;
 link.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
 await new Promise<void>(resolve=>setTimeout(resolve,120));
 const revealed=link.getBoundingClientRect();
 return {kind:location.href===expectedUrl&&document.visibilityState==='visible'&&link.isConnected&&
  link.href===approved.url&&revealed.height>0&&revealed.top<innerHeight&&revealed.bottom>0?'verified':'uncertain'} as const;
}
