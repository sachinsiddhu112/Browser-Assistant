import type {BoundItem} from './item-catalog';

type Scope={tabId:number;documentId:string;url:string;position:number;kind:'video'|'search_result'|'content_link'};
export type DiscoveryDecision='ready'|'expand'|'unavailable'|'changed'|'ambiguous';
/** A bounded local catalog expansion. The same document and existing rank
 * identities must survive each observation. Never renumber a viewport. */
export class OrdinalDiscovery{
 private scope?:Scope;
 private ranks=new Map<number,string>();
 private moves=0;
 private started=0;
 private stopped=false;
 constructor(private readonly clock:()=>number=Date.now){}
 inspect(scope:Scope,items:readonly BoundItem[]):DiscoveryDecision{
  if(this.stopped)return 'changed';
  if(!Number.isSafeInteger(scope.position)||scope.position<1||scope.position>12)return 'unavailable';
  if(this.scope&&JSON.stringify(this.scope)!==JSON.stringify(scope)){this.stopped=true;return 'changed'}
  if(!this.scope){this.scope={...scope};this.started=this.clock()}
  const rows=items.filter(i=>i.collection==='content'&&(scope.kind==='content_link'?i.kind==='link'||i.kind==='card':i.kind===scope.kind));
  // A generic document must expose a real content group before scrolling.
  if(scope.kind==='content_link'&&!rows.length)return this.ranks.size?'changed':'unavailable';
  if(new Set(rows.map(i=>i.groupId)).size>1)return 'ambiguous';
  const fresh=new Map<number,string>();
  const identities=new Set<string>();
  for(const row of rows){
   if(!Number.isSafeInteger(row.position)||row.position<1||fresh.has(row.position))return 'ambiguous';
   const key=JSON.stringify([row.url,row.title.normalize('NFKC').trim()]);
   if(identities.has(key))return 'ambiguous';
   identities.add(key);
   fresh.set(row.position,key);
  }
  if([...this.ranks].some(([rank,key])=>fresh.get(rank)!==key)){this.stopped=true;return 'changed'}
  this.ranks=fresh;
  if(fresh.has(scope.position))return 'ready';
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
