import type {MailBodyCandidate} from './agent/gmail-semantic-evidence';
import {gmailApplicationDateQuery} from './gmail-native-narrowing';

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
 let hash=2166136261,rowHash=2166136261;
 const rowKeys:string[]=[];
 for(const char of [range,...rows.flatMap(r=>[r.sender,r.subject])].join('\u001f')){
  hash=Math.imul(hash^char.charCodeAt(0),16777619);
 }
 const page=String(hash>>>0);
 for(const c of JSON.stringify(rowKeys.sort()))rowHash=Math.imul(rowHash^c.charCodeAt(0),16777619);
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

export type LocalApplicationCriteria={
 date:'today'; evidenceType:'application_confirmation'; requestedFields:readonly ['company_name']; deduplicate:true;
};
export function applicationEvidenceCriteria(text:string):LocalApplicationCriteria|undefined{
 const coordinated=/^(?:(?:please|could you|can you)\s+)*(?:check|scan|look (?:at|in)) (?:my )?(?:e-?mails?|inbox|mailbox),?\s+and\s+((?:tell me|show me|list)\b.+)$/i.exec(text.trim());
 const s=(coordinated?.[1]??text).trim().replace(/[.!?]+$/,'').replace(/[’]/g,"'");
 if(/\b(?:not|don’t|don't|never|send|delete|archive|forward|mark|then|click|open|reply|download|upload|move|apply now)\b/i.test(s))return;
 // "List the company names" is an output request for the read-only scan, not
 // another mailbox action. Other clauses need their own authorized capability.
 const output=/(?:,\s*)?\band\s+(?:(?:list|show|give me|tell me)\s+(?:the\s+)?(?:company|employer) names|(?:tell|show) me which (?:companies|employers) i (?:have )?applied to)$/i.exec(s);
 const read=output?s.slice(0,output.index).trim():s;
 return /^(?:(?:please|could you|can you)\s+)*(?:check|find|show|list|tell me|look up)\b/i.test(read)&&
  /\b(?:today|today's)\b/i.test(read)&&!!(output||/\b(?:companies|employers)\b/i.test(read))&&
  /\b(?:i applied|i have applied|(?:job )?application confirmation(?:s| e-?mails?)|job applications)\b/i.test(read)&&
  !/\band\b/i.test(read)?{date:'today',evidenceType:'application_confirmation',requestedFields:['company_name'],deduplicate:true}:undefined;
}
export function requestsTodayApplications(text:string){return !!applicationEvidenceCriteria(text)}

export function requestsOpenApplicationMessage(raw:string){
 return /^(?:(?:please|could you|can you) )*(?:check|read|inspect) (?:this|the open|the current) gmail (?:message|email) for (?:a |an |today[’']s )?(?:job )?application (?:receipt|confirmation)[.!?]*$/i.test(raw.trim());
}
/** Explicitly opts into reading only the already-rendered distinct bodies in an open thread.
 * Opening a supposedly read list row can still mark a newly delivered child message as read. */
export function requestsVisibleApplicationThread(raw:string){
 return /^(?:(?:please|could you|can you)\s+)*(?:check|read|inspect) (?:the )?(?:already expanded|visible) (?:messages|message bodies) in (?:this|the open|the current) gmail thread for (?:today[’']s )?(?:job )?application (?:receipts|confirmations)[.!?]*$/i.test(raw.trim());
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
   (to.pathname===base&&from.pathname===base&&/^#(?:inbox|all|search\/[^/]+)(?:\/p[1-9]\d*)?$/.test(from.hash)&&
    to.hash===from.hash.replace(/\/p[1-9]\d*$/,'')+'/p'+(page+1))))return 'exact_next_route' as const;
 return sameApplicationMailbox(source,current)?'same_document' as const:undefined;
}

/** Ephemeral UI handoff, never serialized to chat, diagnostics, or a planner. */
export type VisibleApplicationReview={
 windowId:number;tabId:number;documentId:string;url:string;date:string;fingerprint:string;
 limit:1|2|3;previewEmployers:readonly string[];
 dateSearch?:{source:string;nonce:string};
 previewCoverage?:{scanned:number;pages:number;ambiguous:number;uninspected:number;moreOrEarlier:boolean};
 targets?:readonly {pageUrl:string;review:UnreadReview}[];
};
export type UnreadReview={url:string;subject:string;binding?:string;previewContext?:{sender:string;row:number};bindBodySender?:true};
/** Local approval text. A visible sender distinguishes candidates; it is not employer evidence. */
export function applicationReviewLabel(review:UnreadReview,pageUrl:string){
 const detail=review.previewContext;
 if(!detail)return review.subject;
 const page=/\/p([1-9]\d*)$/i.exec(pageUrl)?.[1]??'1';
 return review.subject+' · From '+detail.sender+' · Row '+detail.row+' on Gmail page '+page;
}
/** Only a uniquely observed, canonical route can be revisited. Some Gmail
 * paginators merely swap the DOM while keeping the URL; earlier snapshots on
 * that route must not become authority to revisit an inferred page. */
/** No arbitrary historical private query can become a body-review target.
 * Only a canonical Gmail inbox/all list or the exact just-derived date query
 * is eligible; the caller also binds a rendered shortlist and its document. */
function reviewableApplicationPage(url:string,today?:string){
 const match=/^https:\/\/mail\.google\.com\/mail\/u\/\d+\/#(?:inbox|all|search\/([^/]+))(?:\/p[1-9]\d*)?$/i.exec(url);
 if(!match)return false;
 if(!match[1])return true;
 try{
  if(!today)return false;
  const query=decodeURIComponent(match[1].replaceAll('+',' '));
  return query===gmailApplicationDateQuery(today,query.startsWith('in:inbox ')?'inbox':'all');
 }catch{return false}
}
export function verifiedApplicationReviewTargets(
 pages:readonly {url:string;fingerprint:string;routeBound?:boolean;reviews:readonly UnreadReview[]}[],
 current:{url:string;fingerprint:string;date?:string},limit=3,
){
 const counts=new Map<string,number>(),threadCounts=new Map<string,number>();
 for(const page of pages){
  counts.set(page.url,(counts.get(page.url)??0)+1);
  for(const review of page.reviews)threadCounts.set(review.url,(threadCounts.get(review.url)??0)+1);
 }
 const targets:{pageUrl:string;review:UnreadReview}[]=[];
 for(const page of pages){
  if(!reviewableApplicationPage(page.url,current.date)||
     !sameApplicationMailbox(current.url,page.url)||
     (page.url===current.url?page.fingerprint!==current.fingerprint:
       !page.routeBound||counts.get(page.url)!==1))continue;
  for(const review of page.reviews){
   const mailbox=page.url.replace(/\/p[1-9]\d*$/,'');
   if(threadCounts.get(review.url)!==1||!review.binding||!review.url.startsWith(mailbox+'/')||
      !/^[a-z0-9_-]{8,120}$/i.test(review.url.slice(mailbox.length+1)))continue;
   targets.push({pageUrl:page.url,review});
   if(targets.length===limit)return targets;
  }
 }
 return targets;
}
type ReviewCapture={kind:'candidate';review:UnreadReview}|{kind:'shortlist';reviews:UnreadReview[]}|{kind:'clicked'};
type ProgressiveApplicationReview={limit:number;approved?:UnreadReview|null;inspectOnly?:boolean};
type ApplicationPageRange={first:number;last:number;total?:number};
export type ApplicationEvidence={companies:string[];semanticCandidates?:MailBodyCandidate[];scanned:number;ambiguous:number;missingReceipt?:number;missingDate?:number;missingEmployer?:number;conflictingDates?:number;conflictingEmployers?:number;unreadable?:number;otherDateReceipts?:number;verifiedReceiptRows?:number;excluded?:{declined:number;recruiting:number;other:number};hasMore:boolean;fingerprint:string;rowFingerprint?:string;visibleBodies?:number;advanced?:true;review?:ReviewCapture;coverage?:{rendered:number;uninspected:number;duplicate:number;expected?:number;range?:ApplicationPageRange}};

/** After an Older click, a visible Gmail range must prove the exact next
 * window. Fixtures/UI states without a prior range fall back to the
 * caller's separate same-document and changed-fingerprint requirements. */
export function nextApplicationEvidencePage(previous:ApplicationEvidence,current:ApplicationEvidence){
 const from=previous.coverage?.range,to=current.coverage?.range;
 return !from||!!to&&to.first===from.last+1&&
  (from.total===undefined||to.total===undefined||from.total===to.total);
}
/** If the click receipt was lost or its initial observation timed out, only
 * an independently verified adjacent window with different rendered rows can
 * settle it. A toolbar update (or content/date-only refresh) is not enough. */
export function reconcilesApplicationPage(previous:ApplicationEvidence,current:ApplicationEvidence){
 return !!previous.coverage?.range&&!!current.coverage?.range&&
  !!previous.rowFingerprint&&!!current.rowFingerprint&&previous.rowFingerprint!==current.rowFingerprint&&
  current.scanned>0&&!current.coverage.uninspected&&nextApplicationEvidencePage(previous,current);
}
/** Read rendered Gmail rows or an explicitly requested already opened message. Match structured dates and conservative
 * receipt language; never guess from the sender when the employer is unclear. */
export function captureApplicationEvidence(expectedUrl:string,today:string,advanceFrom?:string|null,openedMessage:boolean|'visible-thread'=false,reviewedSubject?:string|null,progressive?:ProgressiveApplicationReview|null,reviewedSender?:string|null,verifiedDateQuery?:string|null,allowSemantic=false):ApplicationEvidence|null{
 if(location.origin!=='https://mail.google.com'||location.href!==expectedUrl||!/^\d{4}-\d{2}-\d{2}$/.test(today))return null;
 const visibleThread=openedMessage==='visible-thread';
 if(reviewedSubject!=null&&(openedMessage!==true||!reviewedSubject||reviewedSubject.length>160))return null;
 if(reviewedSender!=null&&(openedMessage!==true||!reviewedSubject||!reviewedSender||reviewedSender.length>80))return null;
 // This isolated script also runs without imports. Explicit search-query
 // binding is passed only from the current reviewed local task, not inferred
 // from arbitrary private routes or stored history.
 const listRoute=/^https:\/\/mail\.google\.com\/mail\/u\/\d+\/#(?:inbox|all|search\/([^/]+))(?:\/p[1-9]\d*)?$/i;
 const threadRoute=/^https:\/\/mail\.google\.com\/mail\/u\/\d+\/#(?:inbox|all|search\/([^/]+))\/[a-z0-9_-]{8,120}$/i;
 if(openedMessage||progressive){
  const match=(openedMessage?threadRoute:listRoute).exec(expectedUrl);
  if(!match||openedMessage&&advanceFrom!=null||progressive&&
     (openedMessage||advanceFrom!=null||!Number.isInteger(progressive.limit)||progressive.limit<1||progressive.limit>3))return null;
  if(match[1]){
   // Keep search results private and eligible only in the supplied account
   // and date scope, including when the approval is resumed from the UI.
   if(openedMessage&&(!reviewedSubject||openedMessage!==true)||
      !/^(?:in:inbox )?after:\d{4}\/\d{2}\/\d{2} before:\d{4}\/\d{2}\/\d{2}$/.test(verifiedDateQuery??''))return null;
   // Re-derive the exact padded local day here, in the isolated world.
   // A syntactically valid date query from another day grants no body access.
   const requestedDay=new Date(today+'T00:00:00.000Z');
   if(!Number.isFinite(requestedDay.getTime())||requestedDay.toISOString().slice(0,10)!==today)return null;
   const stamp=()=>requestedDay.toISOString().slice(0,10).replaceAll('-','/');
   requestedDay.setUTCDate(requestedDay.getUTCDate()-1);
   const after=stamp();
   requestedDay.setUTCDate(requestedDay.getUTCDate()+3);
   const derived=(verifiedDateQuery?.startsWith('in:inbox ')?'in:inbox ':'')+'after:'+after+' before:'+stamp();
   if(verifiedDateQuery!==derived)return null;
   try{if(decodeURIComponent(match[1].replaceAll('+',' '))!==verifiedDateQuery)return null}catch{return null}
  }
 }
 const main=document.querySelector('main,[role="main"]');
 if(!main)return null;
 const visible=(el:Element)=>{
  const box=el.getBoundingClientRect();
  return !!box.width&&!!box.height&&getComputedStyle(el).visibility==='visible'&&!el.closest('[hidden],[inert],[aria-hidden="true"]')&&
   (typeof el.checkVisibility!=='function'||el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
 };
 const day=(date:Date)=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
 const read=(el:Element|null)=>el?.textContent?.replace(/\s+/g,' ').trim().slice(0,240)??'';
 const isCalendarDay=(value:string)=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const parsed=new Date(value+'T00:00:00.000Z');
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
 };
 if(!isCalendarDay(today))return null;
 // Relative labels are usable only while the request's calendar day still matches
 // this local document's calendar. They are not a fallback for bare clock times.
 const sameLocalDay=day(new Date())===today;
 const yesterday=new Date(today+'T00:00:00.000Z');
 yesterday.setUTCDate(yesterday.getUTCDate()-1);
 const yesterdayKey=yesterday.toISOString().slice(0,10);
 const dateKey=(raw:string,relative:boolean)=>{
  const relativeLabel=relative&&sameLocalDay&&/^(today|yesterday)(?:(?:[, ]+| at )(?:(?:0?[1-9]|1[0-2]):[0-5]\d(?:[:][0-5]\d)?\s*[ap]m|(?:[01]?\d|2[0-3]):[0-5]\d(?:[:][0-5]\d)?))?$/i.exec(raw);
  if(relativeLabel)return relativeLabel[1].toLowerCase()==='today'?today:yesterdayKey;
  if(isCalendarDay(raw))return raw;
  if(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(raw)){
   const time=new Date(raw.replace(' ','T'));
   return isCalendarDay(raw.slice(0,10))&&Number.isFinite(time.getTime())?day(time):undefined;
  }
  const stamp=raw.replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+/i,'');
  const english=stamp.match(/^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})(?:,| |$)/);
  const reversed=stamp.match(/^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})(?:,| |$)/);
  const month=(english?.[1]??reversed?.[2])?.toLowerCase();
  if(!month)return;
  const months=['january','february','march','april','may','june','july','august','september','october','november','december'];
  const index=months.findIndex(full=>full===month||full.slice(0,3)===month);
  if(index<0)return;
  const key=(english?.[3]??reversed?.[3])+'-'+String(index+1).padStart(2,'0')+'-'+(english?.[2]??reversed?.[1])?.padStart(2,'0');
  if(isCalendarDay(key))return key;
 };
 const named=new Map<string,string>();
 const semanticCandidates:MailBodyCandidate[]=[];
 let scanned=0,ambiguous=0,missingReceipt=0,missingDate=0,missingEmployer=0,conflictingDates=0,conflictingEmployers=0,unreadable=0,otherDateReceipts=0,verifiedReceiptRows=0;
 let rendered=0,duplicate=0,uninspected=0;

 const excluded={declined:0,recruiting:0,other:0};
 let hash=2166136261,rowHash=2166136261;
 const rowKeys:string[]=[];
 const fingerprint=(s:string)=>{for(const c of s)hash=Math.imul(hash^c.charCodeAt(0),16777619)};
 type BodySource={row:Element;node:Element;subject:string;body:string;parts:string[];structured:string[];structuredConflict:boolean;structuredReceipt:boolean};
 const bodySources=new Map<Element,BodySource>();
 let visibleBodies:number|undefined;
 if(openedMessage){
  const headings=[...main.querySelectorAll('h2.hP,.hP[role="heading"]')].filter(visible);
  const bodies=[...main.querySelectorAll('.a3s.aiL')].filter(node=>visible(node)&&!node.closest('blockquote,.gmail_quote,[data-private],[data-sensitive]'));
  if(headings.length!==1||!bodies.length||(!visibleThread&&bodies.length!==1)||bodies.length>12)return null;
  const subject=read(headings[0]);
  if(!subject||reviewedSubject!=null&&subject!==reviewedSubject)return null;
  if(visibleThread)visibleBodies=bodies.length;
  const byId=new Set<string>();
  // Verify the whole bounded candidate set before reading any body. A reused
  // identity or nested message containers make the source scope ambiguous.
  const messages=bodies.map(node=>({node,row:node.closest('[data-message-id]')}));
  for(const {node,row} of messages){
   if(!row||!main.contains(row))return null;
   const id=row.getAttribute('data-message-id');
   if(visibleThread){
    if(!id||id.length>160||byId.has(id)||messages.some(other=>other.node!==node&&other.row&&
       (row.contains(other.row)||other.row.contains(row))))return null;
    byId.add(id);
   }
   if(id&&id.length<=160)fingerprint(JSON.stringify(['message',id]));
  }
  for(const {node,row} of messages.slice(0,3)){
   if(!row)return null;
   if(reviewedSender!=null){
    // An SPA can change the thread route before rendering the new message.
    // Same-subject stale content is not proof of the distinct approved sender.
    const senders=[...row.querySelectorAll('.gD,[data-message-sender]')].filter(el=>!node.contains(el)&&visible(el));
    const sender=senders.length===1?(senders[0].textContent??'').normalize('NFKC').replace(/\s+/g,' ').trim():null;
    if(sender!==reviewedSender)return null;
   }
   // Read only the already expanded message. Exclude quoted history, hidden
   // sections, links, attachments and interactive controls before looking for evidence.
   const exclusion='blockquote,.gmail_quote,.gmail_signature,[hidden],[aria-hidden="true"],[data-private],[data-sensitive],a[href],form,input,textarea,script,style,iframe';
   const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
   const parts:string[]=[],blocks=new Map<Element,string[]>(),omitted=new Set<Element>();
   let chars=0,visited=0,next:Node|null;
   while((next=walker.nextNode())){
    if(++visited>500||parts.length>=140||chars>=2400)return null;
    const parent=next.parentElement;
    if(!parent)continue;
    const definition=parent.closest('dt,dd');
    const group=definition??parent.closest('p,li,td,th,div,section,h1,h2,h3,h4,[role="heading"]')??parent;
    const hidden=parent.closest(exclusion);
    if(hidden||!visible(parent)){
     if((hidden&&hidden!==group&&group.contains?.(hidden))||!hidden&&!visible(parent))omitted.add(group);
     continue;
    }
    const text=(next.textContent??'').replace(/\s+/g,' ').trim();
    if(text.length+chars>2400)return null;
    if(text){
     const values=blocks.get(group)??[];values.push(text);blocks.set(group,values);
     parts.push(text);chars+=text.length+1;
    }
   }
   if(!parts.length)return null;
   // A structured receipt supplies an explicit employer *and* status from
   // the same rendered details section. Join only visible text within that
   // section and original field/row, never adjacent headings, footers or quotes.
   const renderedBlocks=[...blocks].filter(([group])=>!omitted.has(group))
    .map(([group,values])=>({group,text:values.join(' ')}));
   const structured:string[]=[];
   let structuredConflict=false,structuredReceipt=false;
   const sections=new Map<Element,{headings:string[];fields:Map<Element,string[]>;definitions:Map<Element,string[]>}>();
   const textByGroup=new Map(renderedBlocks.map(({group,text})=>[group,text]));
   const invalidDefinitionChild='dl,table,section,[role="region"],h1,h2,h3,h4,[role="heading"]';
   for(const {group,text} of renderedBlocks){
    const section=group.closest('section,[role="region"]');
    if(!section||section===node||!node.contains(section))continue;
    const proof=sections.get(section)??{headings:[],fields:new Map<Element,string[]>(),definitions:new Map<Element,string[]>()};
    if(group.matches('h1,h2,h3,h4,[role="heading"]'))proof.headings.push(text);
    else if(group.matches('dt')){
     // Native definition rows are common in ATS receipts. Pair only one
     // visible term with its own adjacent value in the same list/group;
     // never combine separate lists, grouped terms or hidden content.
     const list=group.closest('dl'),parent=group.parentElement,value=group.nextElementSibling;
     const rawPair=parent===list&&group.previousElementSibling?.localName!=='dt'&&value?.nextElementSibling?.localName!=='dd';
     const wrappedPair=parent?.localName==='div'&&parent.parentElement===list&&parent.children.length===2;
     if(list&&section.contains(list)&&!list.parentElement?.closest('dl')&&(rawPair||wrappedPair)&&value?.localName==='dd'&&value.parentElement===parent&&
        !group.querySelector(invalidDefinitionChild)&&!value.querySelector(invalidDefinitionChild)&&visible(group)&&visible(value)){
      const evidence=textByGroup.get(value);
      if(evidence){
       const prior=proof.definitions.get(list)??[];
       prior.push(text.replace(/:\s*$/,'')+': '+evidence);
       proof.definitions.set(list,prior);
      }
     }
    }
    else if(!group.closest('dl')){
     const field=group.closest('tr')??group;
     if(section.contains(field)){
      const fragments=proof.fields.get(field)??[];
      fragments.push(text);proof.fields.set(field,fragments);
     }
    }
    sections.set(section,proof);
   }
   const readFields=(texts:readonly string[])=>{
    const employers:string[]=[],statuses:string[]=[];
    for(const text of texts){
     const employer=/^(?:employer|company|hiring organi[sz]ation)\s*:\s*(.{2,80})$/iu.exec(text)?.[1];
     const status=/^(?:application |submission )?status\s*:\s*(.{1,80})$/i.exec(text)?.[1];
     if(employer)employers.push(employer);
     if(status)statuses.push(status);
    }
    const confirmed=/^(?:successfully )?(?:submitted|received)[.!]?$/i;
    if(employers.length&&statuses.some(status=>confirmed.test(status)))structuredReceipt=true;
    if(employers.length&&statuses.length&&(employers.length!==1||statuses.length!==1||
       !confirmed.test(statuses[0])))structuredConflict=true;
    else if(employers.length===1&&statuses.length===1)structured.push(employers[0]);
   };
   for(const {headings,fields,definitions} of sections.values()){
    if(headings.length!==1||!/^(?:job )?(?:application|submission) (?:confirmation|details|summary)$/i.test(headings[0]))continue;
    readFields([...fields].map(([field,fragments])=>field.matches('tr')&&fragments.length===2?
     fragments[0]+': '+fragments[1]:fragments.join(' ')));
    for(const detail of definitions.values())readFields(detail);
   }
   bodySources.set(row,{row,node,subject,body:parts.join(' '),parts:renderedBlocks.map(({text})=>text),structured,structuredConflict,structuredReceipt});
  }
 }
 if(progressive&&[...main.querySelectorAll('.a3s.aiL')].some(visible))return null;
 const candidates:{node:HTMLAnchorElement;review:UnreadReview}[]=[];
 const rowUrls=new Map<string,number>();
 const rows:{row:Element;subject:string;snippet:string;threadId:string;sender?:string;position:number}[]=[];
 const rowCounts=new Map<string,number>();
 for(const row of openedMessage?bodySources.keys():main.querySelectorAll('tr.zA,[role="row"]')){
  if(!visible(row))continue;
  const bodySource=bodySources.get(row);
  // Gmail roles can include headers and grid layout. Count a real thread row
  // even when its subject did not render, but don't count unrelated grid rows.
  const subjectNode=row.querySelector('.bog,.y6 span,[data-thread-subject]');
  const subject=bodySource?.subject??read(subjectNode);
  const thread=row.querySelector('[data-legacy-thread-id]');
  const flagged=bodySource||row.matches?.('tr.zA,[data-thread-id],[data-legacy-thread-id],[data-unread]')||
   thread||row.querySelector('.bog,.y6,.y2,.xW,a[href*="#inbox/"],a[href*="#all/"]');
  if(!flagged&&!subject)continue;
  if(progressive){
   const anchor=subjectNode?.closest('a[href]');
   if(anchor instanceof HTMLAnchorElement)rowUrls.set(anchor.href,(rowUrls.get(anchor.href)??0)+1);
  }
  // Read at most 150 row previews. Keep counting only a bounded number of
  // rendered rows so unusually large or hostile lists cannot hide omissions.
  if(++rendered>300){uninspected++;break}
  if(rendered>150){uninspected++;continue}
  const snippet=bodySource?.body??read(row.querySelector('.y2'));
  const threadId=thread?.getAttribute?.('data-legacy-thread-id')?.slice(0,100)||
   row.getAttribute?.('data-legacy-thread-id')?.slice(0,100)||row.getAttribute?.('data-thread-id')?.slice(0,100)||'';
  if(threadId)rowCounts.set(threadId,(rowCounts.get(threadId)??0)+1);
  const senders=new Map<string,string>();
  if(!openedMessage)for(const node of Array.from(row.querySelectorAll('.yP,.zF,[data-thread-sender]')).slice(0,6)){
   if(typeof node.getBoundingClientRect!=='function'||!visible(node))continue;
   const value=(node.textContent??'').normalize('NFKC').replace(/\s+/g,' ').trim();
   // Plain rendered display name only; never expose a sender address or read it as an employer.
   if(/^\p{L}[\p{L}\p{M}\p{N} &.'’(),_-]{0,79}$/u.test(value))
    senders.set(value.toLowerCase(),value);
  }
  const sender=senders.size===1?[...senders.values()][0]:undefined;
  rows.push({row,subject,snippet,threadId,sender,position:rendered});
 }
 for(const {row,subject,snippet,threadId,sender,position} of rows){
  const bodySource=bodySources.get(row);
  // Stale or duplicate DOM copies can disagree. Neither copy may establish
  // employer evidence, and no stable thread ID leaves this isolated capture.
  fingerprint(threadId+'\u001f'+subject+'\u001f'+snippet+'\u001f'+(sender??'')+'\u001e');
  rowKeys.push(JSON.stringify([threadId,subject]));
  if(!subject){unreadable++;uninspected++;continue}
  if(threadId&&(rowCounts.get(threadId)??0)>1){duplicate++;uninspected++;continue}
  scanned++;
  const keys=new Set<string>(), dateProof:string[]=[];
  const dateNodes=row.querySelectorAll(openedMessage?'time[datetime],.g3':'time[datetime],.xW,.xW [title],.xW [aria-label]');
  // Refuse dense or injected date metadata instead of silently ignoring evidence after the cap.
  const tooManyDateNodes=dateNodes.length>12;
  for(const node of Array.from(dateNodes).slice(0,12)){
   if(bodySource?.node.contains(node)||node.closest?.('.bog,.y2,[data-thread-subject],blockquote,.gmail_quote,[data-private],[data-sensitive]')||
      typeof node.getBoundingClientRect==='function'&&!visible(node))continue;
   const timestampLabel=!!node.closest?.(openedMessage?'.g3':'.xW');
   const direct=timestampLabel?Array.from(node.childNodes).filter(child=>child.nodeType===3).map(child=>child.textContent).join(' '):'';
   const observe=(kind:string,value:string,relative:boolean)=>{
    const raw=value.trim().replace(/\s+/g,' ');
    if(!raw||raw.length>130)return;
    fingerprint(kind+':'+raw+'\u001d');if(progressive)dateProof.push(kind+':'+raw);
    const key=dateKey(raw,relative);
    if(key)keys.add(key);
   };
   for(const attr of ['datetime','title','aria-label'])observe(attr,node.getAttribute(attr)??'',attr!=='datetime'&&timestampLabel);
   if(timestampLabel)observe('rendered',direct,true);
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
  // A failure or an explicitly pending submission is not a confirmation,
  // even if the subject has a receipt-shaped employer name. Do not let
  // an older positive quotation or structured field override this evidence.
  if(/\b(?:application (?:has not been|was not|is not|hasn't been|wasn't|isn't) (?:successfully )?(?:received|submitted)|(?:have not|haven't|did not|didn't) (?:yet )?received your (?:job )?application|(?:could not|couldn't|failed to) (?:receive|submit|process) (?:your |the )?(?:job )?application|application (?:could not be|couldn't be|failed to be) (?:received|submitted|processed)|application (?:is |was )?(?:pending submission|not yet submitted))\b/i.test(preview)){
   excluded.recruiting++;continue;
  }
  const receiptEvidence=!!bodySource?.structuredReceipt||/\b(?:thanks? for applying|thank you for (?:applying|your (?:job )?application)|application (?:received|submitted|confirmation)|we (?:have )?(?:successfully )?received your (?:job )?application|your (?:job )?application (?:to|at|with) .{2,80}? (?:has been|was|is) (?:successfully )?(?:received|submitted))\b/i.test(bodySource?snippet:preview)||
   !!bodySource&&/\byour (?:job )?application (?:has been|was|is) (?:successfully )?(?:received by|submitted to)\b/i.test(snippet);
  // A neutral application-specific subject can conceal a full receipt in
  // its body. It is only a candidate for individually approved inspection,
  // never evidence of successful submission or of an employer.
  const possibleReceipt=!openedMessage&&!receiptEvidence&&
   /^(?:your (?:job )?application|(?:job )?application (?:receipt|acknowledg(?:e)?ment)|candidate portal receipt)[.!]?$/i.test(subject.trim());
  const semanticCandidate=allowSemantic&&bodySource&&!!row.getAttribute('data-message-id')&&
   row.getAttribute('data-message-id')!.length<=160&&!bodySource.structuredConflict&&
   bodySource.parts.some(text=>/\b(?:hiring (?:organisation|organization|company|employer)|prospective employer|organisation hiring|organization hiring)\s*[:–—-]/i.test(text));
  if(/\bjobs? alert\b/i.test(subject)||!receiptEvidence&&!possibleReceipt&&!semanticCandidate){
   excluded.other++;continue;
  }
  const considerReview=()=>{
   if(!progressive||subject.length>160||row.closest('[aria-busy="true"]'))return;
   const anchor=row.querySelector('.bog,.y6 span,[data-thread-subject]')?.closest('a[href]');
   if(!(anchor instanceof HTMLAnchorElement)||!row.contains(anchor)||!visible(anchor)||
      anchor.hasAttribute('download')||anchor.target&&anchor.target!=='_self')return;
   const url=anchor.href;
   const mailbox=expectedUrl.replace(/\/p[1-9]\d*$/,'');
   if(!url.startsWith(mailbox+'/')||!/^[a-z0-9_-]{8,120}$/i.test(url.slice(mailbox.length+1)))return;
   // Ephemeral exact preview snapshot, including the location and display
   // name shown for disambiguation. A changed sender or position voids consent.
   const binding=JSON.stringify([threadId,snippet,dateProof,row.matches('.zE,[data-unread="true"]'),sender??null,position]);
   const previewContext=sender?{sender,row:position}:undefined;
   candidates.push({node:anchor,review:{url,subject,binding,...previewContext?{previewContext}:{}}});
  };
  // A bare clock time or conflicting dates cannot verify the requested day.
  const key=keys.size===1&&!tooManyDateNodes?[...keys][0]:undefined;
  if(key&&key!==today){if(receiptEvidence)otherDateReceipts++;else excluded.other++;continue}
  if(possibleReceipt){
   ambiguous++;missingReceipt++;if(!key){missingDate++;if(keys.size>1)conflictingDates++}
   considerReview();continue;
  }
  if(!key){ambiguous++;missingDate++;if(keys.size>1)conflictingDates++;considerReview();continue}
  const employers=new Map<string,string>();
  const acceptEmployer=(name:string)=>{
   const company=name.replace(/[!.]+$/,'').trim();
   if(!company||!/^\p{L}[\p{L}\p{M}\p{N} &.'’()-]{1,79}$/u.test(company)||
    /\b(?:role|position|job|team|application|interview|http|received|submitted)\b/i.test(company)||
    /^(?:linkedin|indeed|workday|greenhouse|lever|naukri|ashby|smartrecruiters|the company|our company|us)$/i.test(company))return;
   employers.set(company.normalize('NFKC').toLowerCase(),company);
  };
  for(const name of bodySource?.structured??[])acceptEmployer(name);
  // Allow several independently phrased, local receipt assertions. A conflict
  // or an ATS standing in for the employer leaves the row unverified.
  const surfaces=bodySource?bodySource.parts:[subject,snippet];
  for(const text of surfaces){
   const names=[
    ...text.matchAll(/\b(?:thanks? for applying|thank you for (?:applying|your (?:job )?application)|we (?:have )?(?:successfully )?received your (?:job )?application) (?:to|at|with) (.{2,80}?)(?=[.!?](?:\s|$)|\s+for\s+(?:the|a|an)\b|$)/gi),
    ...text.matchAll(/^(?:(?:job )?application (?:received|submitted|confirmation))\s*[:|–-]\s*(.{2,80})$/gi),
    ...text.matchAll(/\byour (?:job )?application (?:to|at|with) (.{2,80}?) (?:has been|was|is) (?:successfully )?(?:received|submitted)\b/gi),
    ...(bodySource?text.matchAll(/\byour (?:job )?application (?:has been|was|is) (?:successfully )?(?:received by|submitted to) (.{2,80}?)(?=[.!?](?:\s|$)|\s+for\s+(?:the|a|an)\b|$)/gi):[]),
   ];
   for(const name of names)acceptEmployer(name[1]);
  }
  if(semanticCandidate&&employers.size===0&&key===today&&semanticCandidates.length<3){
   const excerpts=bodySource.parts.filter(part=>/\b(?:application|applying|employer|hiring|recruitment|organisation|organization)\b/i.test(part));
   if(excerpts.length&&excerpts.length<=8&&excerpts.every(part=>part.length<=360))
    semanticCandidates.push({day:key,excerpts});
  }
  if(employers.size!==1||bodySource?.structuredConflict||!receiptEvidence){
   ambiguous++;missingEmployer++;if(employers.size>1||bodySource?.structuredConflict)conflictingEmployers++;considerReview();continue;
  }
  verifiedReceiptRows++;
  for(const [id,company] of employers)named.set(id,company);
 }
 const next=openedMessage?[]:[...document.querySelectorAll<HTMLElement>('[role="button"],button')].filter(el=>visible(el)&&
  !el.matches('[disabled],[aria-disabled="true"]')&&[el.getAttribute('aria-label'),el.getAttribute('data-tooltip'),el.getAttribute('title')].some(label=>!!label&&/^(?:older|next page|older messages)$/i.test(label.trim())));
 const rangeText=openedMessage?'':read(document.querySelector('.Dj'));
 const match=/^(\d{1,3}(?:,\d{3})*|\d+)\s*[-–]\s*(\d{1,3}(?:,\d{3})*|\d+)\s+of\s+(\d{1,3}(?:,\d{3})*|\d+|many)$/i.exec(rangeText);
 const first=match?Number(match[1].replace(/,/g,'')):0,last=match?Number(match[2].replace(/,/g,'')):0;
 const claimedTotal=match&&!/^many$/i.test(match[3])?Number(match[3].replace(/,/g,'')):undefined;
 const range=Number.isSafeInteger(first)&&Number.isSafeInteger(last)&&first>=1&&last>=first&&
  (claimedTotal===undefined||Number.isSafeInteger(claimedTotal)&&claimedTotal>=last)?
  {first,last,...claimedTotal===undefined?{}:{total:claimedTotal}}:undefined;
 const expected=range?last-first+1:undefined;
 if(expected!==undefined)uninspected=Math.max(uninspected,expected-scanned);
 const hasMore=uninspected>0||next.length>0||!!range&&(range.total===undefined||last<range.total);
 if(main.closest('[aria-busy="true"]')||[...main.querySelectorAll('[aria-busy="true"]')].some(visible))return null;
 if(!rendered&&expected===undefined&&
   ![...main.querySelectorAll('[role="status"]')].some(el=>visible(el)&&/^(?:No conversations|No messages match your search|Your (?:inbox|[a-z ]+ tab) is empty)[.!]?$/i.test(read(el))))return null;
 fingerprint(rangeText+'|'+rendered+'|'+uninspected);
 const page=String(hash>>>0);
 for(const c of JSON.stringify(rowKeys.sort()))rowHash=Math.imul(rowHash^c.charCodeAt(0),16777619);
 const result={companies:[...named.values()].slice(0,30),...(semanticCandidates.length?{semanticCandidates}:{}),scanned,ambiguous,missingReceipt,missingDate,missingEmployer,conflictingDates,conflictingEmployers,unreadable,otherDateReceipts,verifiedReceiptRows,excluded,hasMore:hasMore||named.size>30||visibleBodies!==undefined&&visibleBodies>scanned,...visibleBodies===undefined?{}:{visibleBodies},fingerprint:page,rowFingerprint:String(rowHash>>>0),coverage:{rendered,uninspected,duplicate,...range?{range,expected}:{}}};
 if(progressive){
  if(rendered>150)return null;
  const bySubject=new Map<string,typeof candidates>();
  const subjectKey=(value:string)=>value.normalize('NFKC').toLowerCase();
  for(const candidate of candidates){
   const key=subjectKey(candidate.review.subject),group=bySubject.get(key)??[];
   group.push(candidate);bySubject.set(key,group);
  }
  const unique=candidates.filter(({review})=>{
   if(rowUrls.get(review.url)!==1)return false;
   const group=bySubject.get(subjectKey(review.subject))??[];
   if(group.length===1)return true;
   // Same-subject ATS receipts are reviewable only when every competing row
   // exposes a distinct, human-readable sender. The exact link/row is still
   // the sole execution authority, never the sender text.
   const labels=group.map(candidate=>candidate.review.previewContext?.sender.toLowerCase());
   return labels.every(Boolean)&&new Set(labels).size===group.length;
  }).map(candidate=>{
   if((bySubject.get(subjectKey(candidate.review.subject))?.length??0)<2)return candidate;
   return {...candidate,review:{...candidate.review,bindBodySender:true as const}};
  });
  const approved=progressive.approved;
  if(!approved){
   const selected=unique.slice(0,progressive.limit).map(candidate=>candidate.review);
   if(!selected.length)return result;
   return {...result,review:{kind:'shortlist',reviews:selected}};
  }
  const picked=unique.find(({review})=>review.url===approved.url&&review.subject===approved.subject&&review.binding===approved.binding&&review.bindBodySender===approved.bindBodySender);
  if(!picked)return null;
  if(progressive.inspectOnly)return {...result,review:{kind:'candidate',review:picked.review}};
  const {node}=picked,bounds=node.getBoundingClientRect();
  const hit=document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2);
  if(!hit||!node.contains(hit))return null;
  node.click();
  return {...result,review:{kind:'clicked'}};
 }
 if(advanceFrom!=null){
  if(advanceFrom!==page||next.length!==1||uninspected||named.size>30)return null;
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

export function requestsAmbiguousApplicationReview(raw:string){
 const match=/^(?:(?:please|could you|can you) )*(?:review|check) (one|an?|two|three|[1-3]) ambiguous gmail application (receipt|confirmation)(s?)[.!?]*$/i.exec(raw.trim());
 if(!match)return;
 const count=/^(?:two|2)$/i.test(match[1])?2:/^(?:three|3)$/i.test(match[1])?3:1;
 return (count===1)===!match[3]?count:undefined;
}

/** Local inbox only. Approval rebinds the exact visible unread row before one
 * native click. No arbitrary selector or URL is supplied by inference. */
export function captureUnreadApplicationReview(expectedUrl:string,approved?:UnreadReview|null,limit=1,inspectOnly=false):
 ReviewCapture|null{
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
  if(!subject||!/\b(?:thanks? for applying|thank you for (?:applying|your (?:job )?application)|application (?:received|submitted|confirmation)|we (?:have )?(?:successfully )?received your (?:job )?application|your (?:job )?application (?:to|at|with) .{2,80}? (?:has been|was|is) (?:successfully )?(?:received|submitted))\b/i.test(subject)||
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
