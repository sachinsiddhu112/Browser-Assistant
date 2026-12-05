import {expect,it,vi} from 'vitest';
import {evaluateOutcomes,invalidateOutcomeEvidence,outcomeReport,type OutcomeCheck,type OutcomeDefinition} from './outcomes';

const signal=()=>new AbortController().signal;
const readDefinition=(id:string,read:()=>Promise<OutcomeCheck>,dependsOn:readonly string[]=[]):OutcomeDefinition=>({
 id,read,dependsOn,mandatory:true,label:id,requirement:'item_identity_matches',
});
const ok={status:'verified' as const};
const failed={status:'failed' as const,retryable:true};
it('keeps three verified objectives and retries only two failed results',async()=>{
 const order:string[]=[];
 const specs=[1,2,3,4,5].map(id=>{
  let checks=0;
  return readDefinition('o'+id,async()=>{
   order.push('o'+id);
   return ++checks===1&&(id===3||id===5)?failed:ok;
  });
 });
 const report=await evaluateOutcomes(specs,{signal:signal()});
 expect(order).toEqual(['o1','o2','o3','o4','o5','o3','o5']);
 expect(report).toMatchObject({status:'completed',verified:5,required:5});
 expect(report.objectives.map(o=>o.checks)).toEqual([1,1,2,1,2]);
});
it('leaves uncertain operations and unverified dependencies alone during automatic recovery',async()=>{
 const check=vi.fn(async()=>ok);
 const uncertain=vi.fn(async()=>({status:'uncertain' as const,retryable:true}));
 const report=await evaluateOutcomes([
  {id:'o1',label:'Submit prompt',requirement:'submission_confirmed',mandatory:true,dependsOn:[],action:{status:'uncertain'}},
  readDefinition('o2',check,['o1']),
  readDefinition('o3',uncertain),
 ],{signal:signal()});
 expect(report.status).toBe('uncertain');
 expect(uncertain).toHaveBeenCalledTimes(1);
 expect(check).not.toHaveBeenCalled();
 expect(report.objectives.map(o=>o.status)).toEqual(['uncertain','blocked','uncertain']);
});
it('enforces task-level and local budgets without discarding prior evidence',async()=>{
 const good=vi.fn(async()=>ok);
 const never=vi.fn(async()=>failed);
 const report=await evaluateOutcomes([readDefinition('o1',good),...Array.from({length:6},(_,i)=>readDefinition('o'+(i+2),never))],{signal:signal()});
 expect(good).toHaveBeenCalledTimes(1);
 expect(never).toHaveBeenCalledTimes(11);
 expect(report).toMatchObject({verified:1,required:7,status:'partially_completed'});
 const accepted=outcomeReport(report.objectives,true);
 expect(accepted).toMatchObject({verified:1,required:7,status:'accepted_by_user'});
 expect(accepted.objectives).toEqual(report.objectives);
});
it('requires evidence, and rejects cyclic, duplicate, or missing dependencies',async()=>{
 const run=(defs:OutcomeDefinition[])=>evaluateOutcomes(defs,{signal:signal()});
 const read=async()=>ok;
 await expect(run([readDefinition('o1',read,['o2']),readDefinition('o2',read,['o1'])])).rejects.toThrow();
 await expect(run([readDefinition('o1',read,['o2'])])).rejects.toThrow();
 await expect(run([readDefinition('o1',read),readDefinition('o1',read)])).rejects.toThrow();
 const out=await run([{id:'o1',label:'Sent',mandatory:true,requirement:'submission_confirmed',dependsOn:[],action:{status:'verified'}}]);
 expect(out).toMatchObject({verified:0,status:'uncertain'});
});
it('invalidates transitive outcome evidence without erasing action receipts',async()=>{
 const read=async()=>ok;
 const out=await evaluateOutcomes([
  readDefinition('o1',read),
  readDefinition('o2',read,['o1']),
  {id:'o3',label:'Sent',mandatory:true,requirement:'submission_confirmed',dependsOn:['o2'],
   action:{status:'verified',evidence:{kind:'action',actionId:4,observationId:'opaque'}}},
  readDefinition('o4',read,['o3']),
  readDefinition('o5',read),
 ],{signal:signal()});
 const revised=invalidateOutcomeEvidence(out.objectives,['o1']);
 expect(revised.map(o=>o.status)).toEqual(['invalidated','invalidated','invalidated','invalidated','verified']);
 expect(revised.map(o=>o.revision)).toEqual([2,2,2,2,1]);
 expect(revised[2].evidence).toEqual({kind:'action',actionId:4,observationId:'opaque'});
 expect(outcomeReport(revised)).toMatchObject({verified:1,required:5,status:'partially_completed'});
});
it('stops all further checks when cancelled',async()=>{
 const controller=new AbortController();
 const other=vi.fn(async()=>ok);
 const out=await evaluateOutcomes([
  readDefinition('o1',async()=>{controller.abort();return ok}),
  readDefinition('o2',other),
 ],{signal:controller.signal});
 expect(out).toMatchObject({status:'cancelled',verified:0});
 expect(other).not.toHaveBeenCalled();
});
it('a historical receipt cannot satisfy transitive dependencies when an upstream result fails',async()=>{
 const dependent=vi.fn(async()=>ok);
 const receipt={kind:'action' as const,actionId:4,observationId:'opaque'};
 const report=await evaluateOutcomes([
  readDefinition('o1',async()=>({status:'failed'})),
  {id:'o2',label:'Sent',mandatory:true,requirement:'submission_confirmed',dependsOn:['o1'],action:{status:'verified',evidence:receipt}},
  readDefinition('o3',dependent,['o2']),
 ],{signal:signal()});
 expect(dependent).not.toHaveBeenCalled();
 expect(report.objectives.map(o=>o.status)).toEqual(['failed','invalidated','blocked']);
 expect(report.objectives[1].evidence).toEqual(receipt);
 expect(report.verified).toBe(0);
});

it('normalizes unverified dependency claims even in a direct completion report',()=>{
 const rows:import('./outcomes').ObjectiveOutcome[]=[
  {id:'o1',label:'Original read',requirement:'item_identity_matches',dependsOn:[],mandatory:true,status:'verified',revision:2,checks:1,evidence:{kind:'read',revision:1,attempt:1}},
  {id:'o2',label:'Dependent action',requirement:'submission_confirmed',dependsOn:['o1'],mandatory:true,status:'verified',revision:1,checks:1,evidence:{kind:'action',actionId:2,observationId:'opaque'}},
 ];
 const report=outcomeReport(rows);
 expect(report.verified).toBe(0);
 expect(report.objectives[1].status).toBe('invalidated');
 expect(report.objectives[1].evidence).toEqual(rows[1].evidence);
 expect(report.status).not.toBe('completed');
});

it('labels missing or stale receipts as uncertain and keeps independent verified work',()=>{
 const base={label:'Read',requirement:'observed_page_summarized' as const,dependsOn:[],mandatory:true,
  status:'verified' as const,revision:2,checks:1};
 const report=outcomeReport([
  {...base,id:'o1',evidence:{kind:'read',revision:1,attempt:1}},
  {...base,id:'o2',evidence:{kind:'read',revision:2,attempt:1}},
  {...base,id:'o3',dependsOn:['o1'],evidence:{kind:'action',actionId:2,observationId:'observation'}},
 ]);
 expect(report).toMatchObject({status:'uncertain',verified:1,required:3});
 expect(report.objectives.map(row=>row.status)).toEqual(['uncertain','verified','invalidated']);
 expect(outcomeReport(report.objectives,true)).toMatchObject({status:'accepted_by_user',verified:1,required:3});
});
