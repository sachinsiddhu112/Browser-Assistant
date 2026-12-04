import {expect,it} from 'vitest';
import {expectedAfter,reversibleReceipt,requestsUndo,resolveUndo} from './reversible';
const id=(n:number)=>'00000000-0000-4000-a000-00000000000'+n;
const target={tabId:17,documentId:'document-a',url:'https://example.com/'};
const first={...target,property:'zoom' as const,before:1.25,after:1.5};
const second={...target,property:'zoom' as const,before:1.5,after:1.75};
const record={conversationId:id(1),turnId:id(2),taskId:id(3),status:'ready',createdAt:1000,changes:[first,second]};
it('requires an explicit inverse request, not similarity to an old instruction',()=>{
 expect(requestsUndo('Revert previous changes.')).toBe(true);
 expect(requestsUndo('Undo only the zoom change.')).toBe(true);
 expect(requestsUndo('Undo that.')).toBe(true);
 expect(requestsUndo('Undo only the zoom change and close the tab.')).toBe(false);
 expect(requestsUndo('Do not undo previous changes')).toBe(false);
 expect(requestsUndo('Tell me how to undo')).toBe(false);
});
it('binds replay to the same immediately preceding turn, not to unrelated or consumed records',()=>{
 expect(resolveUndo(record,id(1),id(2),1100)?.changes).toHaveLength(2);
 expect(resolveUndo(record,id(1),id(3),1100)).toBeUndefined();
 expect(resolveUndo(record,id(2),id(2),1100)).toBeUndefined();
 expect(resolveUndo({...record,status:'dispatched'},id(1),id(2),1100)).toBeUndefined();
 expect(resolveUndo(record,id(1),id(2),31*60_000)).toBeUndefined();
});
it('requires a continuous state chain for repeated edits to one property',()=>{
 expect(expectedAfter([first,second])).toEqual([second]);
 expect(expectedAfter([first,{...second,before:2}])).toBeUndefined();
 expect(expectedAfter([first,{...second,documentId:'document-b'}])).toBeUndefined();
});

it('binds an inverse to one unconsumed change in its original task and conversation',()=>{
 const parsed=resolveUndo(record,id(1),id(2),1100)!;
 expect(reversibleReceipt(parsed,parsed.changes[1])).toMatchObject({taskId:id(3),conversationId:id(1),turnId:id(2),index:1,change:second});
 expect(reversibleReceipt(parsed,{...parsed.changes[1]})).toBeUndefined();
 expect(reversibleReceipt({...parsed,reversals:[{index:1,status:'dispatched',turnId:id(4)}]},parsed.changes[1])).toBeUndefined();
});
