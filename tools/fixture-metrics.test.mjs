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

test('exports only structural samples from successful, explicitly instrumented fixture attempts',()=>{
 const attachment=(data={})=>({name:'verified-browser-command-metrics-v1',contentType:'application/json',body:Buffer.from(JSON.stringify({
  outcome:'completed',taskResultMs:36,verifiedEffects:3,auxiliaryEffectCalls:0,effectCalls:3,wrongTargets:0,cloudCalls:0,onDeviceCalls:0,historicalClarifications:0,
  ...data,
 })).toString('base64')});
 const testWith=(title,runs)=>({title,tests:[{status:'expected',results:runs}]});
 const report={suites:[{specs:[
  testWith('BA-11 fixtures',[
   {status:'failed',attachments:[attachment({cloudCalls:96})]},
   {status:'passed',attachments:[attachment({private:'DO-NOT-EXPORT'})]},
  ]),
  testWith('BA-12 fixtures',[{status:'passed',attachments:[attachment({wrongTargets:'wrong type'})]}]),
  testWith('BA-15 fixtures',[{status:'passed',attachments:[{...attachment(),body:undefined,path:'/secret/path'}]}]),
  testWith('No benchmark identifier',[{status:'passed',attachments:[attachment()]}]),
 ]}]};
 const summary=fixtureMetrics(report,'b'.repeat(40));
 assert.deepEqual(summary.measuredCommandSamples.taggedCases,{'BA-11':[{
  outcome:'completed',taskResultMs:36,verifiedEffects:3,auxiliaryEffectCalls:0,effectCalls:3,wrongTargets:0,cloudCalls:0,onDeviceCalls:0,historicalClarifications:0,
 }]});
 assert.doesNotMatch(JSON.stringify(summary),/DO-NOT-EXPORT|\/secret\/path/);
 assert.equal(summary.taskOutcomes,null);
});
