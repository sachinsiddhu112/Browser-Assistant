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
