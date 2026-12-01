import {parseAgentDecision,type AgentContext} from '@browser-assistant/shared';
import {assertOriginAllowed} from '../blocked-origins';
import {maskCloudText} from '../cloud-client';
import {PLANNER_ORIGIN} from '../cloud-config';
import {InvalidAgentDecision} from './runtime';

export async function decideWithCloud(context:AgentContext,signal:AbortSignal){
 await assertOriginAllowed(PLANNER_ORIGIN);
 signal.throwIfAborted();
 // No DOM text, label, URL, draft, previous chat, or private page data leaves this adapter.
 const payload={mode:'agent',siteResolution:1,goal:maskCloudText(context.goal),
  observation:{id:context.observation.id,canSend:context.observation.canSend===true,elements:context.observation.elements.map(({id,kind,purpose})=>({id,kind,purpose:purpose??null})),
   ...(context.observation.items?.length?{items:context.observation.items.map(({id,kind,position,groupId,collection})=>({id,kind,position,groupId,collection}))}:{}),
   ...(context.observation.resolvedItem?{resolvedItem:context.observation.resolvedItem}:{})},
  draftPending:context.draftPending===true,candidates:context.candidates.map(({id})=>({id})),history:context.history.map(({kind,status})=>({kind,status}))};
 const response=await fetch(PLANNER_ORIGIN+'/planner/next',{method:'POST',headers:{'Content-Type':'application/json'},
  cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal,body:JSON.stringify(payload)});
 if(response.status===429)throw new Error('The cloud planner request limit was reached.');
 if(response.status===400||response.status===404)throw new Error('The backend does not support the current browser agent yet. Update the backend or use Chrome’s on-device AI.');
 if(!response.ok)throw new Error('The cloud planner did not return a usable next action.');
 try{return parseAgentDecision(await response.json())}
 catch{throw new InvalidAgentDecision('Invalid cloud agent decision.')}
}
