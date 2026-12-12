import {plannerHeaders} from './cloud-account';
import type {AdaptiveState} from './adaptive-plan';
import {parseGuidedDecision,type GuidedDecision,type GuidedSnapshot} from './guided-contract';
import {PLANNER_ORIGIN} from './cloud-config';
import {assertOriginAllowed} from './blocked-origins';
export function maskCloudText(value:string){
 return value
  .replace(/https?:\/\/\S+/gi,'[link]')
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email]')
  .replace(/(?:\+?\d[\d\s.-]{6,}\d)/g,'[number]')
  .replace(/\b(?:sk-[\w-]+|[\w-]{24,})\b/g,'[identifier]')
  .replace(/\b(?:password|token|secret|api\s*key|otp|pin)\s*[:=]\s*\S+/gi,'[redacted]');
}
export function cloudPayload(goal:string,snapshot:GuidedSnapshot,previous:GuidedDecision[],workingChat?:string){
 return {goal:maskCloudText(goal),...(workingChat?{workingChat}:{}),text:snapshot.text.slice(0,12).map(x=>maskCloudText(x).slice(0,160)),
  ...(snapshot.links?.length?{links:snapshot.links.map(x=>maskCloudText(x).slice(0,160))}:{}),
  canScrollUp:snapshot.canScrollUp,canScrollDown:snapshot.canScrollDown,
  previousDirections:previous.flatMap(e=>e.type==='scroll'?[e.direction]:[])};
}
export async function askCloud(input:ReturnType<typeof cloudPayload>,signal:AbortSignal,send:typeof fetch=fetch){
 const request=async(body:unknown)=>{await assertOriginAllowed(PLANNER_ORIGIN);signal.throwIfAborted();return send(PLANNER_ORIGIN+'/planner/next',{method:'POST',headers:await plannerHeaders(signal),
  cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',body:JSON.stringify(body),signal})};
 let response=await request(input);
 if(response.status===400&&input.workingChat){
  const {workingChat,...legacy}=input;
  response=await request(legacy);
 }
 if(!response.ok){
  if(response.status===401)throw new Error('Sign in to your Browser Assistant account to use cloud AI.');
  if(response.status===429){
   const error=await response.json().catch(()=>null) as {message?:unknown}|null;
   if(error?.message==='Per-IP limit reached (10 requests per minute)')throw new Error('This network reached 10 cloud requests in a minute. Try again shortly.');
   if(error?.message==='Public planner daily limit reached')throw new Error('The shared cloud limit is used up for today. Local commands still work.');
   throw new Error('Cloud planner is busy. Try again shortly; local commands still work.');
  }
  if(response.status===503)throw new Error('Public cloud is currently offline. Local commands still work.');
  throw new Error('Cloud planner could not complete a step.');
 }
 const body=await response.json() as {decision?:unknown};
 const raw=JSON.stringify(body.decision)??'';
 const decision=parseGuidedDecision(raw);
 if(decision.type==='draft'||decision.type==='expand')throw new Error('Cloud mode cannot draft or fill form fields.');
 return raw;
}

export class UnsafeCloudRoutingReply extends Error {}

// A separate mode on the same budgeted endpoint; no raw URLs.
export async function askCloudIntent(goal:string,sites:{origin:string}[],signal:AbortSignal,send:typeof fetch=fetch,workingChat?:string){
 const payload={mode:'intent',goal:maskCloudText(goal),sites:sites.map(site=>new URL(site.origin).hostname)};
 const request=async(body:unknown)=>{await assertOriginAllowed(PLANNER_ORIGIN);signal.throwIfAborted();return send(PLANNER_ORIGIN+'/planner/next',{method:'POST',headers:await plannerHeaders(signal),
  cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',body:JSON.stringify(body),signal})};
 let response=await request({...payload,...(workingChat?{workingChat}:{})});
 if(response.status===400&&workingChat)response=await request(payload);
 if(response.status===400)return undefined;
 if(response.status===502){
  const body=await response.json().catch(()=>null) as {message?:unknown}|null;
  if(body?.message==='Cloud model did not return a safe step'||body?.message==='Planner returned an unsupported intent')
   throw new UnsafeCloudRoutingReply('The cloud router returned an invalid reply. No browser action was taken.');
 }
 if(!response.ok)throw new Error(response.status===429?'The cloud request limit was reached. Try again shortly.':'Cloud command routing could not respond.');
 return (await response.json() as {decision?:unknown}).decision;
}

function sanitizeOrderedContext(context:string|undefined){
 if(!context)return undefined;
 try{
  const data=JSON.parse(context,(_key,value)=>typeof value==='string'?
   (/\b(?:password|passcode|secret|otp|api\s*key|token|fill|enter|type)\b/i.test(value)?'[sensitive command omitted]':maskCloudText(value)):value);
  const safe=JSON.stringify(data);
  return safe.length<=2400?safe:undefined;
 }catch{return undefined}
}
export class InvalidOrderedReply extends Error {}
export async function askOrderedCloud(goal:string,source:'typed'|'dictated',sites:{origin:string}[],signal:AbortSignal,workingChat?:string,send:typeof fetch=fetch,state?:AdaptiveState){
 await assertOriginAllowed(PLANNER_ORIGIN);
 signal.throwIfAborted();
 const context=sanitizeOrderedContext(workingChat);
 const response=await send(PLANNER_ORIGIN+'/planner/next',{method:'POST',headers:await plannerHeaders(signal),cache:'no-store',
  credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal,
  body:JSON.stringify({mode:'ordered',goal:maskCloudText(goal),source,sites:sites.map(site=>new URL(site.origin).hostname),...(context?{workingChat:context}:{}),...(state?{state}:{})})});
 if(response.status===400||response.status===404)throw new Error('The backend does not support ordered planning yet. Use on-device AI or update the backend.');
 if(response.status===429){
  const body=await response.json().catch(()=>null) as {message?:unknown}|null;
  throw new Error(body?.message==='Public planner daily limit reached'?'The shared cloud planning limit is used up for today.':
   'The cloud planner reached a request limit. Try again shortly.');
 }
 if(response.status===502){
  const problem=await response.json().catch(()=>null) as {message?:unknown}|null;
  if(problem?.message==='Cloud model did not return a safe step')throw new InvalidOrderedReply('The cloud planner returned an invalid operation.');
 }
 if(!response.ok)throw new Error('The cloud planner could not produce the next plan. No later steps ran.');
 return (await response.json() as {decision?:unknown}).decision;
}
