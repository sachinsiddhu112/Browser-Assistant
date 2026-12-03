import {z} from 'zod';

const common={actionId:z.number().int().min(1).max(48).optional(),tabId:z.number().int().nonnegative(),documentId:z.string().min(1).max(100),url:z.string().max(1500).startsWith('https:')};
export const TabChange=z.discriminatedUnion('property',[
 z.object({...common,property:z.literal('muted'),before:z.boolean(),after:z.boolean()}).strict(),
 z.object({...common,property:z.literal('zoom'),before:z.number().min(.25).max(5),after:z.number().min(.25).max(5)}).strict(),
]);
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
