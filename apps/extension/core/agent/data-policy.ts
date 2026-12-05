import {maskCloudText} from '../cloud-client';
import {publicObjectiveGoal} from '@browser-assistant/shared';

/** Classify what this operation would expose, not whether a brand happens to
 * be mentioned. A website permission is never permission to export data. */
export function privateInferenceIntent(goal:string,incognito=false,mailContinuation=false){
 if(incognito)return 'incognito' as const;
 if(mailContinuation)return 'private_mail' as const;
 if(/\b(?:password|passcode|otp|secret|api\s*key|token|private key|credit card|cvv|personal details)\b/i.test(goal))
  return 'credentials' as const;
 const privateResource=/\b(?:my|our|this|the)\s+(?:private\s+)?(?:e-?mail(?:s| address)?|gmail|inbox|mailbox|profile|account|medical records|personal data)\b/i.test(goal);
 const operation=/\b(?:check|read|find|search|look\s+(?:for|up|at)|retrieve|summari[sz]e|inspect|show|copy|list|extract|send|enter|fill|type|tell|access|update)\b/i.test(goal);
 if(privateResource&&operation||/\b(?:read|check|summari[sz]e|inspect|search|scan|find|list|retrieve|extract)\b[^.;]{0,160}\b(?:gmail|inbox|mailbox|emails?)\b/i.test(goal)||
    /\b(?:gmail|inbox|mailbox)\b[^.;]{0,160}\b(?:appl(?:ied|ications?)|messages?|e-?mails?|replies)\b/i.test(goal))
  return 'private_mail' as const;
}

/** A known sensitive surface stays local, even when an adjacent objective is public. */
export function privateInferenceSurface(url?:string){
 if(!url)return false;
 try{
  const page=new URL(url);
  return /^(?:mail|outlook|webmail|accounts|account|login|auth|checkout|payments|billing|banking)\./i.test(page.hostname)||
   /(?:^|\/)(?:inbox|mailbox|private|settings|account|checkout|billing|login|sign-in|oauth)(?:\/|$)/i.test(page.pathname);
 }catch{return true}
}

export function objectiveInferenceRoute(input:{
 wholeGoal:string;source?:string;incognito?:boolean;mailContinuation?:boolean;
 privateSurface?:boolean;provenPublicLane?:'navigation'|'search_selection';
}){
 const goal=input.source??input.wholeGoal;
 if(input.privateSurface||privateInferenceIntent(goal,input.incognito,input.mailContinuation))return {goal,cloud:'none'} as const;
 if(!privateInferenceIntent(input.wholeGoal,input.incognito,input.mailContinuation))return {goal,cloud:input.source?'scoped':'legacy'} as const;
 // Positive local provenance is required to carve a public subgoal out of a
 // private task; a model's classification or omission of private words is not.
 if(!input.source||!input.provenPublicLane||!input.wholeGoal.includes(input.source)||
    /https?:\/\/|[@<>\r\n]|\b(?:my|our|above|previous|same as|from it)\b/i.test(goal))
  return {goal,cloud:'none'} as const;
 return {goal,cloud:input.provenPublicLane} as const;
}

// Cloud approval must display the identical goal that the provider receives.
// If redaction is necessary, the verbatim source contract cannot be satisfied
// safely: keep the request local rather than sending a rewritten instruction.
export function publicObjectiveDisclosure(goal:string,scope:{incognito?:boolean;privateSurface?:boolean}={}){
 return !scope.privateSurface&&!privateInferenceIntent(goal,scope.incognito)&&
  goal.length<=1000&&publicObjectiveGoal(goal)&&maskCloudText(goal)===goal;
}
