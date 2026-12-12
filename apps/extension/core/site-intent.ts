export type TabPlacement='new'|'current';
export type SiteIntent={url:string;origin:string;goal?:string;tab?:TabPlacement;background?:boolean};

// Only these known official origins, a literal user URL, or a reviewed
// search candidate may become an executable destination.
const knownSites:Record<string,string>={
 'google':'https://www.google.com/',
 'gmail':'https://mail.google.com/',
 'chatgpt':'https://chatgpt.com/',
 'youtube':'https://www.youtube.com/',
 'google mail':'https://mail.google.com/',
 'github':'https://github.com/',
 'official react documentation':'https://react.dev/',
 'google drive':'https://drive.google.com/',
 'google calendar':'https://calendar.google.com/',
 'google maps':'https://maps.google.com/',
 'linkedin':'https://www.linkedin.com/',
};
const tabPhrase=/(?:\s+(?:in|on|into)\s+(?:(?:a|another|the)\s+)?(new|fresh|same|current|this)\s+(?:browser\s+)?tab|\s+in\s+its\s+own\s+tab)$/i;
export function tabPlacement(command:string):TabPlacement{
 const phrase=tabPhrase.exec(command.trim().replace(/[.!?]+$/,''));
 return phrase&&/^(?:same|current|this)$/i.test(phrase[1]??'')?'current':'new';
}
function validateSite(address:string,goal?:string,tab:TabPlacement='new'):SiteIntent|null{
 try{
  const url=new URL(/^https:\/\//i.test(address)?address:'https://'+address);
  if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash||
   !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(url.hostname)||
   /(?:^|\.)(?:local|localhost|internal|test|invalid|onion)$/i.test(url.hostname)||
   /(?:^|[/_.-])(?:logout|signout|delete|remove|purchase|unsubscribe|checkout|cancel|submit|download)(?:[/_.-]|$)/i.test(url.pathname))return null;
  return {url:url.href,origin:url.origin,goal,...(tab==='current'?{tab}:{})};
 }catch{return null}
}
const verbs=/^(?:(?:please|could you|can you|would you)\s+)*(?:open(?:\s+up)?|launch|(?:bring|pull)\s+up|go\s+to|navigate\s+to|take\s+me\s+to)\s+/i;
function destinationText(command:string){
 let text=command.trim().replace(/[!?]+$/,'').replace(/\s+please[.]?$/i,'');
 if(!verbs.test(text))return null;
 text=text.replace(verbs,'').trim();
 const reordered=/^(?:(?:a|another) )?new tab (?:for|to|with) (.+)$/i.exec(text);
 if(reordered)return {destination:reordered[1],tab:'new' as const};
 const placement=tabPhrase.exec(text.replace(/[.]$/,''));
 return {destination:placement?text.replace(/[.]$/,'').slice(0,placement.index):text,tab:tabPlacement(text)};
}
export function parseSiteIntent(command:string):SiteIntent|null{
 const [lead,...tail]=command.split(/,\s*/);
 if(tail.length>1)return null;
 const parsed=destinationText(lead);
 if(!parsed)return null;
 const address=parsed.destination.replace(/[.]$/,'');
 if(!/^(?:https:\/\/)?[a-z0-9.-]+\.[a-z]{2,63}(?:\/[a-z0-9/_.~-]*)?$/i.test(address))return null;
 const goal=tail[0]?.replace(/^then\s+/i,'').trim();
 return validateSite(address,goal,parsed.tab);
}

export function parseNamedSite(command:string):{name:string;tab:TabPlacement;known?:SiteIntent}|null{
 const parsed=destinationText(command);
 if(!parsed)return null;
 const name=parsed.destination.trim().replace(/[.]$/,'').replace(/^(?:the\s+)/i,'').replace(/\s+(?:website|site|homepage)$/i,'').trim();
 if(!/^[\p{L}\d][\p{L}\d '&.-]{0,77}$/u.test(name)||name.includes('.')||/\b(?:and|or|then|but|not|from|by|result|link|source|option|tab|page|it|this|that|first|second|third|video|form|mailbox|inbox|file|settings|search|download|submit|click|read|sign in|log in|checkout|payment)\b/i.test(name)||/^\d+(?:st|nd|rd|th)?$/i.test(name))return null;
 const key=name.toLowerCase();
 const url=Object.hasOwn(knownSites,key)?knownSites[key]:undefined;
 const known=url?validateSite(url,undefined,parsed.tab)??undefined:undefined;
 if(!known&&!/\b(?:new|fresh|same|current|this|own) tab\b|\b(?:website|homepage|site)\b|\b(?:navigate|go|take me) to\b/i.test(command))return null;
 return {name,tab:parsed.tab,known};
}
export function siteCommand(site:SiteIntent){
 return 'Open '+site.url+' in '+(site.tab==='current'?'the same':'a new')+' tab';
}

export function siteLandingAllowed(requested:SiteIntent,landed:string){
 try{
  const actual=new URL(landed);
  if(actual.protocol!=='https:'||actual.username||actual.password)return false;
  if(actual.origin===requested.origin)return true;
  if(requested.origin==='https://youtube.com'&&actual.origin==='https://www.youtube.com')return true;
  return requested.origin==='https://mail.google.com'&&actual.origin==='https://accounts.google.com';
 }catch{return false}
}

/** Split only an explicit navigation head and an independently requested next step.
 * The follow-up is not itself an address or a new authorization to choose one. */
export function parseSiteSequence(command:string){
 for(const marker of command.matchAll(/(?:[,;]\s*|\s+)(?:and\s+then|followed\s+by|after\s+that|and|then)\s+|[,;]\s+/gi)){
  const at=marker.index!;
  const head=command.slice(0,at).trim();
  const follow=command.slice(at+marker[0].length).trim();
  if(!follow||follow.length>450||/[\x00-\x1f]/.test(follow)||
   !/^(?:(?:please|could you|can you)\s+)*(?:read|list|show|summari[sz]e|inspect|review|find|tell|explain|check|describe|scroll|look|open|select|expand|play|compare|extract|identify|count|fill|type)\b/i.test(follow))continue;
  const literal=parseSiteIntent(head);
  if(literal&&!literal.goal)return {site:{...literal,goal:follow},name:null};
  const named=parseNamedSite(head);
  if(named)return {site:named.known?{...named.known,goal:follow}:null,name:named,goal:follow};
 }
 return null;
}
