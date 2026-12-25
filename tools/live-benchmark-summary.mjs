// Aggregate metadata only. Successful cases and blocked/failed cases must
// never share a completion or latency denominator.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const quantiles=values=>{
 const sorted=values.filter(v=>typeof v==='number'&&Number.isFinite(v)).sort((a,b)=>a-b);
 const at=q=>sorted[Math.max(0,Math.ceil(sorted.length*q)-1)]??null;
 return {count:sorted.length,p50:at(.5),p95:at(.95),max:at(1)};
};
export function summarizeLiveBenchmark(log,publicScope=false){
 const rows=[],probes=[];
 for(const match of log.matchAll(/LIVE_SITE_PROBE (\{[^\r\n]+\})/g)){try{probes.push(JSON.parse(match[1]))}catch{}}
 for(const match of log.matchAll(/LIVE_BENCHMARK_SAMPLE (\{[^\r\n]+\})/g)){
  try{const row=JSON.parse(match[1]);if(/^BA-\d{2}$/.test(row.caseId)&&['original','alternate'].includes(row.variant)&&['passed','blocked','failed'].includes(row.status))rows.push(row)}catch{}
 }
 const expected=['original','alternate'].flatMap(variant=>Array.from({length:10},(_,i)=>'BA-'+String(i+1).padStart(2,'0')+' '+variant));
 if(publicScope){for(let i=expected.length-1;i>=0;i--)if(/^BA-0[67] /.test(expected[i]))expected.splice(i,1)}
 const keys=rows.map(r=>r.caseId+' '+r.variant);
 const passed=rows.filter(r=>r.status==='passed');
 const provider=rows.flatMap(r=>r.providerMeasurements??[]);
 return {mode:rows[0]?.mode??'unknown',expected:expected.length,observed:rows.length,passed:passed.length,
  failed:rows.filter(r=>r.status==='failed').length,blocked:rows.filter(r=>r.status==='blocked').length,
  missing:expected.filter(x=>!keys.includes(x)),duplicates:keys.filter((x,i)=>keys.indexOf(x)!==i),
  successfulFirstTurnMs:quantiles(passed.map(r=>r.firstTurnMs)),successfulFollowupMs:quantiles(passed.map(r=>r.followupMs)),
  firstTextMs:quantiles(passed.map(r=>r.firstTextMs)),providerAttemptMs:quantiles(provider.map(r=>r.ms)),
  providerFirstTextMs:quantiles(provider.map(r=>r.firstTextMs)),
  providerCalls:provider.length,inputTokens:provider.reduce((sum,r)=>sum+(r.inputTokens??0),0),
  outputTokens:provider.reduce((sum,r)=>sum+(r.outputTokens??0),0),
  requestsWithTokenUsage:provider.filter(r=>r.inputTokens!==undefined&&r.outputTokens!==undefined).length,
  requestBytes:provider.reduce((sum,r)=>sum+(r.requestBytes??0),0),
  probes,cases:rows.map(({providerMeasurements,...r})=>r)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const summary=summarizeLiveBenchmark(readFileSync(process.argv[2],'utf8'),process.env.LIVE_BENCHMARK_PUBLIC_SCOPE==='1');
 console.log(JSON.stringify(summary,null,2));
 if(summary.missing.length||summary.duplicates.length||summary.passed!==summary.expected)process.exitCode=1;
}
