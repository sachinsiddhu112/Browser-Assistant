import {PLANNER_ORIGIN} from './cloud-config';
import {assertOriginAllowed} from './blocked-origins';

const sessionKey='assistant.account.session';
const encode=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const opaque=/^[A-Za-z0-9_-]{43}$/;

async function token(){
 const stored=(await browser.storage.session?.get(sessionKey))?.[sessionKey];
 return typeof stored==='string'&&opaque.test(stored)?stored:undefined;
}

// One controller per submitted command. Never share identifiers across panel runs.
const taskKeys=new WeakMap<AbortSignal,string>();
export async function plannerHeaders(signal?:AbortSignal){
 if(signal&&!taskKeys.has(signal))taskKeys.set(signal,crypto.randomUUID());
 const authorization=await token();
 return {'Content-Type':'application/json',...(authorization?{
  Authorization:'Bearer '+authorization,'X-Planner-Request-Id':crypto.randomUUID(),...(signal?{'X-Planner-Task-Id':taskKeys.get(signal)!}:{}),
 }:{})};
}

async function accountRequest(path:string,options:RequestInit={}){
 await assertOriginAllowed(PLANNER_ORIGIN);
 const authorization=await token();
 return fetch(PLANNER_ORIGIN+'/accounts/'+path,{...options,cache:'no-store',credentials:'omit',redirect:'error',
  referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12_000),
  headers:{...options.headers,...(authorization?{Authorization:'Bearer '+authorization}:{})}});
}

export async function signIn(){
 await assertOriginAllowed(PLANNER_ORIGIN);
 const verifier=encode(crypto.getRandomValues(new Uint8Array(32)));
 const challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
 const redirect=browser.identity.getRedirectURL('account');
 const callback=await browser.identity.launchWebAuthFlow({interactive:true,url:PLANNER_ORIGIN+'/accounts/google/start?challenge='+challenge});
 if(!callback)throw Error('Sign-in was cancelled.');
 const result=new URL(callback);
 if(result.origin+result.pathname!==redirect||result.search)throw Error('Sign-in returned an unexpected address.');
 const ticket=new URLSearchParams(result.hash.slice(1)).get('ticket');
 if(!ticket||!opaque.test(ticket))throw Error('Sign-in could not be verified.');
 const exchange=await accountRequest('exchange',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,verifier})});
 if(!exchange.ok)throw Error('Could not create a session. Try signing in again.');
 const data=await exchange.json() as {token?:string};
 if(!data.token||!opaque.test(data.token))throw Error('Could not verify the session.');
 await browser.storage.session.set({[sessionKey]:data.token});
}

export async function accountUsage(){
 if(!await token())return null;
 const response=await accountRequest('usage');
 if(response.status===401){await browser.storage.session.remove(sessionKey);return null}
 if(!response.ok)throw Error('Could not load cloud usage.');
 const data=await response.json() as {remaining?:unknown;resetsAt?:unknown};
 if(typeof data.remaining!=='number'||!Number.isInteger(data.remaining)||data.remaining<0||data.remaining>100||
  typeof data.resetsAt!=='string'||!Number.isFinite(Date.parse(data.resetsAt)))throw Error('Could not verify cloud usage.');
 return {remaining:data.remaining,resetsAt:data.resetsAt};
}

export async function endAccountSession(removeAccount=false){
 const response=await accountRequest(removeAccount?'me':'session',{method:'DELETE'});
 if(!response.ok&&response.status!==401)throw Error('Could not end the session. Try again.');
 await browser.storage.session.remove(sessionKey);
}
