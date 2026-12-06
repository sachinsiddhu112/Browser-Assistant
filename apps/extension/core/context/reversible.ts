import {z} from 'zod';

import {ReversibleActionReceipt,ReversibleTabChange} from '@browser-assistant/shared';

export const TabChange=ReversibleTabChange;
export type TabChange=z.infer<typeof TabChange>;
export const ReversibleTurn=z.object({
 conversationId:z.string().uuid(),turnId:z.string().uuid(),taskId:z.string().uuid(),
 changes:TabChange.array().min(1).max(8),status:z.enum(['ready','dispatched','reversed']),createdAt:z.number(),
 reversals:z.array(z.object({index:z.number().int().min(0).max(7),status:z.enum(['dispatched','reversed']),turnId:z.string().uuid()}).strict()).max(8).optional(),
 reversalTurnId:z.string().uuid().optional(),verifiedRestores:z.number().int().min(0).max(8).optional(),
}).strict();
export type ReversibleTurn=z.infer<typeof ReversibleTurn>;
export function readyChanges(record:ReversibleTurn){
 if(record.status!=='ready')return [];
 return record.changes.filter((_,index)=>!record.reversals?.some(entry=>entry.index===index));
}
export function reversibleReceipt(record:ReversibleTurn,change:TabChange){
 const index=record.changes.indexOf(change);
 if(record.status!=='ready'||record.reversals?.some(entry=>entry.index===index))return;
 const receipt=ReversibleActionReceipt.safeParse({
  conversationId:record.conversationId,taskId:record.taskId,turnId:record.turnId,index,change,
 });
 return receipt.success?receipt.data:undefined;
}
export const reversibleKey=(windowId:number)=>'assistant.reversible.'+windowId;
export const reversibleHistoryKey=(windowId:number)=>reversibleKey(windowId)+'.history';
export const requestsUndo=(goal:string)=>/^(?:(?:please|could you|can you|would you)\s+)*(?:undo|revert|reverse)(?:\s+that|\s+(?:the |my |your )?(?:last |previous )?changes|\s+(?:only )?(?:the )?(?:previous )?(?:mute|unmute|zoom)(?: and (?:mute|unmute|zoom))? changes?)?[.!?]*$/i.test(goal.trim());
export function resolveUndo(raw:unknown,conversationId:string,previousTurnId:string|undefined,now=Date.now()){
 const parsed=ReversibleTurn.safeParse(raw);
 if(!parsed.success)return;
 const record=parsed.data;
 if(!readyChanges(record).length||record.conversationId!==conversationId||record.turnId!==previousTurnId||
    record.createdAt>now||now-record.createdAt>30*60_000)return;
 return record;
}
export const sameValue=(a:boolean|number|undefined,b:boolean|number)=>typeof a==='number'&&typeof b==='number'?Math.abs(a-b)<.001:a===b;
export function expectedAfter(changes:readonly TabChange[]){
 const latest=new Map<string,TabChange>();
 for(const change of changes){
  const key=change.tabId+':'+change.property,previous=latest.get(key);
  if(previous&&(!sameValue(previous.after,change.before)||previous.documentId!==change.documentId||previous.url!==change.url))return;
  latest.set(key,change);
 }
 return [...latest.values()];
}
