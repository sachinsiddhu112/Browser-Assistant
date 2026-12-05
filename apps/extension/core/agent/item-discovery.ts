import type {BoundItem} from './item-catalog';

type Scope={tabId:number;documentId:string;url:string;position:number;kind:'video'|'search_result'|'content_link'};
export type DiscoveryDecision='ready'|'expand'|'unavailable'|'changed'|'ambiguous';
/** A bounded local catalog expansion. The same document and existing rank
 * identities must survive each observation. Never renumber a viewport. */
export class OrdinalDiscovery{
 private scope?:Scope;
 private ranks=new Map<number,string>();
 private previousViewport=new Map<number,string>();
 private logical?:{group:string;size:number};
 private renderedGroup?:string;
 private moves=0;
 private started=0;
 private stopped=false;
 constructor(private readonly clock:()=>number=Date.now){}
 inspect(scope:Scope,items:readonly BoundItem[]):DiscoveryDecision{
  if(this.stopped)return 'changed';
  if(!Number.isSafeInteger(scope.position)||scope.position<1||scope.position>12)return 'unavailable';
  if(this.scope&&JSON.stringify(this.scope)!==JSON.stringify(scope)){this.stopped=true;return 'changed'}
  if(!this.scope){this.scope={...scope};this.started=this.clock()}
  if(this.clock()-this.started>=8000){this.stopped=true;return 'unavailable'}
  const rows=items.filter(i=>i.collection==='content'&&(scope.kind==='content_link'?i.kind==='link'||i.kind==='card':i.kind===scope.kind));
  // A generic document must expose a real content group before scrolling.
  if(scope.kind==='content_link'&&!rows.length){
   if(this.ranks.size){this.stopped=true;return 'changed'}
   return 'unavailable';
  }
  if(new Set(rows.map(i=>i.groupId)).size>1){this.stopped=true;return 'ambiguous'}
  const ranked=rows.some(row=>row.logicalSize!==undefined);
  const first=rows[0];
  if(first&&this.renderedGroup!==undefined&&first.groupId!==this.renderedGroup){
   this.stopped=true;return 'changed';
  }
  if(ranked&&(!first?.logicalSize||!Number.isSafeInteger(first.logicalSize)||first.logicalSize>99999||
   rows.some(row=>row.logicalSize!==first.logicalSize))){this.stopped=true;return 'ambiguous'}
  if(this.ranks.size&&(ranked!==!!this.logical||this.logical&&
    (first?.groupId!==this.logical.group||first.logicalSize!==this.logical.size))){
   this.stopped=true;return 'changed';
  }
  const fresh=new Map<number,string>();
  const identities=new Set<string>();
  for(const row of rows){
   if(!Number.isSafeInteger(row.position)||row.position<1||row.logicalSize!==undefined&&row.position>row.logicalSize||fresh.has(row.position)){this.stopped=true;return 'ambiguous'}
   const key=JSON.stringify([row.kind,row.url,row.title.normalize('NFKC').trim()]);
   if(identities.has(key)){this.stopped=true;return 'ambiguous'}
   identities.add(key);
   fresh.set(row.position,key);
  }
  if(first)this.renderedGroup=first.groupId;
  if(ranked){
   // A recycled viewport is accepted only with an overlapping anchor from the
   // immediately previous render and immutable rank/identity bindings.
   if(this.previousViewport.size&&![...fresh].some(([rank,key])=>this.previousViewport.get(rank)===key)){
    this.stopped=true;return 'changed';
   }
   if([...fresh].some(([rank,key])=>this.ranks.has(rank)&&this.ranks.get(rank)!==key||
     [...this.ranks].some(([oldRank,oldKey])=>oldRank!==rank&&oldKey===key))){
    this.stopped=true;return 'changed';
   }
   this.logical={group:first.groupId,size:first.logicalSize!};
   this.previousViewport=fresh;
   for(const [rank,key] of fresh)this.ranks.set(rank,key);
   if(scope.position>this.logical.size)return 'unavailable';
   if(fresh.has(scope.position)){
    for(let i=1;i<=scope.position;i++)if(!this.ranks.has(i))return 'unavailable';
    return 'ready';
   }
  }else{
   if([...this.ranks].some(([rank,key])=>fresh.get(rank)!==key)){this.stopped=true;return 'changed'}
   this.ranks=fresh;
   if(fresh.has(scope.position))return 'ready';
  }
  // Missing earlier ranks are not silently compacted. Expand only a rendered
  // prefix; if a later position is already present the missing slot is unsafe.
  if(rows.some(r=>r.position>scope.position))return 'unavailable';
  if(this.moves>=3||this.clock()-this.started>=8000)return 'unavailable';
  return 'expand';
 }
 reserve(scope:Scope,items:readonly BoundItem[]){
  if(this.inspect(scope,items)!=='expand')return false;
  this.moves++;return true;
 }
}
