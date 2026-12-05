import {objectiveClauseMask,objectiveQuoteEnds} from '@browser-assistant/shared';
import type {OutcomeCheck} from './outcomes';

export type ResponseCriteria={kind:'literal';expected:string}|{kind:'length';limit:number;exclusive:boolean;counting?:'x_weighted'};
export type ResponseMetrics={literalMatches?:boolean;asciiLength?:number;xWeightedLength?:number};

function literal(raw:string){
 const end=objectiveQuoteEnds[raw[0]];
 const value=end&&raw.endsWith(end)?raw.slice(1,-1):undefined;
 if(!value||value.length>120||/[\u0000-\u001f<>]/.test(value)||value.trim()!==value||value.includes(end)||
    objectiveClauseMask(raw)!=='\u0000'.repeat(raw.length))return;
 return value;
}
const goalLiteral=/^open chatgpt in (?:a new|this|the current) tab, type a prompt asking it to reply with exactly the text (.+?) and nothing else, submit it, and verify that a response is generated\.?$/i;
const promptLiteral=/^reply with exactly the text (.+?) and nothing else\.?$/i;
const goalPrompt=/^open chatgpt in (?:a new|this|the current) tab, type a prompt asking it to (.+?), submit it, and verify that a response is generated\.?$/i;
function wholeLengthInstruction(text:string){
 const clean=text.trim().replace(/[.!?]+$/,'').replace(/\s+/g,' ').toLowerCase();
 // A limit on one single requested output. Reject wording that could refer
 // to a title, subpart, alternative, or companion output instead.
 if(/\b(?:and|or|not|instead|unless|except|either|at least|with|containing|including)\b/.test(clean))return;
 const match=/^(?:write|draft|compose) (?:a|one) (?:[a-z]+ ){0,5}(?:post|message|headline|caption)(?: (?:for|about) [a-z0-9 -]{1,48})? (under|fewer than|less than|at most|no more than|up to) ([1-9]\d{0,3}) characters?$/.exec(clean);
 if(!match)return;
 return {text:clean,limit:Number(match[2]),exclusive:/^(?:under|fewer than|less than)$/.test(match[1])};
}

/** The original task and reviewed prompt must independently carry the
 * same condition. A planner-invented criterion can never verify a response. */
export function responseCriteria(goal:string,approvedPrompt:string):ResponseCriteria|undefined{
 const a=goalLiteral.exec(goal.trim()),b=promptLiteral.exec(approvedPrompt.trim());
 if(a&&b){const expected=literal(a[1]);if(expected&&expected===literal(b[1]))return {kind:'literal',expected}}
 const first=wholeLengthInstruction(goalPrompt.exec(goal.trim())?.[1]??goal),second=wholeLengthInstruction(approvedPrompt);
 if(first&&second&&first.text===second.text)return {kind:'length',limit:first.limit,exclusive:first.exclusive,
  ...(/\bpost for (?:x|twitter) (?:under|fewer|less|at most|no more|up to)\b/.test(first.text)?{counting:'x_weighted' as const}:{})};
}

export function evaluateResponseCriteria(criteria:ResponseCriteria|undefined,metrics:ResponseMetrics|undefined):OutcomeCheck{
 if(criteria?.kind==='literal'&&typeof metrics?.literalMatches==='boolean')return metrics.literalMatches?
  {status:'verified',message:'The new response exactly matches the requested text.'}:
  {status:'failed',message:'The new response did not exactly match the requested text. Nothing was sent again.'};
 if(criteria?.kind==='length'){
  const weighted=criteria.counting==='x_weighted';
  const actual=weighted?metrics?.xWeightedLength:metrics?.asciiLength;
  if(typeof actual==='number'&&Number.isSafeInteger(actual)&&actual>0){
   const unit=weighted?'X-weighted':'plain-text ASCII';
   const limit=(criteria.exclusive?'fewer than ':'at most ')+criteria.limit+' characters';
   if(actual>criteria.limit||criteria.exclusive&&actual===criteria.limit)return {status:'failed',
    message:'I counted '+actual+' '+unit+' characters. The request required '+limit+'. Nothing was sent again.'};
   return {status:'review',message:'I counted '+actual+' '+unit+' characters in the response and verified the length limit ('+limit+'). Review the wording and any remaining requirements in the destination tab.'};
  }
 }
 return {status:'review',message:criteria?
  'I couldn’t reliably verify the requested response constraint. Review the response in the destination tab.':
  'Review the response in the destination tab.'};
}


/** A content-measurement failure is never a failed generation observation.
 * The caller also checks tab, submitted turn, lifecycle and document identity. */
export async function captureStableResponseMetrics(
 capture:()=>Promise<{responseTurnKey?:string;metrics?:ResponseMetrics}|undefined>,signal:AbortSignal,
):Promise<ResponseMetrics|undefined>{
 try{
  signal.throwIfAborted();
  const first=await capture();
  signal.throwIfAborted();
  if(!first?.responseTurnKey||!first.metrics)return;
  const second=await capture();
  signal.throwIfAborted();
  if(second?.responseTurnKey===first.responseTurnKey&&
   JSON.stringify(second.metrics)===JSON.stringify(first.metrics))return first.metrics;
 }catch{signal.throwIfAborted()}
}
