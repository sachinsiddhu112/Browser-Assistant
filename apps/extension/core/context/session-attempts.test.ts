import {expect,it} from 'vitest';
import {SessionAttempts} from './session-attempts';
import type {JournalEvent} from './contracts';

const scope={taskId:'fixture-task',conversationId:'fixture-chat',turnId:'fixture-turn'};
const objective={id:'o1',requirement:'draft',dependsOn:[]};
const attempt=(change:Partial<JournalEvent>={}):JournalEvent=>({taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'draft',
 objectives:[objective],phase:'dispatching',...change});

it('records intent before effects and prevents a second dispatch after verified or uncertain state',()=>{
 const ledger=new SessionAttempts(scope);
 ledger.record(attempt());
 expect(ledger.snapshot().attempts).toEqual([expect.objectContaining({phase:'dispatching',actionId:1})]);
 expect(()=>ledger.record(attempt({actionId:2}))).toThrow(/may already have run/);
 expect(()=>ledger.record(attempt({phase:'verified',operation:'send_prompt'}))).toThrow(/does not match/);
 ledger.record(attempt({phase:'verified'}));
 expect(()=>ledger.record(attempt({actionId:2}))).toThrow(/already ran/);
 const uncertain=new SessionAttempts(scope);
 uncertain.record(attempt());
 uncertain.record(attempt({phase:'uncertain'}));
 expect(()=>uncertain.record(attempt({actionId:2,objectiveRevision:2}))).toThrow(/may already have run/);
});

it('allows a safe pre-dispatch retry, keeps objective slots independent, and saves no arguments',()=>{
 const ledger=new SessionAttempts(scope);
 ledger.record(attempt());
 ledger.record(attempt({phase:'not_dispatched'}));
 const second=attempt({actionId:2,objectiveRevision:2});
 ledger.record(second);
 ledger.record({...second,phase:'verified'});
 ledger.record(attempt({actionId:3,objectiveId:'o2',objectives:[objective,{...objective,id:'o2'}]}));
 expect(ledger.snapshot().attempts.map(x=>x.phase)).toEqual(['not_dispatched','verified','dispatching']);
 expect(JSON.stringify(ledger.snapshot())).not.toMatch(/objectives|revision.*criteria|conversationId|turnId/);
});

it('blocks dependent actions until objective-level evidence is verified',()=>{
 const ledger=new SessionAttempts(scope);
 const graph=[objective,{id:'o2',requirement:'send_prompt',dependsOn:['o1']}];
 const second=attempt({actionId:2,objectiveId:'o2',operation:'send_prompt',objectives:graph});
 expect(()=>ledger.record(second)).toThrow(/required objective/);
 const first=attempt({objectives:graph});
 ledger.record(first);ledger.record({...first,phase:'verified',objectiveVerified:true});
 expect(()=>ledger.record(second)).not.toThrow();
});
