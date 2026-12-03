import {describe,expect,it} from 'vitest';
import {matchesReadIntent,attemptIdentity,canTransition,taskCanExpire,validateJournalEvent,type JournalEvent} from './contracts';

const scope={taskId:'task',conversationId:'conversation',turnId:'turn'};
const event:JournalEvent={taskId:'task',actionId:2,objectiveId:'o2',operation:'navigate',phase:'dispatching',
 objectives:[{id:'o1',requirement:'tab',dependsOn:[]},{id:'o2',requirement:'navigate',dependsOn:['o1']}]};

describe('execution history contract',()=>{
 it('rejects cross-task, non-existent, and cyclic objective references',()=>{
  expect(()=>validateJournalEvent(scope,event)).not.toThrow();
  expect(()=>validateJournalEvent(scope,{...event,taskId:'other'})).toThrow();
  expect(()=>validateJournalEvent(scope,{...event,objectiveId:'o9'})).toThrow();
  expect(()=>validateJournalEvent(scope,{...event,objectives:[...event.objectives].reverse()})).toThrow();
 });
 it('never authorizes replay of an uncertain or verified attempt',()=>{
  expect(attemptIdentity('task-one',4)).not.toBe(attemptIdentity('task-two',4));
  expect(canTransition('prepared','dispatching')).toBe(true);
  expect(canTransition('dispatching','verified')).toBe(true);
  expect(canTransition('dispatching','dispatching')).toBe(false);
  expect(canTransition('uncertain','dispatching')).toBe(false);
  expect(canTransition('verified','dispatching')).toBe(false);
 });
 it('keeps unfinished or uncertain work out of automatic retention cleanup',()=>{
  expect(taskCanExpire('running')).toBe(false);
  expect(taskCanExpire('awaiting_clarification')).toBe(false);
  expect(taskCanExpire('partial')).toBe(false);
  expect(taskCanExpire('blocked')).toBe(false);
  expect(taskCanExpire('uncertain')).toBe(false);
  expect(taskCanExpire('completed')).toBe(true);
 });
});


it('allows an explicit matching resource to rebind only across browser epochs',()=>{
 const original={readFingerprint:'original-document',readRestart:{epoch:'one',fingerprint:'original-resource'}};
 expect(matchesReadIntent(original,{fingerprint:'original-document'})).toBe(true);
 expect(matchesReadIntent(original,{fingerprint:'different-document',restart:{epoch:'one',fingerprint:'original-resource'}})).toBe(false);
 expect(matchesReadIntent(original,{fingerprint:'different-document',restart:{epoch:'two',fingerprint:'different-resource'}})).toBe(false);
 expect(matchesReadIntent(original,{fingerprint:'different-document',restart:{epoch:'two',fingerprint:'original-resource'}})).toBe(true);
 expect(matchesReadIntent({readFingerprint:undefined},{fingerprint:'different-document',
  restart:{epoch:'two',fingerprint:'original-resource'}})).toBe(false);
});

it('allows an original receipt reference only on a typed inverse operation',()=>{
 const scope={taskId:crypto.randomUUID(),conversationId:crypto.randomUUID(),turnId:crypto.randomUUID()};
 const original=crypto.randomUUID()+':1';
 const event:JournalEvent={taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'undo_tab',reverses:original,
  objectives:[{id:'o1',requirement:'tab',dependsOn:[]}],phase:'dispatching'};
 expect(()=>validateJournalEvent(scope,event)).not.toThrow();
 expect(()=>validateJournalEvent(scope,{...event,operation:'navigate'})).toThrow();
 expect(()=>validateJournalEvent(scope,{...event,reverses:'not-an-action'})).toThrow();
 expect(()=>validateJournalEvent(scope,{...event,objectiveId:undefined})).toThrow();
});
