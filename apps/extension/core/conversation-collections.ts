import {captureRepositoryEvidence} from './agent/repository-evidence';
import {captureCatalogRanking,rankObservedCatalog,type CatalogMetric} from './agent/catalog-ranking';
import {semanticPage,scrollObservedRankedList} from './agent/semantic-page';
import {discoverResearchSources,publicResearchUrl} from './research';
import {rankedSearchResultItems} from './agent/item-catalog';
import {readYouTubeChoices,readYouTubeChannelLatest} from './youtube';
import {readSnapshot,type PageSnapshot} from './conversation-perception';
import {pageTarget,assertSiteAccess} from './page-access';
import {maskCloudText} from './cloud-client';

type Item={position:number;title:string;url:string;stars?:number;description?:string;channelName?:string;channelUrl?:string};
type Kind='google'|'youtube'|'youtube_latest'|'items'|'repositories'|'pair'|'ranking';
type Collection={id:string;bound:PageSnapshot;kind:Kind;items:Item[];group?:string;metric?:CatalogMetric;logical?:boolean;size?:number;created:number;channel?:string};
export type CollectionResult={collection:string;items:Item[];missingPositions?:number[];observedCount?:number;scope:string};

export async function boundScript<T,A extends unknown[]>(snapshot:PageSnapshot,func:(...args:A)=>T,args:A,signal:AbortSignal):Promise<Awaited<T>|undefined>{
 const before=await readSnapshot(snapshot.tabId);
 if(before.url!==snapshot.url||before.documentId!==snapshot.documentId)throw Error('The observed document changed.');
 const target=await pageTarget({tabId:snapshot.tabId,documentIds:[snapshot.documentId]});
 signal.throwIfAborted();
 const [r]=await browser.scripting.executeScript({target,func,args:args.map(arg=>arg===undefined?null:arg) as A});
 const after=await readSnapshot(snapshot.tabId);
 if(r?.documentId!==snapshot.documentId||after.documentId!==snapshot.documentId||after.url!==snapshot.url)throw Error('The observed document changed.');
 signal.throwIfAborted();
 return r.result as Awaited<T>|undefined;
}
export class ConversationCollections{
 private records=new Map<string,Collection>();
 reset(){this.records.clear()}
 isLatest(id:string){return this.records.get(id)?.kind==='youtube_latest'}
 isVideo(id:string){return this.records.get(id)?.kind==='youtube'}
 private store(bound:PageSnapshot,kind:Kind,items:Item[],extra:Partial<Collection>={},missingPositions?:number[],observedCount?:number):CollectionResult{
  const id=crypto.randomUUID();
  this.records.set(id,{id,bound,kind,items,created:Date.now(),...extra});
  while(this.records.size>8)this.records.delete(this.records.keys().next().value!);
  // Keep exact item identity internally. Only eligible public evidence leaves the worker.
  return {collection:id,scope:kind,items:items.map(i=>({...i,title:maskCloudText(i.title),...(i.channelName?{channelName:maskCloudText(i.channelName)}:{}),...(i.description?{description:maskCloudText(i.description)}:{})})),...(missingPositions?.length?{missingPositions}:{}),...(observedCount!==undefined?{observedCount}:{})};
 }
 private async capture(bound:PageSnapshot,signal:AbortSignal,group?:string){
  const url=new URL(bound.url);
  if(url.origin==='https://www.google.com'&&url.pathname==='/search'){
   const raw=await boundScript(bound,discoverResearchSources,[true],signal);
   return {kind:'google' as const,items:rankedSearchResultItems(raw,bound.id).flatMap(i=>i.position===undefined?[]:[{position:i.position,title:i.title,url:i.url}])};
  }
  if(url.origin==='https://www.youtube.com'&&url.pathname==='/results'){
   const query=url.searchParams.get('search_query');if(!query)throw Error('No verified search query.');
   const raw=await boundScript(bound,readYouTubeChoices,[query,false,24,true],signal);
   return {kind:'youtube' as const,items:(raw??[]).flatMap(i=>i.position===undefined?[]:[{position:i.position,title:i.title,url:'https://www.youtube.com/watch?v='+i.id,...(i.channelName?{channelName:i.channelName}:{}),...(i.channelUrl?{channelUrl:i.channelUrl}:{})}])};
  }
  const observationId=crypto.randomUUID();
  const row=await boundScript(bound,semanticPage,[bound.url,{kind:'observe',id:observationId}],signal);
  if(row?.kind!=='observation')throw Error('No rendered content collection was identified.');
  const groups=[...new Set(row.items.filter(i=>i.collection==='content').map(i=>i.groupId))];
  const chosen=group??(groups.length===1?groups[0]:undefined);
  if(!chosen||!groups.includes(chosen))throw Error('Select a unique rendered content collection. Visible groups: '+groups.join(', '));
  const all=row.items.filter(i=>i.groupId===chosen&&i.collection==='content');
  const logical=all.some(i=>i.logicalRank!==undefined);
  if(logical&&(all.some(i=>!i.logicalRank)||new Set(all.map(i=>i.logicalRank?.size)).size!==1))throw Error('The virtualized ranks are ambiguous.');
  const size=logical?all[0].logicalRank!.size:undefined;
  const items=all.map((i,index)=>({position:i.logicalRank?.position??index+1,title:i.title,url:i.url})).filter(i=>publicResearchUrl(i.url)===i.url);
  if(new Set(items.map(i=>i.position)).size!==items.length||new Set(items.map(i=>i.url)).size!==items.length)throw Error('The collection has duplicate ranks or destinations.');
  return {kind:'items' as const,items,group:chosen,logical,size,observationId};
 }
 async list(bound:PageSnapshot,count:number,signal:AbortSignal,group?:string){
  let captured=await this.capture(bound,signal,group);
  const seen=new Map(captured.items.map(i=>[i.position,i]));
  for(let attempt=0;attempt<7&&Array.from({length:count},(_,i)=>i+1).some(i=>!seen.has(i));attempt++){
   signal.throwIfAborted();
   if(captured.kind==='items'&&captured.logical&&captured.group&&captured.observationId){
    const scroll=await boundScript(bound,scrollObservedRankedList,[bound.url,captured.observationId,captured.group,'down',true],signal);
    if(scroll!=='verified')break;
   }else if(captured.kind==='items')break;
   else await new Promise(r=>setTimeout(r,250));
   const next=await this.capture(bound,signal,captured.group);
   if(next.kind!==captured.kind||next.group!==captured.group||next.size!==captured.size)throw Error('The result collection changed.');
   for(const i of next.items){
    const old=seen.get(i.position);
    if(old&&(old.url!==i.url||old.title!==i.title)||[...seen.values()].some(old=>old.position!==i.position&&old.url===i.url))throw Error('Observed ranks changed; refresh rather than combining different orderings.');
    seen.set(i.position,i);
   }
   captured=next;
  }
  const items=[...seen.values()].filter(i=>i.position<=count).sort((a,b)=>a.position-b.position);
  return this.store(bound,captured.kind,items,{group:captured.group,logical:captured.logical,size:captured.size},Array.from({length:count},(_,i)=>i+1).filter(i=>!seen.has(i)));
 }
 async latest(bound:PageSnapshot,channel:string,signal:AbortSignal){
  let first=await boundScript(bound,readYouTubeChannelLatest,[channel],signal);
  for(let i=0;i<5&&!first;i++){await new Promise(r=>setTimeout(r,300));first=await boundScript(bound,readYouTubeChannelLatest,[channel],signal)}
  const second=await boundScript(bound,readYouTubeChannelLatest,[channel],signal);
  if(!first||JSON.stringify(first)!==JSON.stringify(second))throw Error('Latest upload and channel identity could not be verified. Select the channel Videos tab and Latest sorting.');
  return this.store(bound,'youtube_latest',[{position:1,title:first.title,url:'https://www.youtube.com/watch?v='+first.id,channelName:first.channelName,channelUrl:first.channelUrl}],{channel});
 }
 async repositories(bound:PageSnapshot,pairOnly:boolean,signal:AbortSignal){
  const query=new URL(bound.url).searchParams.get('q');if(!query)throw Error('Select a public repository search.');
  let a=await boundScript(bound,captureRepositoryEvidence,[bound.url,query,pairOnly],signal);
  // Navigation may precede hydration. Bounded read-only retries stay on the
  // exact document and require two identical verified snapshots.
  for(let attempt=0;attempt<6;attempt++){
   signal.throwIfAborted();
   if(a?.status==='verified'){
    const b=await boundScript(bound,captureRepositoryEvidence,[bound.url,query,pairOnly],signal);
    if(b?.status==='verified'&&JSON.stringify(a)===JSON.stringify(b))
     return this.store(bound,pairOnly?'pair':'repositories',b.top.map((item,index)=>({position:index+1,title:item.name,url:item.url,stars:item.stars,description:item.description})),{},undefined,b.observedCount);
   }
   if(attempt<5){await new Promise(r=>setTimeout(r,300));a=await boundScript(bound,captureRepositoryEvidence,[bound.url,query,pairOnly],signal)}
  }
  throw Error('Repository ranking could not be verified: '+(a?.status??'unavailable')+'.');
 }
 async ranking(bound:PageSnapshot,metric:CatalogMetric,signal:AbortSignal){
  const a=await boundScript(bound,captureCatalogRanking,[bound.url,metric,true],signal);
  const b=await boundScript(bound,captureCatalogRanking,[bound.url,metric,true],signal);
  const rank=rankObservedCatalog(a,b,metric);
  if(!rank||publicResearchUrl(rank.winner.url)!==rank.winner.url)throw Error('No unique stable visible ranking. Values may be tied, missing or incomparable.');
  const result=this.store(bound,'ranking',[{position:1,title:rank.winner.title,url:rank.winner.url}],{metric},undefined,rank.count);
  return {...result,value:rank.winner.value,unit:rank.winner.unit};
 }
 async resolve(id:string,position:number,tabId:number,signal:AbortSignal){
  const record=this.records.get(id),item=record?.items.find(i=>i.position===position);
  if(!record||!item||Date.now()-record.created>10*60_000)throw Error('That presented rank is missing, expired or belongs to another selected tab.');
  const source=await browser.tabs.get(record.bound.tabId),selected=await browser.tabs.get(tabId);
  if(source.incognito||selected.incognito||source.windowId!==selected.windowId)throw Error('Collection belongs to a different browser window.');
  const bound=await readSnapshot(record.bound.tabId);
  if(record.bound.url!==bound.url||record.bound.documentId!==bound.documentId)throw Error('The original collection document changed.');
  let fresh:Item[]=[];
  if(record.kind==='youtube_latest'&&record.channel){
   const candidate=await boundScript(bound,readYouTubeChannelLatest,[record.channel],signal);
   if(candidate)fresh=[{position:1,title:candidate.title,url:'https://www.youtube.com/watch?v='+candidate.id,channelName:candidate.channelName,channelUrl:candidate.channelUrl}];
  }else if(record.kind==='repositories'||record.kind==='pair'){
   const query=new URL(bound.url).searchParams.get('q')??'';
   const result=await boundScript(bound,captureRepositoryEvidence,[bound.url,query,record.kind==='pair'],signal);
   if(result?.status==='verified')fresh=result.top.map((i,index)=>({position:index+1,title:i.name,url:i.url,stars:i.stars,description:i.description}));
  }else if(record.kind==='ranking'&&record.metric){
   const a=await boundScript(bound,captureCatalogRanking,[bound.url,record.metric,true],signal);
   const b=await boundScript(bound,captureCatalogRanking,[bound.url,record.metric,true],signal);
   const rank=rankObservedCatalog(a,b,record.metric);
   if(rank)fresh=[{position:1,title:rank.winner.title,url:rank.winner.url}];
  }else{
   let current=await this.capture(bound,signal,record.group);
   if(current.kind===record.kind&&current.size===record.size){
    fresh=current.items;
    // A virtualized item may have left the mounted viewport. Scroll only
    // the observed list, with bounded re-observation and no guessed URL.
    for(let i=0;i<8&&record.logical&&!fresh.some(x=>x.position===position)&&current.group&&current.observationId;i++){
     const ranks=fresh.map(x=>x.position);
     if(!ranks.length)break;
     const direction=position<Math.min(...ranks)?'up':'down';
     const moved=await boundScript(bound,scrollObservedRankedList,[bound.url,current.observationId,current.group,direction,true],signal);
     if(moved!=='verified')break;
     current=await this.capture(bound,signal,record.group);
     if(current.kind!==record.kind||current.size!==record.size||current.group!==record.group)throw Error('The virtualized collection changed.');
     fresh=current.items;
    }
   }
  }
  const ranked=record.kind==='youtube_latest'||record.kind==='ranking'||record.kind==='repositories'||record.kind==='pair';
  const candidates=fresh.filter(i=>i.url===item.url&&i.title===item.title&&i.channelName===item.channelName&&i.channelUrl===item.channelUrl);
  const match=ranked?fresh.find(i=>i.position===position):candidates.length===1?candidates[0]:undefined;
  if(!match||(ranked&&JSON.stringify(match)!==JSON.stringify(item)))throw Error('The exact presented item is no longer verified. Refresh the list.');
  await assertSiteAccess(item.url);return item;
 }
}
