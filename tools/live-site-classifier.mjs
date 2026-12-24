// An ordinary article may discuss CAPTCHA or access control. Do not confuse
// arbitrary public page content with an actual authentication interstitial.
export function isChallengePage({url,title='',body='',challengeForm=false}){
 const parsed=new URL(url);
 if(parsed.hostname==='accounts.google.com'||/^\/(?:sorry|login|signin|sign-in|challenge)(?:\/|$)/i.test(parsed.pathname))return true;
 if(challengeForm)return true;
 const explicit=/unusual traffic|verify (?:that )?you are human|checking your browser|enable javascript and cookies to continue|this site can.t be reached|just a moment|attention required|access denied/i;
 return explicit.test(title)||body.length<12000&&explicit.test(body.slice(0,600));
}
