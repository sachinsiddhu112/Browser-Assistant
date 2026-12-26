import {test} from 'node:test';
import * as assert from 'node:assert/strict';
import {TaskOrchestrator} from './conversation-orchestrator';
import type {ToolCall,ToolResult} from './conversation.generated';
const result=(id:string,status:ToolResult['status']='ok'):ToolResult=>({id,status,observation:{text:'fixture evidence'}});
test('an early model final cannot finish a multi-item task, with unique evidence and accumulated results',()=>{
 const plan=new TaskOrchestrator();
 plan.record({id:'plan',name:'task_plan',args:{remaining:['Read price A','Read price B']}},result('plan'));
 assert.match(plan.continuation()!,/Read price A.*Read price B/);
 const readA={id:'a',name:'read_section',args:{heading:'Price'}} as ToolCall;
 plan.record(readA,result('a'));
 const progress={id:'pa',name:'task_progress',args:{objective:'Read price A',evidence:['a'],result:'A costs $15',status:'completed'}} as ToolCall;
 assert.equal(plan.validate(progress),undefined);plan.complete(progress);
 assert.equal(plan.pending.length,1);
 const invalid={...progress,args:{objective:'Read price B',evidence:['a'],result:'B costs $15',status:'completed'}};
 assert.match(plan.validate(invalid)!,/fresh evidence/);
 assert.match(plan.continuation()!,/Read price B/);
 assert.match(plan.summary()!,/A costs \$15/);
 plan.record({...readA,id:'b'},result('b'));
 const valid={...invalid,args:{objective:'Read price B',evidence:['b'],result:'B costs $20',status:'completed'}};
 assert.equal(plan.validate(valid),undefined);plan.complete(valid);
 assert.equal(plan.pending.length,0);assert.equal(plan.continuation(),undefined);
 assert.match(plan.summary()!,/B costs \$20/);
});
test('blocked result cannot silently become completed or erase another pending objective',()=>{
 const plan=new TaskOrchestrator();
 plan.record({id:'p',name:'task_plan',args:{remaining:['A','B']}},result('p'));
 plan.record({id:'op',name:'click',args:{ref:'a',snapshot:'b'}},result('op','blocked'));
 const call={id:'progress',name:'task_progress',args:{objective:'A',evidence:['op'],result:'Access denied',status:'completed'}} as ToolCall;
 assert.match(plan.validate(call)!,/successful evidence/);
 const blocked={...call,args:{...(call.args as object),status:'blocked'}};
 assert.equal(plan.validate(blocked),undefined);plan.complete(blocked);
 plan.record({id:'p2',name:'task_plan',args:{remaining:[]}},result('p2'));
 assert.equal(plan.pending[0].label,'B');assert.equal(plan.blocked[0].label,'A');
});

test('a single tagged background search completes tab and search without bookkeeping calls',()=>{
 const plan=new TaskOrchestrator();
 plan.record({id:'p',name:'task_plan',args:{objectives:[{id:'tab',label:'Open background tab',kind:'tab'},{id:'search',label:'Search docs',kind:'search'},{id:'results',label:'Read results',kind:'read'}]}},result('p'));
 const search:ToolCall={id:'s',name:'search',args:{provider:'google',query:'docs',placement:'background'},objectiveIds:['tab','search']};
 plan.record(search,{id:'s',status:'ok',observation:{text:'Destination loaded. {"url":"https://example.org/search","title":"Results"}'}});
 assert.deepEqual(plan.pending.map(o=>o.label),['Read results']);
 plan.record({id:'p2',name:'task_plan',args:{objectives:[{id:'search',label:'Verify query',kind:'search'}]}},result('p2'));
 assert.equal(plan.pending.length,1);
 plan.record({id:'r',name:'read_page',args:{},objectiveIds:['results']},{id:'r',status:'ok',observation:{text:'Observed result'}});
 assert.equal(plan.pending.length,0);
 assert.match(plan.summary()!,/Observed result/);
});
test('batch failure retains successful collected pages and does not mark the full objective completed',()=>{
 const plan=new TaskOrchestrator();
 plan.record({id:'p',name:'task_plan',args:{objectives:[{id:'all',label:'Read all plans',kind:'read'}]}},result('p'));
 const call:ToolCall={id:'batch',name:'inspect_links',args:{snapshot:'s',urls:['https://example.org/a','https://example.org/b']},objectiveIds:['all']};
 plan.record(call,{id:'batch',status:'ok',observation:{text:JSON.stringify({pages:[{url:'https://example.org/a',status:'ok',text:'Alpha $15'},{url:'https://example.org/b',status:'error'}]})}});
 assert.equal(plan.pending.length,1);assert.match(plan.summary()!,/Alpha \$15/);
});
