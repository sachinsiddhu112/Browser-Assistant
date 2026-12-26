/** Read an exact heading and its section in the bound document. No page instructions are executed. */
export function readConversationSection(expectedUrl:string,heading:string,offset:number){
 if(location.href!==expectedUrl)return null;
 const clean=(s:string)=>s.replace(/\s+/g,' ').trim();
 const heads=Array.from(document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6,[role=heading]'));
 const matches=heads.filter(h=>clean(h.innerText)===clean(heading)&&h.getClientRects().length&&!h.closest('[hidden],[aria-hidden=true],[data-private],[data-sensitive],form,[contenteditable]'));
 if(matches.length!==1)return null;
 const start=matches[0],level=(h:HTMLElement)=>Number(h.getAttribute('aria-level')??h.tagName.slice(1))||2;
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_ELEMENT);
 walker.currentNode=start;
 let value='',n:Node|null;
 while((n=walker.nextNode())&&value.length<110000){
  const el=n as HTMLElement;
  if(el.matches('h1,h2,h3,h4,h5,h6,[role=heading]')&&level(el)<=level(start))break;
  if(el.closest('[hidden],[inert],[aria-hidden=true],[data-private],[data-sensitive],form,[contenteditable],script,style,nav,footer')||!el.getClientRects().length)continue;
  if(el.matches('p,li,pre,blockquote,h1,h2,h3,h4,h5,h6,td,dd')&&!el.parentElement?.closest('p,li,pre,blockquote,td,dd'))value+=clean(el.innerText)+'\n';
 }
 return {heading:clean(start.innerText),text:value.slice(offset,offset+10000),nextOffset:value.length>offset+10000?offset+10000:null};
}
/** Same verified YouTube player only. Pausing is local; no autoplay bypass. */
export function pauseConversationVideo(expectedVideo:string){
 const ids=new URL(location.href).searchParams.getAll('v');
 if(location.origin!=='https://www.youtube.com'||location.pathname!=='/watch'||ids.length!==1||ids[0]!==expectedVideo)return false;
 const player=document.querySelector('#movie_player');
 if(!player||player.matches('.ad-showing,.ad-interrupting'))return false;
 const video=player.querySelector<HTMLVideoElement>('video.html5-main-video,video');
 if(!video)return false;video.pause();return video.paused;
}

/** Page-native media operation for a unique visible HTML player, no site assumptions. */
export async function inspectVisibleMedia(operation:'inspect'|'play'|'pause'){
 const media=[...document.querySelectorAll('video,audio')].filter(el=>{
  const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&getComputedStyle(el).visibility==='visible';
 }) as HTMLMediaElement[];
 if(media.length!==1)return {state:'ambiguous' as const,count:media.length};
 const player=media[0];
 try{
  if(operation==='play'&&player.paused)await Promise.race([player.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Playback pending')),1200))]);
  if(operation==='pause')player.pause();
 }catch{return {state:'blocked' as const}}
 return {state:'observed' as const,paused:player.paused,time:player.currentTime,muted:player.muted};
}
