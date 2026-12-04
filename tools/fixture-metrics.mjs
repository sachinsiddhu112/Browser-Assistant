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
 'muteChangesVerified','zoomChangesVerified'];
const validCount=value=>Number.isSafeInteger(value)&&value>=0;

function commandSamples(run,legacyId){
 if(run?.status!=='passed'||!Array.isArray(run.attachments))return [];
 const samples=new Map(),duplicates=new Set();
 if(legacyId){
  const legacy=legacyCommandSample(run);
  if(legacy)samples.set(legacyId,legacy);
 }
 for(const entry of run.attachments){
  if(entry?.name!==scopedAttachmentName)continue;
  const parsed=attachmentObject(entry);
  if(typeof parsed?.id!=='string'||!benchmarkId.test(parsed.id)||!commandOutcomes.includes(parsed.outcome)||
    !validCount(parsed.taskResultMs)||!scopedCounts.every(key=>parsed[key]===undefined||validCount(parsed[key])))continue;
  if(samples.has(parsed.id)){duplicates.add(parsed.id);continue}
  samples.set(parsed.id,{outcome:parsed.outcome,taskResultMs:parsed.taskResultMs,
   ...Object.fromEntries(scopedCounts.map(key=>[key,parsed[key]??null]))});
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

export function fixtureMetrics(report,commit){
 if(!/^[a-f0-9]{40}$/i.test(commit??'')||!Array.isArray(report?.suites))
  throw Error('Provide a Playwright JSON report and the exact 40-character tested commit.');
 const overall=Object.fromEntries(outcomes.map(status=>[status,0]));
 const cases=new Map(),durations=[],measuredCommands=new Map(),measuredSafetyPaths=new Map();
 let unknown=0,attempts=0;
 function walk(suite){
  for(const spec of suite.specs??[]){
   const id=/\bBA-(?:0[1-9]|[1-4][0-9]|50)\b/.exec(spec.title)?.[0];
   for(const test of spec.tests??[]){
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
    for(const run of runs)for(const [sampleId,sample] of commandSamples(run,id)){
     const samples=measuredCommands.get(sampleId)??[];
     samples.push(sample);measuredCommands.set(sampleId,samples);
    }
    for(const run of runs)for(const [path,sample] of safetySamples(run)){
     const samples=measuredSafetyPaths.get(path)??[];
     samples.push(sample);measuredSafetyPaths.set(path,samples);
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
  // Playwright pass/fail cannot establish the browser task outcome or its counters.
  taskOutcomes:null,wrongTargets:null,unauthorizedEffects:null,duplicateEffects:null,modelCalls:null,
  contextBytes:null,dispatchAttempts:null,selectiveRecoveries:null,
 };
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 try{
  const [, , path, commit]=process.argv;
  const report=JSON.parse(readFileSync(path,'utf8'));
  process.stdout.write(JSON.stringify(fixtureMetrics(report,commit),null,2)+'\n');
 }catch(error){process.stderr.write('Unable to summarize the fixture report: '+error.message+'\n');process.exitCode=1}
}
