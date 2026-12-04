export const MAIL_ORIGIN='https://mail.google.com';
export function privateMailbox(raw:string){
 try{return new URL(raw).origin===MAIL_ORIGIN}catch{return false}
}

export function approvesNextMailPage(goal:string){
 return /^(?:yes[,!. ]*)?(?:please )?(?:check|scan|search|read|look at|go to) (?:the )?next (?:inbox )?page[.!]?$/i.test(goal.trim());
}

const amounts:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10};
export function mailPreviewCount(raw:string):number|null{
 const m=/^(?:(?:please|could you|can you)\s+)*(?:read(?:\s+out)?|show(?:\s+me)?|list|summari[sz]e)\s+(?:me\s+)?(?:(?:the|my)\s+)?(?:(?:first|latest|newest|top)\s+)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:visible\s+)?(?:e-?mails?|mails?|messages?)(?:\s+(?:here|on this page|in (?:my|the) inbox))?[.!?]*$/i.exec(raw.trim());
 if(!m)return null;
 const n=amounts[m[1].toLowerCase()]??Number(m[1]);
 return Number.isInteger(n)&&n>0&&n<=10?n:null;
}

/** Runs only in the bound, verified mail document. Never opens a row. */
export function captureMailPreviews(count:number,expectedUrl:string){
 if(location.origin!=='https://mail.google.com'||location.href!==expectedUrl||!Number.isInteger(count)||count<1||count>10)return null;
 const main=document.querySelector('main,[role="main"]');
 if(!main)return [];
 const found:{sender:string;subject:string;snippet:string}[]=[];
 const text=(node:Element|null,max:number)=>node?.textContent?.replace(/\s+/g,' ').trim().slice(0,max)??'';
 for(const row of main.querySelectorAll('tr.zA, [role="row"]')){
  const box=row.getBoundingClientRect();
  if(!box.width||!box.height||box.bottom<=0||box.top>=window.innerHeight||
    getComputedStyle(row).visibility!=='visible'||row.closest('[hidden],[aria-hidden="true"]'))continue;
  const subject=text(row.querySelector('.bog,[data-legacy-thread-id],.y6 span'),140);
  const sender=text(row.querySelector('.yP,.zF,[email]'),80);
  if(!subject&&!sender)continue;
  found.push({sender,subject,snippet:text(row.querySelector('.y2'),160).replace(/^[-–]\s*/, '')});
  if(found.length>=count)break;
 }
 return found;
}

export type MailSearch={query:string;application:boolean};
export type MailMatch={sender:string;subject:string;snippet:string};
/** Uses the Gmail list only, including rendered rows below the viewport.
 * Results never leave the extension UI. The action never opens a thread. */
export function mailboxPage(expectedUrl:string,search:MailSearch,advance=false,expectedPage:string|null=null){
 if(location.origin!=='https://mail.google.com'||location.href!==expectedUrl)return null;
 const main=document.querySelector('main,[role="main"]');
 if(!main)return null;
 const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const term=normalize(search.query);
 if(!term)return null;
 const visible=(node:Element)=>{
  const box=node.getBoundingClientRect();
  return !!box.width&&!!box.height&&getComputedStyle(node).visibility==='visible'&&!node.closest('[hidden],[aria-hidden="true"]');
 };
 const read=(node:Element|null,max:number)=>node?.textContent?.replace(/\s+/g,' ').trim().slice(0,max)??'';
 const rows:MailMatch[]=[];
 for(const row of main.querySelectorAll('tr.zA,[role="row"]')){
  if(!visible(row))continue;
  const sender=read(row.querySelector('.yP,.zF,[email]'),80);
  const subject=read(row.querySelector('.bog,.y6 span,[data-legacy-thread-id]'),180);
  if(!sender||!subject)continue;
  rows.push({sender,subject,snippet:read(row.querySelector('.y2'),220).replace(/^[-–]\s*/,'')});
  if(rows.length>=150)break;
 }
 const controls=Array.from(document.querySelectorAll('[role="button"][aria-label],button[aria-label],[role="button"][data-tooltip],button[data-tooltip]')).filter(el=>
  visible(el)&&[el.getAttribute('aria-label'),el.getAttribute('data-tooltip')].some(x=>x==='Older')&&
  !el.matches('[disabled],[aria-disabled="true"]')) as HTMLElement[];
 // Only the known enabled Gmail toolbar control, never a model-supplied selector.
 const next=controls.length===1?controls[0]:undefined;
 const range=read(document.querySelector('[role="navigation"] .Dj,.Dj'),80);
 const list=!main.closest('[aria-busy="true"]')&&!Array.from(main.querySelectorAll('[aria-busy="true"]')).some(visible)&&(!!rows.length||[...main.querySelectorAll('[role="status"]')].some(n=>
  visible(n)&&/^(?:Your .+ tab is empty|No conversations|No messages match your search)[.!]?$/i.test(read(n,120))));
 // Volatile result-set fingerprint; never sent to the planner or persisted with mail data.
 let hash=2166136261;
 for(const char of [range,...rows.flatMap(r=>[r.sender,r.subject])].join('\u001f')){
  hash=Math.imul(hash^char.charCodeAt(0),16777619);
 }
 const page=String(hash>>>0);
 if(advance){
  if(!next||!list||page!==expectedPage)return null;
  next.click();return {page,next:true,scanned:0,matches:[] as MailMatch[],total:0};
 }
 const application=/\b(?:applicants?|applications?|applied|assessment|interviews?|recruit(?:er|ing|ment)?|hiring|candidate|job|workday|greenhouse)\b/;
 const matches=rows.filter(row=>{
  const info=normalize([row.sender,row.subject,row.snippet].join(' '));
  return (' '+info+' ').includes(' '+term+' ')&&(!search.application||application.test(info));
 });
 return list?{page,next:!!next,scanned:rows.length,matches:matches.slice(0,12),total:matches.length}:null;
}

/** Recognize the bounded read-only capability, not a Gmail navigation command. */
/** The named source clause authorizes a Gmail landing only, never another
 * mailbox, a public search, or a mutating mail action. */
export function gmailApplicationQuestion(text:string){
 const match=/^(?:(?:please|could you|can you)\s+)*(?:check|look (?:at|in)|scan) (?:my )?gmail(?: emails?| inbox)?,?\s+and\s+((?:tell me|show me|list)\b.+)$/i.exec(text.trim());
 return match&&requestsTodayApplications(match[1])?match[1]:undefined;
}

export function requestsTodayApplications(text:string){
 const coordinated=/^(?:(?:please|could you|can you)\s+)*(?:check|scan|look (?:at|in)) (?:my )?(?:e-?mails?|inbox|mailbox),?\s+and\s+((?:tell me|show me|list)\b.+)$/i.exec(text.trim());
 const s=(coordinated?.[1]??text).trim().replace(/[.!?]+$/,'').replace(/[’]/g,"'");
 if(/\b(?:not|don't|never|send|delete|archive|forward|mark|then)\b/i.test(s))return false;
 // "List the company names" is an output request for the read-only scan, not
 // another mailbox action. Other clauses need their own authorized capability.
 const output=/(?:,\s*)?\band\s+(?:list|show|give me|tell me)\s+(?:the\s+)?(?:company|employer) names$/i.exec(s);
 const read=output?s.slice(0,output.index).trim():s;
 return /^(?:(?:please|could you|can you)\s+)*(?:check|find|show|list|tell me|look up)\b/i.test(read)&&
  /\b(?:today|today's)\b/i.test(read)&&!!(output||/\b(?:companies|employers)\b/i.test(read))&&
  /\b(?:i applied|i have applied|(?:job )?application confirmation(?:s| e-?mails?)|job applications)\b/i.test(read)&&
  !/\band\b/i.test(read);
}

export function requestsOpenApplicationMessage(raw:string){
 return /^(?:(?:please|could you|can you) )*(?:check|read|inspect) (?:this|the open|the current) gmail (?:message|email) for (?:a |an |today[’']s )?(?:job )?application (?:receipt|confirmation)[.!?]*$/i.test(raw.trim());
}

/** Fingerprint changes can verify pagination only within the original
 * account and mailbox view, never a thread or another Gmail account. */
export function sameApplicationMailbox(source:string,current:string){
 if(!privateMailbox(source)||!privateMailbox(current))return false;
 try{
  const base=new URL(source),candidate=new URL(current);
  if(base.pathname!==candidate.pathname||base.search!==candidate.search||!/^\/mail\/(?:u\/\d+\/)?$/.test(base.pathname))return false;
  const view=(hash:string)=>hash.replace(/\/p[1-9]\d*$/,'')||'#inbox';
  return /^#(?:inbox|all|category\/[a-z]+|label\/[^/]+|search\/[^/]+)$/i.test(view(base.hash))&&view(base.hash)===view(candidate.hash);
 }catch{return false}
}

/** The usual Gmail page change retains its document. A full navigation is
 * only eligible when its URL proves the exact next page in the same account. */
export function applicationMailboxAdvance(source:string,current:string,page:number){
 if(!privateMailbox(source)||!privateMailbox(current)||!Number.isInteger(page)||page<1||page>=8)return;
 const from=new URL(source),to=new URL(current),base=/^(\/mail\/(?:u\/\d+\/)?)(?:page[1-9]\d*)?$/.exec(from.pathname)?.[1];
 if(base&&from.origin===to.origin&&!from.search&&!to.search&&
  ((!from.hash&&!to.hash&&to.pathname===base+'page'+(page+1))||
   (to.pathname===base&&from.pathname===base&&/^#(?:inbox|all)(?:\/p[1-9]\d*)?$/.test(from.hash)&&
    to.hash===from.hash.replace(/\/p[1-9]\d*$/,'')+'/p'+(page+1))))return 'exact_next_route' as const;
 return sameApplicationMailbox(source,current)?'same_document' as const:undefined;
}

export type ApplicationEvidence={companies:string[];scanned:number;ambiguous:number;missingDate?:number;missingEmployer?:number;unreadable?:number;otherDateReceipts?:number;verifiedReceiptRows?:number;excluded?:{declined:number;recruiting:number;other:number};hasMore:boolean;fingerprint:string;advanced?:true};
/** Read rendered Gmail rows or an explicitly requested already opened message. Match structured dates and conservative
 * receipt language; never guess from the sender when the employer is unclear. */
export function captureApplicationEvidence(expectedUrl:string,today:string,advanceFrom?:string|null,openedMessage=false,reviewedSubject?:string):ApplicationEvidence|null{
 if(location.origin!=='https://mail.google.com'||location.href!==expectedUrl||!/^\d{4}-\d{2}-\d{2}$/.test(today))return null;
 if(reviewedSubject!==undefined&&(!openedMessage||!reviewedSubject||reviewedSubject.length>160))return null;
 if(openedMessage&&(advanceFrom!=null||!/^https:\/\/mail\.google\.com\/mail\/u\/\d+\/#(?:inbox|all)\/[a-z0-9_-]{8,120}$/i.test(expectedUrl)))return null;
 const main=document.querySelector('main,[role="main"]');
 if(!main)return null;
 const visible=(el:Element)=>{
  const box=el.getBoundingClientRect();
  return !!box.width&&!!box.height&&getComputedStyle(el).visibility==='visible'&&!el.closest('[hidden],[aria-hidden="true"]');
 };
 const day=(date:Date)=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
 const read=(el:Element|null)=>el?.textContent?.replace(/\s+/g,' ').trim().slice(0,240)??'';
 const named=new Map<string,string>();
 let scanned=0,ambiguous=0,missingDate=0,missingEmployer=0,unreadable=0,otherDateReceipts=0,verifiedReceiptRows=0;
 const excluded={declined:0,recruiting:0,other:0};
 let hash=2166136261;
 const fingerprint=(s:string)=>{for(const c of s)hash=Math.imul(hash^c.charCodeAt(0),16777619)};
 let bodySource:{row:Element;node:Element;subject:string;body:string}|undefined;
 if(openedMessage){
  const headings=[...main.querySelectorAll('h2.hP,.hP[role="heading"]')].filter(visible);
  const bodies=[...main.querySelectorAll('.a3s.aiL')].filter(node=>visible(node)&&!node.closest('blockquote,.gmail_quote,[data-private],[data-sensitive]'));
  if(headings.length!==1||bodies.length!==1)return null;
  const node=bodies[0],row=node.closest('[data-message-id]');
  const subject=read(headings[0]);
  if(!row||!main.contains(row)||!subject||reviewedSubject!==undefined&&subject!==reviewedSubject)return null;
  // Read only the already expanded message. Exclude quoted history, hidden
  // sections, links, attachments and interactive controls before looking for evidence.
  const exclusion='blockquote,.gmail_quote,.gmail_signature,[hidden],[aria-hidden="true"],[data-private],[data-sensitive],a[href],form,input,textarea,script,style,iframe';
  const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
  const parts:string[]=[];
  let chars=0,visited=0,next:Node|null;
  while((next=walker.nextNode())){
   if(++visited>500||parts.length>=140||chars>=2400)return null;
   const parent=next.parentElement;
   if(!parent||parent.closest(exclusion)||!visible(parent))continue;
   const text=(next.textContent??'').replace(/\s+/g,' ').trim();
   if(text.length+chars>2400)return null;
   if(text){parts.push(text);chars+=text.length;}
  }
  if(!parts.length)return null;
  bodySource={row,node,subject,body:parts.join(' ')};
 }
 for(const row of bodySource?[bodySource.row]:main.querySelectorAll('tr.zA,[role="row"]')){
  if(!visible(row))continue;
  const subject=bodySource?.subject??read(row.querySelector('.bog,.y6 span,[data-legacy-thread-id]'));
  if(!subject){
   if(row.matches?.('tr.zA')||row.querySelector('[data-legacy-thread-id],.bog,.y6')){unreadable++;fingerprint('unreadable\u001e')}
   continue;
  }
  if(++scanned>150)break;
  const snippet=bodySource?.body??read(row.querySelector('.y2'));
  const thread=row.querySelector('[data-legacy-thread-id]');
  const threadId=thread?.getAttribute?.('data-legacy-thread-id')?.slice(0,100)??'';
  // Stay local: only the volatile fingerprint binds the pagination click.
  fingerprint(threadId+'\u001f'+subject+'\u001f'+snippet+'\u001e');
  const keys=new Set<string>();
  for(const node of Array.from(row.querySelectorAll(openedMessage?'time[datetime],.g3[title],.g3[aria-label]':'time[datetime],.xW [title],.xW[title],.xW [aria-label],.xW[aria-label]')).slice(0,12)){
   if(bodySource&&(bodySource.node.contains(node)||!visible(node)))continue;
   for(const attr of ['datetime','title','aria-label']){
    const raw=(node.getAttribute(attr)??'').trim().slice(0,130);
    if(raw)fingerprint(attr+':'+raw+'\u001d');
    const stamp=raw.replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+/i,'');
    const english=stamp.match(/^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})(?:,| |$)/);
    const reversed=stamp.match(/^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})(?:,| |$)/);
    const date=/^\d{4}-\d{2}-\d{2}T/.test(raw)?new Date(raw):english?new Date(english[1]+' '+english[2]+', '+english[3]):
     reversed?new Date(reversed[2]+' '+reversed[1]+', '+reversed[3]):null;
    const key=/^\d{4}-\d{2}-\d{2}$/.test(raw)?raw:date&&Number.isFinite(date.getTime())?day(date):undefined;
    if(key)keys.add(key);
   }
  }
  const preview=subject+' '+snippet;
  // A copied receipt sentence in a later recruiting update or rejection is
  // not fresh evidence of a submission. Exclusion has priority over receipt.
  if(/\b(?:rejection|not selected|unsuccessful|other candidates|won[’']t (?:be )?mov(?:e|ing) forward|not (?:be )?mov(?:e|ing) forward|not proceed with your application|no longer (?:be )?consider(?:ed|ing))\b/i.test(preview)){
   excluded.declined++;continue;
  }
  if(/\b(?:interview|application update|complete your application|incomplete application|assessment invitation|recruiter|candidate outreach)\b/i.test(subject)||
     /\b(?:schedule an interview|invite you to (?:an|a) (?:interview|assessment)|complete your application|your application is incomplete|are you interested in (?:this|a) (?:job|role|position))\b/i.test(snippet)){
   excluded.recruiting++;continue;
  }
  if(/\bjobs? alert\b/i.test(subject)||!/\b(?:thanks? for applying|thank you for (?:applying|your application)|application (?:received|submitted|confirmation)|we (?:have )?received your application)\b/i.test(bodySource?snippet:preview)){
   excluded.other++;continue;
  }
  // A bare clock time or conflicting dates cannot verify the requested day.
  const key=keys.size===1?[...keys][0]:undefined;
  if(!key){ambiguous++;missingDate++;continue}
  if(key!==today){otherDateReceipts++;continue}
  const employers=new Map<string,string>();
  for(const text of bodySource?[snippet]:[subject,snippet]){
   const explicit=text.match(/\b(?:thanks? for applying|thank you for (?:applying|your application)|we (?:have )?received your application) (?:to|at|with) (.{2,80}?)(?=[.!?](?:\s|$)|\s+for\s+(?:the|a|an)\b|$)/i)?.[1]
    ??text.match(/^(?:application (?:received|submitted|confirmation))\s*[:|–-]\s*(.{2,80})$/i)?.[1]
    ??text.match(/\byour application (?:to|at|with) (.{2,80}?) (?:has been|was|is) (?:received|submitted)\b/i)?.[1];
   const company=explicit?.replace(/[!.]+$/,'').trim();
   if(!company||!/^\p{L}[\p{L}\p{N} &.'-]{1,79}$/u.test(company)||
    /\b(?:role|position|job|team|application|interview|http|received|submitted)\b/i.test(company)||
    /^(?:linkedin|indeed|workday|greenhouse|lever|naukri|ashby|smartrecruiters|the company|our company|us)$/i.test(company))continue;
   employers.set(company.normalize('NFKC').toLowerCase(),company);
  }
  if(employers.size!==1){ambiguous++;missingEmployer++;continue}
  verifiedReceiptRows++;
  for(const [id,company] of employers)named.set(id,company);
 }
 const next=openedMessage?[]:[...document.querySelectorAll<HTMLElement>('[role="button"],button')].filter(el=>visible(el)&&
  !el.matches('[disabled],[aria-disabled="true"]')&&[el.getAttribute('aria-label'),el.getAttribute('data-tooltip'),el.getAttribute('title')].some(label=>!!label&&/^(?:older|next page|older messages)$/i.test(label.trim())));
 const hasMore=scanned>150||next.length>0;
 if(main.closest('[aria-busy="true"]')||[...main.querySelectorAll('[aria-busy="true"]')].some(visible))return null;
 if(!scanned&&
   ![...main.querySelectorAll('[role="status"]')].some(el=>visible(el)&&/^(?:No conversations|No messages match your search|Your (?:inbox|[a-z ]+ tab) is empty)[.!]?$/i.test(read(el))))return null;
 fingerprint(read(document.querySelector('.Dj')));
 const page=String(hash>>>0);
 const result={companies:[...named.values()].slice(0,30),scanned:Math.min(150,scanned),ambiguous,missingDate,missingEmployer,unreadable,otherDateReceipts,verifiedReceiptRows,excluded,hasMore:hasMore||named.size>30,fingerprint:page};
 if(advanceFrom!=null){
  if(advanceFrom!==page||next.length!==1||unreadable||scanned>150||named.size>30)return null;
  next[0].click();
  return {...result,advanced:true};
 }
 return result;
}

export function requestsUnreadApplicationReview(raw:string){
 const match=/^(?:(?:please|could you|can you) )*(?:review|check) (one|an?|two|three|[1-3]) unread gmail application (receipt|confirmation)(s?)[.!?]*$/i.exec(raw.trim());
 if(!match)return;
 const count=/^(?:two|2)$/i.test(match[1])?2:/^(?:three|3)$/i.test(match[1])?3:1;
 return (count===1)===!match[3]?count:undefined;
}

export type UnreadReview={url:string;subject:string};
/** Local inbox only. Approval rebinds the exact visible unread row before one
 * native click. No arbitrary selector or URL is supplied by inference. */
export function captureUnreadApplicationReview(expectedUrl:string,approved?:UnreadReview|null,limit=1,inspectOnly=false):
 {kind:'candidate';review:UnreadReview}|{kind:'shortlist';reviews:UnreadReview[]}|{kind:'clicked'}|null{
 if(location.origin!=='https://mail.google.com'||location.href!==expectedUrl||
    !/^https:\/\/mail\.google\.com\/mail\/u\/\d+\/#inbox$/i.test(expectedUrl))return null;
 const main=document.querySelector('main,[role="main"]');
 if(!main||main.closest('[aria-busy="true"]'))return null;
 const visible=(node:Element)=>{
  const box=node.getBoundingClientRect();
  return box.width>0&&box.height>0&&getComputedStyle(node).visibility==='visible'&&
   !node.closest('[hidden],[inert],[aria-hidden="true"],[aria-busy="true"]');
 };
 // A preview pane can retain another expanded body while the route changes.
 // Only the ordinary inbox without an already open message can open this lane.
 if([...main.querySelectorAll('.a3s.aiL')].some(visible))return null;
 const rows=main.querySelectorAll('tr.zA.zE,[role="row"].zE,[role="row"][data-unread="true"]');
 if(rows.length>150)return null;
 const candidates:{node:HTMLAnchorElement;review:UnreadReview}[]=[];
 let unsupportedReceipts=0;
 for(const row of rows){
  if(!visible(row))continue;
  const subjectNode=row.querySelector('.bog,[data-thread-subject]');
  const subject=subjectNode?.textContent?.replace(/\s+/g,' ').trim();
  if(!subject||!/\b(?:thanks? for applying|thank you for (?:applying|your application)|application (?:received|submitted|confirmation)|we (?:have )?received your application)\b/i.test(subject)||
     /\b(?:rejection|not selected|moving forward|interview|assessment invitation|application update|complete your application)\b/i.test(subject))continue;
  if(subject.length>160){unsupportedReceipts++;continue}
  const anchor=subjectNode?.closest('a[href]');
  if(!(anchor instanceof HTMLAnchorElement)||!row.contains(anchor)||!visible(anchor)||
     anchor.hasAttribute('download')||anchor.target&&anchor.target!=='_self'){
   unsupportedReceipts++;continue;
  }
  const url=anchor.href;
  if(!url.startsWith(expectedUrl+'/')||!/^[a-z0-9_-]{8,120}$/i.test(url.slice(expectedUrl.length+1))){
   unsupportedReceipts++;continue;
  }
  candidates.push({node:anchor,review:{url,subject}});
 }
 if(!Number.isInteger(limit)||limit<1||limit>3||unsupportedReceipts||
    new Set(candidates.map(x=>x.review.url)).size!==candidates.length)return null;
 if(limit===1&&candidates.length!==1)return null;
 if(!approved){
  if(limit===1)return {kind:'candidate',review:candidates[0].review};
  const reviews=candidates.slice(0,limit).map(x=>x.review);
  return reviews.length&&new Set(reviews.map(x=>x.subject)).size===reviews.length?{kind:'shortlist',reviews}:null;
 }
 const picked=candidates.filter(x=>x.review.url===approved.url&&x.review.subject===approved.subject);
 if(picked.length!==1||candidates.filter(x=>x.review.subject===approved.subject).length!==1)return null;
 if(inspectOnly)return {kind:'candidate',review:picked[0].review};
 const {node}=picked[0];
 const bounds=node.getBoundingClientRect();
 const hit=document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2);
 if(!hit||!node.contains(hit))return null;
 node.click();
 return {kind:'clicked'};
}
