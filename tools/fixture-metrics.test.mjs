import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixtureMetrics} from './fixture-metrics.mjs';

test('counts outcomes and attempts without treating successful safety stops as successful browser tasks',()=>{
 const report={suites:[{suites:[{specs:[
  {title:'BA-18 expected stop',tests:[{status:'expected',results:[{status:'passed',duration:30}]}]},
  {title:'BA-18 separate configuration',tests:[{status:'flaky',results:[{status:'failed',duration:12},{status:'passed',duration:25}]}]},
  {title:'untagged',tests:[{status:'skipped',results:[{status:'skipped',duration:0}]}]},
 ]}]}]};
 const summary=fixtureMetrics(report,'a'.repeat(40));
 assert.deepEqual(summary.fixtureVerdicts,{expected:1,unexpected:0,flaky:1,skipped:1,unknown:0});
 assert.deepEqual(summary.fixtureAttemptDurationMs,{samples:3,p50:25,p95:30});
 assert.equal(summary.fixtureAttempts,4);
 assert.deepEqual(summary.taggedCases,{'BA-18':{expected:1,unexpected:0,flaky:1,skipped:0,unknown:0,fixtureAttempts:3}});
 assert.equal(summary.taskOutcomes,null);
 assert.equal(summary.unauthorizedEffects,null);
 assert.equal(summary.modelCalls,null);
 assert.throws(()=>fixtureMetrics(report,'abc'));
});
