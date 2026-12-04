import {youtubeResultsQuery} from '../page-links';
import {inspectYouTubePlayer,readYouTubeChoices,sameYouTubeDestination} from '../youtube';
import {pageTarget} from '../page-access';
import type {BoundItem} from './item-catalog';

type Bound=Awaited<ReturnType<typeof pageTarget>>;
type Active={id:number;url?:string};

export async function observeMediaItems(doc:Bound,url:string,observationId:string):Promise<BoundItem[]|null>{
 const query=youtubeResultsQuery(url);
 if(!query)return null;
 const [capture]=await browser.scripting.executeScript({target:doc,func:readYouTubeChoices,args:[query,false,24,true]});
 if(capture?.documentId!==doc.documentIds[0])throw new Error('The video results changed.');
 return (capture.result??[]).flatMap(({title,id:video,position})=>position?
  [{id:'e'+(32+position),observationId,kind:'video' as const,title,position,groupId:'g1',collection:'content' as const,url:'https://www.youtube.com/watch?v='+video}]:[]);
}

export function mediaDestination(item:BoundItem){
 if(item.kind!=='video'||!sameYouTubeDestination(item.url,item.url))return null;
 const id=new URL(item.url).searchParams.get('v');
 return id&&/^[\w-]{11}$/.test(id)?{accept:(url:string)=>sameYouTubeDestination(url,item.url),id}:null;
}

export async function verifyMediaPlayback(item:BoundItem,source:Bound,active:()=>Promise<Active>,signal:AbortSignal){
 const media=mediaDestination(item),{tabId,documentIds}=source;
 if(!media)return 'uncertain' as const;
 let attempted=false,last:number|undefined;
 for(let i=0;i<32;i++){
  signal.throwIfAborted();
  const current=await active();
  if(current.id!==tabId||!current.url||!media.accept(current.url))break;
  const target=await pageTarget({tabId,documentIds});
  if(target.documentIds[0]!==documentIds[0])break;
  await active();signal.throwIfAborted();
  const [r]=await browser.scripting.executeScript({target,func:inspectYouTubePlayer,args:[media.id,!attempted]});
  const fresh=await active();signal.throwIfAborted();
  if(r?.documentId!==documentIds[0]||fresh.id!==tabId||!fresh.url||!media.accept(fresh.url))break;
  if(r?.result?.state==='blocked')return 'autoplay-blocked' as const;
  if(r?.result?.state==='attempted')attempted=true;
  if(r?.result?.state==='running'){
   if(last!==undefined&&r.result.time>last+.05){
    const muted=r.result.muted||(await browser.tabs.get(tabId)).mutedInfo?.muted;
    return muted?'muted' as const:'playing' as const;
   }
   last=r.result.time;
  }else last=undefined;
  await new Promise(resolve=>setTimeout(resolve,220));
 }
 return 'uncertain' as const;
}
