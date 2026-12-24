import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {summarizeLiveBenchmark} from './live-benchmark-summary.mjs';
const row=(caseId,variant,status,firstTurnMs)=>'LIVE_BENCHMARK_SAMPLE '+JSON.stringify({caseId,variant,status,firstTurnMs,providerMeasurements:[]});
test('keeps failed and blocked samples out of successful latency quantiles',()=>{
 const summary=summarizeLiveBenchmark([row('BA-01','original','passed',10),row('BA-02','original','passed',20),row('BA-03','original','blocked',1000),row('BA-04','original','failed',2000)].join('\n'));
 assert.equal(summary.passed,2);assert.equal(summary.failed,1);assert.equal(summary.blocked,1);assert.equal(summary.missing.length,16);
 assert.deepEqual(summary.successfulFirstTurnMs,{count:2,p50:10,p95:20,max:20});
});
test('missing or duplicated cases cannot silently count as full live coverage',()=>{
 const summary=summarizeLiveBenchmark([row('BA-01','original','passed',10),row('BA-01','original','passed',20)].join('\n'));
 assert.equal(summary.missing.length,19);assert.deepEqual(summary.duplicates,['BA-01 original']);
 assert.equal(summary.providerCalls,0);
});
