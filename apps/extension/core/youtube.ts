/** Compare the intended destination, not presentation params or query encoding. */
export function sameYouTubeDestination(actual:string|undefined,expected:string){
 if(!actual)return false;
 try{
  const a=new URL(actual),e=new URL(expected);
  if(a.origin!=='https://www.youtube.com'||a.origin!==e.origin||a.pathname!==e.pathname||
     a.username||a.password||a.hash)return false;
  const key=e.pathname==='/results'?'search_query':e.pathname==='/watch'?'v':null;
  if(!key)return false;
  const values=a.searchParams.getAll(key);
  const value=e.searchParams.get(key);
  return !!value&&values.length===1&&values[0]===value&&
    (key!=='v'||(!a.searchParams.has('list')&&!a.searchParams.has('t')));
 }catch{return false}
}

/** Runs in the verified search document. No model, clicks, or page-provided code. */
export function readYouTubeChoices(expectedQuery:string,visibleOnly=false,maxChoices=visibleOnly?12:4,preserveRank=false){
 const cap=Math.max(1,Math.min(24,Math.trunc(maxChoices)||4));
 if(location.origin!=='https://www.youtube.com'||location.pathname!=='/results')return [];
 const requested=new URL(location.href).searchParams.getAll('search_query');
 if(requested.length!==1||requested[0]!==expectedQuery)return [];
 const choices:{id:string;title:string;position?:number;channelName?:string;channelUrl?:string}[]=[];
 const results='ytd-video-renderer,yt-lockup-view-model,ytd-rich-item-renderer';
 const excluded='[hidden],[inert],[aria-hidden="true"],ytd-promoted-sparkles-web-renderer,ytd-ad-slot-renderer,ytd-display-ad-renderer,[data-ad]';
 const visible=(el:HTMLElement)=>{
  const box=el.getBoundingClientRect();
  return (!visibleOnly||box.bottom>0&&box.top<innerHeight&&box.right>0&&box.left<innerWidth)&&
   !!el.getClientRects().length&&getComputedStyle(el).visibility==='visible'&&!el.closest(excluded);
 };
 const candidate=(a:HTMLAnchorElement)=>{
  try{
   const u=new URL(a.href,location.href),ids=u.searchParams.getAll('v');
   if(u.origin!=='https://www.youtube.com'||u.pathname!=='/watch'||u.username||u.password||u.hash||
    ids.length!==1||!/^[\w-]{11}$/.test(ids[0])||u.searchParams.has('list')||u.searchParams.has('t'))return;
   const title=(a.textContent?.trim()||a.title||(a.closest(results)&&a.id==='video-title'?a.getAttribute('aria-label'):'')||'')
    .replace(/\s+/g,' ').trim().slice(0,160);
   if(title)return {id:ids[0],title};
  }catch{/* An invalid link cannot supply a ranked video. */}
 };
 if(preserveRank){
  // A visible result card is a slot even when its link is unsafe, duplicated
  // or ambiguous. Only eligible cards produce records; later ranks do not move.
  let position=0;
  for(const row of Array.from(document.querySelectorAll<HTMLElement>(results)).slice(0,300)){
   if(row.parentElement?.closest(results)||!visible(row))continue;
   if(++position>cap)break;
   const titles=Array.from(row.querySelectorAll<HTMLAnchorElement>('a#video-title,a[href]')).filter(visible);
   const preferred=titles.filter(a=>a.id==='video-title');
   const links=(preferred.length?preferred:titles).map(candidate).filter(Boolean) as {id:string;title:string}[];
   const first=links[0];
   if(!first||links.some(link=>link.id!==first.id)||choices.some(choice=>choice.id===first.id))continue;
   const channel=row.querySelector?.<HTMLAnchorElement>('ytd-channel-name a[href],#channel-name a[href],a[href^="/@"],a[href^="/channel/"]');
   let channelData:{channelName?:string;channelUrl?:string}={};
   if(channel){
    try{const u=new URL(channel.href,location.href),name=channel.textContent?.trim();if(u.origin===location.origin&&/^\/(?:@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/?$/.test(u.pathname)&&name)channelData={channelName:name.slice(0,120),channelUrl:u.origin+u.pathname.replace(/\/$/,'')}}catch{}
   }
   choices.push({...first,position,...channelData});
  }
  return choices;
 }
 const candidates=Array.from(document.querySelectorAll<HTMLAnchorElement>(
  'ytd-video-renderer a#video-title[href],yt-lockup-view-model a[href],ytd-rich-item-renderer a[href],main a[href],#contents a[href]'
 )).slice(0,300);
 for(const a of candidates){
  const box=a.getBoundingClientRect();
  if((visibleOnly&&(box.bottom<=0||box.top>=innerHeight||box.right<=0||box.left>=innerWidth))||!a.getClientRects().length||getComputedStyle(a).visibility!=='visible'||
     a.closest('[hidden],[inert],[aria-hidden="true"],ytd-promoted-sparkles-web-renderer,ytd-ad-slot-renderer,ytd-display-ad-renderer,[data-ad]'))continue;
  const u=new URL(a.href),ids=u.searchParams.getAll('v');
  if(u.origin!=='https://www.youtube.com'||u.pathname!=='/watch'||u.username||u.password||ids.length!==1||
     !/^[\w-]{11}$/.test(ids[0])||choices.some(x=>x.id===ids[0]))continue;
  const inResult=a.closest(results);
  // Avoid thumbnail-only labels, generic navigation, and hidden results.
  const title=(a.textContent?.trim()||a.title||(inResult&&a.id==='video-title'?a.getAttribute('aria-label'):'')||'')
    .replace(/\s+/g,' ').trim().slice(0,160);
  if(!title)continue;
  choices.push({id:ids[0],title});
  if(choices.length===cap)break;
 }
 return choices;
}

/** Probe or make a single ordinary media play request using Chrome's policy. */
export async function inspectYouTubePlayer(expectedVideo:string,attempt:boolean,expectedChannel?:{name?:string;url?:string}){
 const ids=new URL(location.href).searchParams.getAll('v');
 if(location.origin!=='https://www.youtube.com'||location.pathname!=='/watch'||ids.length!==1||ids[0]!==expectedVideo)
  return {state:'changed'} as const;
 if(expectedChannel?.name||expectedChannel?.url){
  const owner=document.querySelector<HTMLAnchorElement>('ytd-video-owner-renderer #channel-name a[href],#owner #channel-name a[href],#owner a[href^="/@"]');
  if(!owner)return {state:'waiting'} as const;
  const actual=new URL(owner.href,location.href);
  const canonical=(u:URL)=>u.origin+u.pathname.replace(/\/$/,'');
  const normalize=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const nameMatches=!!expectedChannel.name&&normalize(owner.textContent??'')===normalize(expectedChannel.name);
  const urlMatches=!!expectedChannel.url&&canonical(actual)===canonical(new URL(expectedChannel.url));
  if(expectedChannel.url?!urlMatches:!nameMatches)return {state:'wrong-channel'} as const;
 }
 const player=document.querySelector('#movie_player');
 if(!player||player.matches('.ad-showing,.ad-interrupting'))return {state:'waiting'} as const;
 const video=player.querySelector<HTMLVideoElement>('video.html5-main-video,video');
 if(!video||video.readyState<2||video.ended)return {state:'waiting'} as const;
 if(!video.paused)return {state:'running',time:video.currentTime,muted:video.muted||video.volume===0} as const;
 if(!attempt)return {state:'paused'} as const;
 try{
  await Promise.race([video.play(),new Promise<void>(resolve=>setTimeout(resolve,600))]);
  return {state:'attempted'} as const;
 }catch(e){
  return {state:e instanceof DOMException&&e.name==='NotAllowedError'?'blocked':'attempted'} as const;
 }
}

/** Read only the newest explicitly sorted upload from the requested channel.
 * The title/handle must match and the Latest chip must be selected. */
export function readYouTubeChannelLatest(channel:string){
 const normalize=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 const actual=new URL(location.href);
 const path=actual.pathname.match(/^(\/(?:@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+))\/videos\/?$/);
 if(actual.origin!=='https://www.youtube.com'||!path)return null;
 const header=document.querySelector<HTMLElement>('yt-page-header-view-model h1, ytd-channel-name #text, #channel-header h1, ytd-c4-tabbed-header-renderer #channel-title, h1');
 const channelName=header?.textContent?.trim();
 if(!channelName)return null;
 if(normalize(channelName)!==normalize(channel)&&normalize(path[1].split('/').pop()??'')!==normalize(channel))return null;
 const chips=Array.from(document.querySelectorAll<HTMLElement>('yt-chip-cloud-chip-renderer, ytd-feed-filter-chip-bar-renderer [role="tab"], [role="tab"], [role="button"][aria-pressed], button[aria-pressed], [aria-selected], [aria-current]'));
 const latest=chips.find(el=>/^latest$/i.test((el.getAttribute('aria-label')||el.textContent||'').trim())&&(el.hasAttribute('selected')||el.getAttribute('aria-selected')==='true'||el.getAttribute('aria-pressed')==='true'||el.getAttribute('aria-current')==='true'||el.querySelector('[aria-selected="true"],[aria-pressed="true"]')));
 if(!latest)return null;
 const rows=Array.from(document.querySelectorAll<HTMLElement>('ytd-rich-grid-renderer ytd-rich-item-renderer,ytd-grid-renderer ytd-grid-video-renderer'));
 for(const row of rows.slice(0,20)){
  if(row.closest('[hidden],[inert],[aria-hidden="true"],[data-ad],ytd-ad-slot-renderer'))continue;
  const title=row.querySelector?.<HTMLAnchorElement>('a#video-title-link[href],a#video-title[href],a[href*="/watch?v="][title]');
  // A missing first card is not evidence that a later card is the latest.
  if(!title)return null;
  const u=new URL(title.href,location.href),ids=u.searchParams.getAll('v');
  const name=(title.textContent?.trim()||title.title||'').slice(0,160);
  if(u.origin!==actual.origin||u.pathname!=='/watch'||ids.length!==1||!/^[-\w]{11}$/.test(ids[0])||!name)return null;
  return {id:ids[0],title:name,channelName:channelName.slice(0,120),channelUrl:actual.origin+path[1]};
 }
 return null;
}
