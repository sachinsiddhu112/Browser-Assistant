/** Explicit current-document discovery never grants web search or navigation. */
export function pageDiscoveryAuthority(goal:string){
 const clean=goal.trim().replace(/[.!?]+$/,'');
 // With an explicitly named search engine, a trailing current-tab phrase
 // allocates the results tab; it does not authorize a read of this document.
 if(/^(?:please\s+)?(?:search|find|look(?:ing)? up)\s+(?:google|youtube|you tube)\s+for\b/i.test(clean)&&
  /\s+(?:on|in)\s+(?:the\s+)?(?:current|this)\s+tab$/i.test(clean))return;
 if(/\b(?:not|never|unless|except|send|submit|delete|download|upload|password|otp|secret|api key)\b/i.test(clean))return;
 const prefix=/^(?:please\s+)?(?:on|in|within) (?:the )?(?:current|this) (?:page|tab|document)[, ]+(?:search(?: for)?|find|locate|look for)\s+(.+)$/i.exec(clean);
 const suffix=/^(?:please\s+)?(?:search(?: for)?|find|locate|look for)\s+(.+?)\s+(?:on|in|within) (?:the )?(?:current|this) (?:page|tab|document)$/i.exec(clean);
 const browserFind=/^(?:please\s+)?(?:find|locate|look for)\s+(.+?)\s+(?:in|within) (?:the )?(?:current|this) (?:website|site)$/i.exec(clean);
 const objectScope=/^(?:please )?(?:search|look up) (?:this|the current) (?:page|document|tab) for (.+)$/i.exec(clean);
 const query=(prefix?.[1]??suffix?.[1]??browserFind?.[1]??objectScope?.[1])?.trim();
 if(!query||query.length>120||/[@<>\r\n;]|https?:|\b(?:and then|then|and (?:open|click|play|search|find|summari[sz]e|navigate))\b/i.test(query))return;
 return {query};
}
export type PageDiscoveryEvidence={status:'verified';matches:{label:string;kind:'heading'|'link'|'text';terms:string[]}[]}|{status:'missing'|'unavailable'};
/** Bounded isolated-world read; no clicks, scroll or network requests. */
export function capturePageDiscovery(expectedUrl:string,query:string):PageDiscoveryEvidence{
 if(location.href!==expectedUrl||location.protocol!=='https:'||query.length>120)return {status:'unavailable'};
 const norm=(s:string)=>s.normalize('NFKC').replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu,' ').trim();
 const terms=[...new Set(norm(query).split(' ').filter(t=>t.length>=2&&!['the','and','for','with','about','in','on','of','to'].includes(t)))];
 if(!terms.length||terms.length>12)return {status:'unavailable'};
 const nodes=document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6,[role="heading"],a[href],main p,article p,[role="main"] p');
 if(nodes.length>1600)return {status:'unavailable'};
 const excluded='form,[contenteditable],input,textarea,select,button,[role="dialog"],[role="log"],[data-private],[data-sensitive],[data-message-author-role],[hidden],[inert],[aria-hidden="true"]';
 const results:{label:string;kind:'heading'|'link'|'text';terms:string[]}[]=[];
 for(const node of nodes){
  if(node.closest(excluded)||node.querySelector(excluded))continue;
  const box=node.getBoundingClientRect(),style=getComputedStyle(node);
  if(!box.width||!box.height||style.visibility!=='visible'||style.display==='none'||style.opacity==='0')continue;
  const label=node.innerText.replace(/\s+/g,' ').trim().slice(0,240);
  if(!label||/\b(?:password|secret|api key|access token|otp|credit card)\b/i.test(label))continue;
  const normalized=' '+norm(label)+' ';
  const matched=terms.filter(t=>normalized.includes(' '+t+' '));
  if(!matched.length)continue;
  const kind=node.matches('a[href]')?'link':node.matches('p')?'text':'heading';
  if(!results.some(r=>r.label===label&&r.kind===kind))results.push({label,kind,terms:matched});
 }
 results.sort((a,b)=>b.terms.length-a.terms.length||Number(b.kind!=='text')-Number(a.kind!=='text'));
 return results.length?{status:'verified',matches:results.slice(0,8)}:{status:'missing'};
}
