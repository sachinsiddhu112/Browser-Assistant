import {z} from 'zod';
import {replayableCatalogUrl} from './navigation-provenance';

export const routerReturnKey=(windowId:number)=>'assistant.router.return.'+windowId;
const validFor=15*60_000;
const address=z.string().max(512).refine(s=>replayableCatalogUrl(s)===s);
const proof=z.object({
 windowId:z.number().int().nonnegative(),tabId:z.number().int().nonnegative(),
 previousUrl:address,destinationUrl:address,documentId:z.string().min(1).max(100),
 savedAt:z.number().int().nonnegative(),
}).strict().refine(row=>row.previousUrl!==row.destinationUrl);
export const routerReturnWitness=(data:unknown)=>proof.safeParse(data).data;

/** This is an exact predecessor of a verified local navigation, not a
 * browser history entry. A reload at the same address invalidates it. */
export function readRouterReturn(raw:unknown,live:{windowId:number;tabId:number;url?:string;documentId:string},now=Date.now()){
 const saved=routerReturnWitness(raw);
 if(!saved||saved.windowId!==live.windowId||saved.tabId!==live.tabId||saved.destinationUrl!==live.url||
   saved.documentId!==live.documentId||saved.savedAt>now||now-saved.savedAt>validFor)return;
 return saved;
}
