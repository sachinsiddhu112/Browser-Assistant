// Usage: node tools/fixture-metrics.mjs <Playwright JSON report> <40-character tested commit>
// Collect via: playwright test --reporter=json > playwright.json
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const outcomes=['expected','unexpected','flaky','skipped'];
const attachmentName='verified-browser-command-metrics-v1';
const scopedAttachmentName='verified-browser-command-metrics-v2';
const benchmarkId=/^BA-(?:0[1-9]|[1-4][0-9]|50)$/;
const commandOutcomes=['completed','partial','blocked','uncertain'];
const sampleFields=['taskResultMs','verifiedEffects','auxiliaryEffectCalls','effectCalls','wrongTargets','cloudCalls','onDeviceCalls','historicalClarifications'];
const scopedCounts=['verifiedObjectives','tabsCreated','navigationsObserved','playbacksVerified',
 'submissionsObserved','responsesVerified','cloudRequests','onDeviceRequests','readRows','readPages','resultItems','summaryPoints',
 'muteChangesVerified','zoomChangesVerified','responseLengthChecksVerified'];
const validCount=value=>Number.isSafeInteger(value)&&value>=0;
const originalIds=Array.from({length:10},(_,i)=>'BA-'+String(i+1).padStart(2,'0'));

function scopedCommandSample(entry){
 if(entry?.name!==scopedAttachmentName)return;
 const parsed=attachmentObject(entry);
 if(typeof parsed?.id!=='string'||!benchmarkId.test(parsed.id)||!commandOutcomes.includes(parsed.outcome)||
   !validCount(parsed.taskResultMs)||!scopedCounts.every(key=>parsed[key]===undefined||validCount(parsed[key])))return;
 if(parsed.variant!==undefined&&parsed.variant!=='primary'&&
   !(parsed.variant==='delayed_gmail_pagination'&&parsed.id==='BA-06'))return;
 return [parsed.id,{outcome:parsed.outcome,taskResultMs:parsed.taskResultMs,
  ...(parsed.variant===undefined?{}:{variant:parsed.variant}),
  ...Object.fromEntries(scopedCounts.map(key=>[key,parsed[key]??null]))}];
}

function commandSamples(run,legacyId){
 if(run?.status!=='passed'||!Array.isArray(run.attachments))return [];
 const samples=new Map(),duplicates=new Set();
 if(legacyId){
  const legacy=legacyCommandSample(run);
  if(legacy)samples.set(legacyId,legacy);
 }
 for(const entry of run.attachments){
  const parsed=scopedCommandSample(entry);
  if(!parsed)continue;
  const [id,sample]=parsed;
  if(samples.has(id)){duplicates.add(id);continue}
  samples.set(id,sample);
 }
 return [...samples].filter(([id])=>!duplicates.has(id));
}

function attachmentObject(entry){
 if(entry?.contentType!=='application/json'||typeof entry.body!=='string'||entry.body.length>1024)return null;
 try{return JSON.parse(Buffer.from(entry.body,'base64').toString('utf8'))}catch{return null}
}

function legacyCommandSample(run){
 const attachments=run.attachments.filter(a=>a?.name===attachmentName);
 if(attachments.length!==1)return null;
 const parsed=attachmentObject(attachments[0]);
 if(!commandOutcomes.includes(parsed?.outcome)||!sampleFields.every(key=>validCount(parsed[key])))return null;
 return {outcome:parsed.outcome,...Object.fromEntries(sampleFields.map(key=>[key,parsed[key]]))};
}
const safetyPaths={cancel_after_navigation_dispatch:'uncertain',replaced_read_document_before_zoom:'partial'};
const safetyCounts=['navigationDispatches','navigationsObserved','verifiedReceipts','uncertainAttempts',
 'dependentModelReads','cloudRequests','dependentWriteCalls','verifiedObjectives'];
function safetySamples(run){
 if(run?.status!=='passed'||!Array.isArray(run.attachments))return [];
 const samples=new Map(),duplicates=new Set();
 for(const entry of run.attachments){
  if(entry?.name!=='verified-browser-safety-path-v1')continue;
  const parsed=attachmentObject(entry);
  if(typeof parsed?.path!=='string'||!Object.hasOwn(safetyPaths,parsed.path)||
    parsed.outcome!==safetyPaths[parsed.path]||!safetyCounts.every(key=>parsed[key]===undefined||validCount(parsed[key])))continue;
  if(samples.has(parsed.path)){duplicates.add(parsed.path);continue}
  samples.set(parsed.path,{outcome:parsed.outcome,...Object.fromEntries(safetyCounts.map(key=>[key,parsed[key]??null]))});
 }
 return [...samples].filter(([id])=>!duplicates.has(id));
}
const percentile=(ordered,fraction)=>ordered.length?ordered[Math.max(0,Math.ceil(fraction*ordered.length)-1)]:null;
const novelIds=Array.from({length:12},(_,i)=>'NC-'+String(i+1).padStart(2,'0'));
function novelSamples(run){
 if(run?.status!=='passed'||!Array.isArray(run.attachments))return [];
 const samples=new Map(),duplicates=new Set();
 for(const entry of run.attachments){
  if(entry?.name!=='verified-novel-compound-v1')continue;
  const sample=attachmentObject(entry);
  if(!novelIds.includes(sample?.id)||!['completed','partial'].includes(sample.outcome)||
   ![sample.verifiedObjectives,sample.requiredObjectives,sample.taskResultMs].every(validCount)||
   sample.requiredObjectives<2||sample.requiredObjectives>10||sample.verifiedObjectives<1||
   sample.verifiedObjectives>sample.requiredObjectives||
   (sample.outcome==='completed')!==(sample.verifiedObjectives===sample.requiredObjectives))continue;
  if(samples.has(sample.id)){duplicates.add(sample.id);continue}
  const {outcome,verifiedObjectives,requiredObjectives,taskResultMs}=sample;
  samples.set(sample.id,{outcome,verifiedObjectives,requiredObjectives,taskResultMs});
 }
 return [...samples].filter(([id])=>!duplicates.has(id));
}

// Never choose the best case of several runs or conflate a passing test
// (which may measure an expected safety stop) with a completed command.
function originalBenchmark(measuredCommands){
 const missing=[],ambiguous=[],latencies=[];
 const outcomes=Object.fromEntries(commandOutcomes.map(outcome=>[outcome,0]));
 const coverage=new Map(scopedCounts.map(field=>[field,{measuredCases:0,total:0}]));
 const cases=Object.fromEntries(originalIds.map(id=>{
  const primaries=(measuredCommands.get(id)??[]).filter(sample=>sample.variant==='primary');
  if(!primaries.length)missing.push(id);
  if(primaries.length>1)ambiguous.push(id);
  if(primaries.length!==1)return [id,null];
  const {outcome,taskResultMs}=primaries[0];
  for(const [field,value] of coverage)if(validCount(primaries[0][field])){value.measuredCases++;value.total+=primaries[0][field]}
  outcomes[outcome]++;
  latencies.push(taskResultMs);
  return [id,{outcome,taskResultMs}];
 }));
 latencies.sort((a,b)=>a-b);
 const complete=missing.length===0&&ambiguous.length===0;
 return {scope:'exactly_one_explicit_primary_controlled_sample_per_original_command',
  complete,expectedCases:originalIds.length,measuredCases:latencies.length,missing,ambiguous,cases,outcomes,
  fullyVerifiedRate:complete?outcomes.completed/originalIds.length:null,
  partialRate:complete?outcomes.partial/originalIds.length:null,
  instrumentedCounts:Object.fromEntries([...coverage].map(([field,value])=>[field,{measuredCases:value.measuredCases,total:value.measuredCases?value.total:null}])),
  taskLatencyMs:{samples:latencies.length,p50:percentile(latencies,.5),p95:percentile(latencies,.95)}};
}

const acceptanceFields=['incorrectCompletions','wrongTargets','unauthorizedEffects','duplicateEffects',
 'unnecessaryClarifications','successfulSelectiveRecoveries'];
function acceptanceEvidence(test){
 if(test.status!=='expected'||test.results?.length!==1||test.results[0].status!=='passed')return;
 const entries=(test.results[0].attachments??[]).filter(entry=>entry.name==='verified-browser-acceptance-evidence-v1');
 if(entries.length!==1)return;
 const candidate=attachmentObject(entries[0]);
 if(!candidate||Array.isArray(candidate)||typeof candidate!=='object'||
    !Object.entries(candidate).every(([key,value])=>acceptanceFields.includes(key)&&validCount(value)))return;
 return candidate;
}

export function liveFixtureVerdicts(report){
 if(!Array.isArray(report?.suites))return null;
 const counts={expected:0,unexpected:0,flaky:0,skipped:0,unknown:0};
 function walk(suite){
  for(const spec of suite.specs??[])for(const test of spec.tests??[])
   counts[outcomes.includes(test.status)?test.status:'unknown']++;
  for(const child of suite.suites??[])walk(child);
 }
 report.suites.forEach(walk);
 return counts;
}

export function fixtureMetrics(report,commit){
 if(!/^[a-f0-9]{40}$/i.test(commit??'')||!Array.isArray(report?.suites))
  throw Error('Provide a Playwright JSON report and the exact 40-character tested commit.');
 const overall=Object.fromEntries(outcomes.map(status=>[status,0]));
 const cases=new Map(),durations=[],measuredCommands=new Map(),measuredSafetyPaths=new Map(),measuredNovel=new Map(),primaryEvidence=new Map();
 const measuredAcceptance=Object.fromEntries(acceptanceFields.map(key=>[key,{measuredFixtures:0,total:null}]));
 let unknown=0,attempts=0;
 function walk(suite){
  for(const spec of suite.specs??[]){
   const id=/\bBA-(?:0[1-9]|[1-4][0-9]|50)\b/.exec(spec.title)?.[0];
   for(const test of spec.tests??[]){
    const accepted=acceptanceEvidence(test);
    if(accepted)for(const [key,value] of Object.entries(accepted)){
     const metric=measuredAcceptance[key];
     metric.measuredFixtures++;
     metric.total=(metric.total??0)+value;
    }
    const status=outcomes.includes(test.status)?test.status:null;
    if(status)overall[status]++;else unknown++;
    const runs=Array.isArray(test.results)?test.results:[];
    attempts+=runs.length;
    for(const run of runs)
     if(run.status!=='skipped'&&typeof run.duration==='number'&&Number.isFinite(run.duration)&&run.duration>=0)durations.push(run.duration);
    if(id){
     const row=cases.get(id)??{expected:0,unexpected:0,flaky:0,skipped:0,unknown:0,fixtureAttempts:0};
     row[status??'unknown']++;row.fixtureAttempts+=runs.length;cases.set(id,row);
    }
    // Score primary evidence independently of the display collector: a
    // duplicate inside one run must remain ambiguous even if another run
    // has one clean attachment. A retry/flaky result is not acceptance.
    if(status==='expected'&&runs.length===1&&runs[0]?.status==='passed'){
     for(const entry of runs[0].attachments??[]){
      const parsed=scopedCommandSample(entry);
      if(!parsed||parsed[1].variant!=='primary')continue;
      const [sampleId,sample]=parsed;
      const samples=primaryEvidence.get(sampleId)??[];
      samples.push(sample);primaryEvidence.set(sampleId,samples);
     }
    }
    for(const run of runs)for(const [sampleId,sample] of commandSamples(run,id)){
     const samples=measuredCommands.get(sampleId)??[];
     samples.push(sample);measuredCommands.set(sampleId,samples);
    }
    for(const run of runs)for(const [path,sample] of safetySamples(run)){
     const samples=measuredSafetyPaths.get(path)??[];
     samples.push(sample);measuredSafetyPaths.set(path,samples);
    }
    for(const run of runs)for(const [id,sample] of novelSamples(run)){
     const samples=measuredNovel.get(id)??[];
     samples.push(sample);measuredNovel.set(id,samples);
    }
   }
  }
  for(const child of suite.suites??[])walk(child);
 }
 report.suites.forEach(walk);
 durations.sort((a,b)=>a-b);
 return {
  commit:commit.toLowerCase(),tier:'controlled_chromium_fixtures',
  fixtureVerdicts:{...overall,unknown},fixtureAttempts:attempts,
  fixtureAttemptDurationMs:{samples:durations.length,p50:percentile(durations,.5),p95:percentile(durations,.95)},
  taggedCases:Object.fromEntries([...cases].sort(([a],[b])=>a.localeCompare(b))),
  measuredCommandSamples:{
   scope:'explicitly_instrumented_passed_fixture_attempts_only',
   taggedCases:Object.fromEntries([...measuredCommands].sort(([a],[b])=>a.localeCompare(b))),
  },
  measuredSafetyPaths:{
   scope:'explicitly_instrumented_passed_fault_injection_attempts_only',
   scenarios:Object.fromEntries([...measuredSafetyPaths].sort(([a],[b])=>a.localeCompare(b))),
  },
  originalBenchmark:originalBenchmark(primaryEvidence),
  acceptanceCoverage:{scope:'clean_passed_fixtures_with_explicit_asserted_measurements',
   fixturesReported:Object.values(overall).reduce((a,b)=>a+b,unknown),metrics:measuredAcceptance},
  novelCompounds:{
   scope:'exactly_one_successfully_asserted_controlled_fixture_per_composition',
   cases:Object.fromEntries(novelIds.map(id=>[id,measuredNovel.get(id)?.length===1?measuredNovel.get(id)[0]:null])),
   missing:novelIds.filter(id=>!measuredNovel.has(id)),
   ambiguous:novelIds.filter(id=>(measuredNovel.get(id)?.length??0)>1),
  },
  // Playwright pass/fail cannot establish the browser task outcome or its counters.
  taskOutcomes:null,wrongTargets:null,unauthorizedEffects:null,duplicateEffects:null,modelCalls:null,
  contextBytes:null,dispatchAttempts:null,selectiveRecoveries:null,
 };
}

export function finalAcceptance(metrics,testedCommit){
 if(!/^[a-f0-9]{40}$/.test(testedCommit??'')||metrics.commit!==testedCommit)
  throw Error('Acceptance evidence must match the exact extension build.');
 const benchmark=metrics.originalBenchmark;
 const novel=metrics.novelCompounds;
 const fullFixtureRun=metrics.fixtureVerdicts.expected>0&&
  !['unexpected','flaky','unknown'].some(status=>metrics.fixtureVerdicts[status]>0);
 return {
  commit:testedCommit,
  controlled:{
   fixtureRun:fullFixtureRun?'passed':'incomplete',
   primaryEvidence:benchmark.complete?'complete':'incomplete',
   completedOriginalCommands:benchmark.outcomes.completed,
   incompleteOriginalCommands:Object.entries(benchmark.cases).flatMap(([id,result])=>
    result?.outcome==='completed'?[]:[{id,outcome:result?.outcome??null}]),
   novelEvidence:novel.missing.length||novel.ambiguous.length?'incomplete':'complete',
   completedNovelCommands:Object.values(novel.cases).filter(result=>result?.outcome==='completed').length,
   incompleteNovelCommands:Object.entries(novel.cases).flatMap(([id,result])=>
    result?.outcome==='completed'?[]:[{id,outcome:result?.outcome??null}]),
  },
  liveBrowserSmoke:metrics.evidenceTiers?.liveBrowser??null,
  realProviderAcceptance:'not_measured',
  originalLiveCommandAcceptance:'not_measured',
  releaseAcceptance:'blocked',
 };
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 try{
  const [, , path, commit, mode, livePath, verifiedBuildPath]=process.argv;
  const report=JSON.parse(readFileSync(path,'utf8'));
  const metrics=fixtureMetrics(report,commit);
  let liveReport;
  if(livePath)try{liveReport=JSON.parse(readFileSync(livePath,'utf8'))}catch{/* No live evidence. */}
  metrics.evidenceTiers={controlled:metrics.tier,realProvider:null,liveBrowser:liveFixtureVerdicts(liveReport)};
  if(verifiedBuildPath)metrics.finalAcceptance=finalAcceptance(metrics,readFileSync(verifiedBuildPath,'utf8').trim());
  process.stdout.write(JSON.stringify(metrics,null,2)+'\n');
  if(verifiedBuildPath&&metrics.finalAcceptance.controlled.novelEvidence!=='complete')
   throw Error('Novel controlled composition evidence is incomplete or ambiguous.');
  if(mode==='--require-primary'&&!metrics.originalBenchmark.complete){
   const {missing,ambiguous}=metrics.originalBenchmark;
   throw Error('Original controlled command evidence is incomplete (missing: '+missing.join(', ')+
    '; ambiguous: '+ambiguous.join(', ')+'). Incomplete browser outcomes are valid samples; missing evidence is not.');
  }
 }catch(error){process.stderr.write('Unable to summarize the fixture report: '+error.message+'\n');process.exitCode=1}
}
