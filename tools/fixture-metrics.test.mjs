import {test} from 'node:test';
import assert from 'node:assert/strict';
import {finalAcceptance,fixtureMetrics} from './fixture-metrics.mjs';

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

test('accepts separately asserted command samples within one successful fixture and preserves unknowns',()=>{
 const attachment=(id,data={})=>({
  name:'verified-browser-command-metrics-v2',contentType:'application/json',
  body:Buffer.from(JSON.stringify({id,outcome:'partial',taskResultMs:55,...data})).toString('base64'),
 });
 const report={suites:[{specs:[{title:'combined browser workflow',tests:[{status:'expected',results:[{status:'passed',attachments:[
  attachment('BA-06',{tabsCreated:1,cloudRequests:0,privateBody:'DO-NOT-EXPORT'}),
  attachment('BA-07',{responsesVerified:1,responseLengthChecksVerified:1}),
  attachment('BA-02',{tabsCreated:1}),attachment('BA-02',{tabsCreated:2}),
  attachment('BA-08',{tabsCreated:-1}),attachment('not-ba'),
 ]}]}]}]}]};
 const samples=fixtureMetrics(report,'c'.repeat(40)).measuredCommandSamples.taggedCases;
 assert.deepEqual(Object.keys(samples),['BA-06','BA-07']);
 assert.equal(samples['BA-06'][0].tabsCreated,1);
 assert.equal(samples['BA-06'][0].cloudRequests,0);
 assert.equal(samples['BA-06'][0].responsesVerified,null);
 assert.equal(samples['BA-07'][0].responsesVerified,1);
 assert.equal(samples['BA-07'][0].responseLengthChecksVerified,1);
 assert.equal(samples['BA-07'][0].submissionsObserved,null);
 assert.doesNotMatch(JSON.stringify(samples),/DO-NOT-EXPORT/);
});

test('reports measured fault injection separately from primary BA outcomes',()=>{
 const attach=(path,outcome,fields={})=>({name:'verified-browser-safety-path-v1',contentType:'application/json',
  body:Buffer.from(JSON.stringify({path,outcome,...fields})).toString('base64')});
 const valid=attach('cancel_after_navigation_dispatch','uncertain',{navigationDispatches:1,verifiedReceipts:0,uncertainAttempts:1,rawText:'KEEP-PRIVATE'});
 const report={suites:[{specs:[{title:'BA-06 or a separate fixture',tests:[{status:'expected',results:[
  {status:'failed',attachments:[attach('replaced_read_document_before_zoom','partial',{dependentWriteCalls:5})]},
  {status:'passed',attachments:[valid,attach('replaced_read_document_before_zoom','completed'),attach('__proto__','blocked')]},
 ]}]}]}]};
 const summary=fixtureMetrics(report,'d'.repeat(40));
 const scenarios=summary.measuredSafetyPaths.scenarios;
 assert.deepEqual(Object.keys(scenarios),['cancel_after_navigation_dispatch']);
 assert.equal(scenarios.cancel_after_navigation_dispatch[0].verifiedReceipts,0);
 assert.equal(scenarios.cancel_after_navigation_dispatch[0].dependentWriteCalls,null);
 assert.equal(scenarios.cancel_after_navigation_dispatch[0].outcome,'uncertain');
 assert.deepEqual(summary.measuredCommandSamples.taggedCases,{});
 assert.doesNotMatch(JSON.stringify(summary),/KEEP-PRIVATE/);
});

test('scores exactly ten explicit primary cases without promoting successful variants or uncertain outcomes',()=>{
 const attach=(id,outcome,variant='primary',counts={})=>({
  name:'verified-browser-command-metrics-v2',contentType:'application/json',
  body:Buffer.from(JSON.stringify({id,outcome,variant,taskResultMs:40,...counts})).toString('base64'),
 });
 const ids=Array.from({length:10},(_,i)=>'BA-'+String(i+1).padStart(2,'0'));
 const row=(...attachments)=>({title:'browser task',tests:[{status:'expected',results:[{status:'passed',attachments}]}]});
 const cases=ids.map(id=>row(attach(id,id==='BA-06'?'uncertain':id==='BA-07'?'partial':'completed','primary',
  id==='BA-07'?{responseLengthChecksVerified:1}:id==='BA-01'?{cloudRequests:0}:{})));
 cases.push(row(attach('BA-06','completed','delayed_gmail_pagination',{readPages:2})));
 cases.push(row(attach('BA-07','completed','not_a_valid_variant')));
 const report={suites:[{specs:cases}]};
 const exact=fixtureMetrics(report,'e'.repeat(40));
 assert.deepEqual(exact.originalBenchmark.outcomes,{completed:8,partial:1,blocked:0,uncertain:1});
 assert.deepEqual(exact.originalBenchmark.cases['BA-06'],{outcome:'uncertain',taskResultMs:40});
 assert.equal(exact.originalBenchmark.fullyVerifiedRate,.8);
 assert.equal(exact.originalBenchmark.partialRate,.1);
 assert.equal(exact.originalBenchmark.complete,true);
 assert.deepEqual(exact.originalBenchmark.instrumentedCounts.responseLengthChecksVerified,{measuredCases:1,total:1});
 assert.deepEqual(exact.originalBenchmark.instrumentedCounts.cloudRequests,{measuredCases:1,total:0});
 assert.deepEqual(exact.originalBenchmark.instrumentedCounts.readPages,{measuredCases:0,total:null});
 assert.equal(exact.measuredCommandSamples.taggedCases['BA-06'].length,2);
 assert.equal(exact.taskOutcomes,null);

 cases.splice(0,1);
 cases.push(row(attach('BA-02','uncertain')));
 const incomplete=fixtureMetrics(report,'e'.repeat(40)).originalBenchmark;
 assert.deepEqual(incomplete.missing,['BA-01']);
 assert.deepEqual(incomplete.ambiguous,['BA-02']);
 assert.equal(incomplete.measuredCases,8);
 assert.equal(incomplete.fullyVerifiedRate,null);
 assert.equal(incomplete.complete,false);
});

test('measures novel controlled composition separately and refuses false completion and duplicate evidence',()=>{
 const attach=(id,outcome,verifiedObjectives,requiredObjectives)=>({
  name:'verified-novel-compound-v1',contentType:'application/json',
  body:Buffer.from(JSON.stringify({id,outcome,verifiedObjectives,requiredObjectives,taskResultMs:55,
   linkedEvidence:'NOT-FOR-EXPORT'})).toString('base64'),
 });
 const row=(status,...attachments)=>({
  title:'any fixture name',tests:[{status:'expected',results:[{status,attachments}]}],
 });
 const tests=[
  row('passed',attach('NC-01','completed',2,2)),
  row('passed',attach('NC-02','partial',2,3)),
  row('passed',attach('NC-03','completed',1,3)),
  row('failed',attach('NC-04','completed',2,2)),
  row('passed',attach('NC-05','completed',2,2)),
  row('passed',attach('NC-05','partial',2,3)),
 ];
 const report=fixtureMetrics({suites:[{specs:tests}]},'f'.repeat(40));
 const novel=report.novelCompounds;
 assert.deepEqual(novel.cases['NC-01'],{outcome:'completed',verifiedObjectives:2,requiredObjectives:2,taskResultMs:55});
 assert.equal(novel.cases['NC-02'].outcome,'partial');
 assert.equal(novel.cases['NC-03'],null);
 assert.equal(novel.cases['NC-05'],null);
 assert.deepEqual(novel.ambiguous,['NC-05']);
 assert.ok(novel.missing.includes('NC-04'));
 assert.equal(report.originalBenchmark.measuredCases,0);
 assert.doesNotMatch(JSON.stringify(report),/NOT-FOR-EXPORT/);
});

test('preserves duplicate primary evidence across runs and excludes flaky or unexpected primary outcomes',()=>{
 const attach=id=>({name:'verified-browser-command-metrics-v2',contentType:'application/json',
  body:Buffer.from(JSON.stringify({id,outcome:'completed',variant:'primary',taskResultMs:40})).toString('base64')});
 const row=(status,results)=>({title:'command',tests:[{status,results}]});
 const pass=(...ids)=>({status:'passed',attachments:ids.map(attach)});
 const report={suites:[{specs:[
  row('expected',[pass('BA-01','BA-01')]),
  row('expected',[pass('BA-01')]),
  row('flaky',[{status:'failed'},pass('BA-02')]),
  row('unexpected',[pass('BA-03')]),
  row('expected',[pass('BA-04')]),
 ]}]};
 const result=fixtureMetrics(report,'a'.repeat(40)).originalBenchmark;
 assert.deepEqual(result.ambiguous,['BA-01']);
 assert.ok(result.missing.includes('BA-02'));
 assert.ok(result.missing.includes('BA-03'));
 assert.equal(result.cases['BA-04'].outcome,'completed');
 assert.equal(result.measuredCases,1);
 assert.equal(result.fullyVerifiedRate,null);
});

test('reports measured acceptance coverage without assigning zero to uninstrumented metrics',()=>{
 const attach=(body)=>({name:'verified-browser-acceptance-evidence-v1',contentType:'application/json',
  body:Buffer.from(JSON.stringify(body)).toString('base64')});
 const pass=(attachments)=>({status:'passed',attachments});
 const fixtures=[
  {status:'expected',results:[pass([attach({wrongTargets:0,successfulSelectiveRecoveries:1})])]},
  {status:'expected',results:[pass([attach({wrongTargets:0,rawPage:'must not leave the fixture'})])]},
  {status:'flaky',results:[{status:'failed'},pass([attach({duplicateEffects:0})])]},
  {status:'expected',results:[pass([attach({wrongTargets:0}),attach({wrongTargets:0})])]},
 ];
 const output=fixtureMetrics({suites:[{specs:[{title:'Coverage',tests:fixtures}]}]},'a'.repeat(40));
 assert.equal(output.acceptanceCoverage.fixturesReported,4);
 assert.deepEqual(output.acceptanceCoverage.metrics.wrongTargets,{measuredFixtures:1,total:0});
 assert.deepEqual(output.acceptanceCoverage.metrics.successfulSelectiveRecoveries,{measuredFixtures:1,total:1});
 assert.deepEqual(output.acceptanceCoverage.metrics.duplicateEffects,{measuredFixtures:0,total:null});
 assert.doesNotMatch(JSON.stringify(output),/must not leave/);
});


test('final acceptance requires matching build identity and preserves evidence-tier gaps',()=>{
 const commit='a'.repeat(40);
 const metrics=fixtureMetrics({suites:[{specs:[{title:'Fixture',tests:[{status:'expected',results:[{status:'passed'}]}]}]}]},commit);
 assert.throws(()=>finalAcceptance(metrics,'b'.repeat(40)),/exact extension build/);
 const acceptance=finalAcceptance(metrics,commit);
 assert.equal(acceptance.controlled.fixtureRun,'passed');
 assert.equal(acceptance.controlled.primaryEvidence,'incomplete');
 assert.equal(acceptance.controlled.incompleteOriginalCommands.length,10);
 assert.equal(acceptance.realProviderAcceptance,'not_measured');
 assert.equal(acceptance.originalLiveCommandAcceptance,'not_measured');
 assert.equal(acceptance.releaseAcceptance,'blocked');
});
