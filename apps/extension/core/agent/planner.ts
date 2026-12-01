import {parseAgentDecision,type AgentContext} from '@browser-assistant/shared';
import {assertOriginAllowed} from '../blocked-origins';
import {maskCloudText} from '../cloud-client';
import {PLANNER_ORIGIN} from '../cloud-config';
import {InvalidAgentDecision} from './runtime';

export async function decideWithCloud(context:AgentContext,signal:AbortSignal){
 await assertOriginAllowed(PLANNER_ORIGIN);
 signal.throwIfAborted();
 // No DOM text, label, URL, draft, previous chat, or private page data leaves this adapter.
 const payload={mode:'agent-preview',goal:maskCloudText(context.goal),
  observation:{id:context.observation.id,elements:context.observation.elements.map(({id,kind})=>({id,kind}))},
  candidates:context.candidates.map(({id})=>({id})),history:context.history.map(({kind,status})=>({kind,status}))};
 const response=await fetch(PLANNER_ORIGIN+'/planner/next',{method:'POST',headers:{'Content-Type':'application/json'},
  cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal,body:JSON.stringify(payload)});
 if(response.status===429)throw new Error('The cloud planner request limit was reached.');
 if(response.status===400||response.status===404)throw new Error('The backend does not support the dynamic agent preview yet. Use Chrome’s local AI or turn off the preview.');
 if(!response.ok)throw new Error('The cloud planner did not return a usable next action.');
 try{return parseAgentDecision(await response.json())}
 catch{throw new InvalidAgentDecision('Invalid cloud agent decision.')}
}
