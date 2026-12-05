import {describe,expect,it,vi} from 'vitest';
import {applicationEvidenceCriteria,applicationReviewLabel,captureApplicationEvidence,gmailApplicationQuestion,applicationMailboxAdvance,sameApplicationMailbox,mailboxPage,mailPreviewCount,nextApplicationEvidencePage,reconcilesApplicationPage,privateMailbox,requestsTodayApplications,requestsOpenApplicationMessage,requestsVisibleApplicationThread,requestsUnreadApplicationReview,requestsAmbiguousApplicationReview,verifiedApplicationReviewTargets} from './private-mail';
describe('local inbox preview',()=>{
 it('recognizes common count and preview requests without interpreting mutations',()=>{
  expect(mailPreviewCount('read first five mails')).toBe(5);
  expect(mailPreviewCount('Could you show me the latest 3 messages in my inbox?')).toBe(3);
  expect(mailPreviewCount('summarize 7 visible emails on this page')).toBe(7);
  for(const text of ['Read 11 emails','Delete first five mails','read five emails and reply','read five emails from Chrome'])expect(mailPreviewCount(text)).toBeNull();
 });
 it('matches mail documents by exact HTTPS origin',()=>{
  expect(privateMailbox('https://mail.google.com/mail/u/0/#inbox')).toBe(true);
  expect(privateMailbox('https://mail.google.com.example.org/')).toBe(false);
  expect(privateMailbox('https://accounts.google.com/')).toBe(false);
 });
});

it('checks local list rows below the viewport, filters applications, and binds the Older click',()=>{
 const element=(value='')=>({textContent:value,getBoundingClientRect:()=>({width:80,height:20,top:5000}),closest:()=>null});
 const rows=[
  ['Itron Careers','Application update','Your application was received'],
  ['Itron sales','Product newsletter','New product'],
  ['Rubrik Careers','Job application update','Under review'],
 ].map(([sender,subject,snippet])=>({...element(),querySelector:(q:string)=>element(q.startsWith('.yP')?sender:q.startsWith('.bog')?subject:snippet)}));
 const click=vi.fn();
 const older={...element(),click,getAttribute:(k:string)=>k==='aria-label'?'Older':null,matches:()=>false};
 const url='https://mail.google.com/mail/u/0/#inbox';
 const list={closest:()=>null,querySelectorAll:(q:string)=>q.startsWith('tr.')?rows:[]};
 vi.stubGlobal('location',{origin:'https://mail.google.com',href:url});
 vi.stubGlobal('document',{querySelector:(q:string)=>q.startsWith('main')?list:null,querySelectorAll:()=>[older]});
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
 try{
  const search={query:'Itron',application:true};
  const result=mailboxPage(url,search);
  expect(result).toMatchObject({scanned:3,next:true,total:1,matches:[{subject:'Application update'}]});
  expect(mailboxPage(url,search,true,'wrong')).toBeNull();
  expect(click).not.toHaveBeenCalled();
  expect(mailboxPage(url,search,true,result?.page??null)).toMatchObject({next:true});
  expect(click).toHaveBeenCalledOnce();
 }finally{vi.unstubAllGlobals()}
});

it('treats a company-name output request as part of a read-only dated scan',()=>{
 expect(requestsTodayApplications("check today's job application confirmation emails, and list the company names.")).toBe(true);
 expect(requestsTodayApplications('check in which companies I applied today for job')).toBe(true);
 expect(requestsTodayApplications('Check my emails and tell me which companies I applied to today.')).toBe(true);
 expect(requestsTodayApplications('Check my emails and tell me which companies I applied to today and open all of them.')).toBe(false);
 expect(requestsTodayApplications("check today's job application confirmation emails and forward them")).toBe(false);
 expect(requestsTodayApplications("check today's job application confirmation emails and list the company names and email them")).toBe(false);
});

it('uses full date attributes and explicit preview employer evidence, without guessing bare times or ATS names',()=>{
 const url='https://mail.google.com/mail/u/0/#inbox';
 const el=(textContent='')=>({textContent,getBoundingClientRect:()=>({width:80,height:20}),closest:()=>null});
 const rows=[
 ['Application received','Thank you for applying to Example Labs for the developer position.','Thu, Dec 3, 2026, 9:10 AM'],
 ['Application confirmation','We have received your application with Acme Systems.','3 Dec 2026'],
 ['Thank you for applying to Older Corp','Receipt','Dec 2, 2026'],
 ['Thank you for applying to Unknown Corp','Receipt','9:30 AM'],
 ['Application received: Workday','Thank you for your application.','Dec 3, 2026'],
 ].map(([subject,snippet,date])=>({...el(),querySelector:(q:string)=>el(q.startsWith('.bog')?subject:q==='.y2'?snippet:''),
 querySelectorAll:()=>[{getAttribute:(attr:string)=>attr==='aria-label'?date:null}]}));
 const main={closest:()=>null,querySelectorAll:(q:string)=>q.startsWith('tr.')?rows:[]};
 vi.stubGlobal('location',{origin:'https://mail.google.com',href:url});
 vi.stubGlobal('document',{querySelector:(q:string)=>q.startsWith('main')?main:null,querySelectorAll:()=>[]});
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
 try{expect(captureApplicationEvidence(url,'2026-12-03')).toMatchObject({companies:['Example Labs','Acme Systems'],scanned:5,ambiguous:2,missingDate:1,missingEmployer:1,otherDateReceipts:1,verifiedReceiptRows:2,hasMore:false})}
 finally{vi.unstubAllGlobals()}
});

it('separates rejections and recruiter follow-ups from receipts, and detects changed previews before wiring Older',()=>{
 const url='https://mail.google.com/mail/u/0/#inbox',day='2026-12-03';
 const visible={getBoundingClientRect:()=>({width:80,height:20}),closest:()=>null};
 const messages=[
  {id:'thread-1',subject:'Application received: Good Company',snippet:'Thank you for applying to Good Company.'},
  {id:'thread-2',subject:'Application received: RejectCo',snippet:'We received your application but are not moving forward.'},
  {id:'thread-3',subject:'Application received: AlmostCo',snippet:'Thank you for your application. Please complete your application.'},
  {id:'thread-4',subject:'Recruiter · hello',snippet:'Are you interested in this role?'},
  {id:'thread-5',subject:'Sale',snippet:'A new laptop'},
 ];
 const rows=messages.map(message=>({...visible,querySelector:(q:string)=>q.startsWith('.bog')?{textContent:message.subject}:
  q==='.y2'?{textContent:message.snippet}:{getAttribute:()=>message.id},
  querySelectorAll:()=>[{getAttribute:(k:string)=>k==='datetime'?day:null}]}));
 const main={closest:()=>null,querySelectorAll:(q:string)=>q.startsWith('tr.')?rows:[]};
 const click=vi.fn();
 const older={...visible,click,matches:()=>false,getAttribute:(s:string)=>s==='aria-label'?'Older':null};
 vi.stubGlobal('location',{origin:'https://mail.google.com',href:url});
 vi.stubGlobal('document',{querySelector:(q:string)=>q.startsWith('main')?main:null,querySelectorAll:()=>[older]});
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
 try{
  const first=captureApplicationEvidence(url,day)!;
  expect(first).toMatchObject({companies:['Good Company'],scanned:5,ambiguous:0,excluded:{declined:1,recruiting:2,other:1}});
  expect(JSON.stringify(first)).not.toMatch(/RejectCo|AlmostCo|thread-2|not moving forward/);
  messages[0].snippet='Are you interested in this role?';
  expect(captureApplicationEvidence(url,day,first.fingerprint)).toBeNull();
  expect(click).not.toHaveBeenCalled();
  const second=captureApplicationEvidence(url,day)!;
  expect(second.companies).toEqual([]);
  expect(captureApplicationEvidence(url,day,second.fingerprint)).toMatchObject({advanced:true});
  expect(click).toHaveBeenCalledExactlyOnceWith();
 }finally{vi.unstubAllGlobals()}
});

it('labels a local approval using the sender and observed position without exposing the thread route',()=>{
 const url='https://mail.google.com/mail/u/0/#inbox/privateReceiptId';
 const candidate={url,subject:'We received your application',previewContext:{sender:'Example Hiring',row:4}};
 expect(applicationReviewLabel(candidate,'https://mail.google.com/mail/u/0/#inbox/p2'))
  .toBe('We received your application · From Example Hiring · Row 4 on Gmail page 2');
 expect(applicationReviewLabel({url,subject:candidate.subject},'https://mail.google.com/mail/u/0/#inbox')).toBe(candidate.subject);
});

it('requires an explicit open Gmail confirmation request without unrelated effects',()=>{
 expect(requestsOpenApplicationMessage('Check this Gmail message for an application confirmation')).toBe(true);
 expect(requestsOpenApplicationMessage("Read the open Gmail email for today's job application receipt.")).toBe(true);
 for(const request of ['Check Gmail for confirmations','Check this Gmail email for a job application receipt and forward it',
  'Read the open email for a job application receipt','Do not check this Gmail message for a job application confirmation']){
  expect(requestsOpenApplicationMessage(request)).toBe(false);
 }
});

it('requires explicit visible-thread scope and does not authorize opening unread bodies',()=>{
 expect(requestsVisibleApplicationThread("Check visible messages in this Gmail thread for today's application confirmations")).toBe(true);
 expect(requestsVisibleApplicationThread("Please inspect the already expanded message bodies in the open Gmail thread for job application receipts")).toBe(true);
 for(const request of ["Read all messages in this Gmail thread for application confirmations",
  "Check visible messages in this Gmail thread for application confirmations and mark them unread",
  "Check this Gmail message for an application receipt",
  "Open visible messages in this Gmail thread for application confirmations"]){
  expect(requestsVisibleApplicationThread(request)).toBe(false);
 }
});

it('only accepts body evidence from one open message with an independent visible header date',()=>{
 const day='2026-12-03',url='https://mail.google.com/mail/u/0/#inbox/threadFixture01';
 const render={getBoundingClientRect:()=>({width:80,height:20}),closest:()=>null};
 let headerDate=true,bodyReceipt=true,extraBody=false;
 const quotedParent={...render,closest:(s:string)=>s.includes('.gmail_quote')?{}:null};
 const bodyDate={...render,getAttribute:(a:string)=>a==='datetime'?day:null};
 const date={...render,getAttribute:(a:string)=>a==='datetime'?day:null};
 const row={...render,getAttribute:(a:string)=>a==='data-message-id'?'message-fixture':null,querySelector:()=>null,querySelectorAll:()=>headerDate?[date,bodyDate]:[bodyDate]};
 const body={...render,closest:(s:string)=>s==='[data-message-id]'?row:null,contains:(n:unknown)=>n===bodyDate};
 const main={...render,contains:(n:unknown)=>n===row,querySelectorAll:(s:string)=>s.startsWith('h2')?
  [{...render,textContent:'Application received: Obsolete Corp'}]:s==='.a3s.aiL'?(extraBody?[body,body]:[body]):[]};
 vi.stubGlobal('location',{origin:'https://mail.google.com',href:url});
 vi.stubGlobal('NodeFilter',{SHOW_TEXT:4});
 vi.stubGlobal('document',{querySelector:(s:string)=>s.startsWith('main')?main:null,querySelectorAll:()=>[],
  createTreeWalker:()=>{
   const nodes=[
    {parentElement:render,textContent:bodyReceipt?'Thank you for applying to Current Corp for the developer role.':'General company update'},
    {parentElement:quotedParent,textContent:'Thank you for applying to Quoted Corp for the developer role.'},
   ];return {nextNode:()=>nodes.shift()??null};
  },
 });
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
 try{
  const result=captureApplicationEvidence(url,day,null,true);
  expect(result).toMatchObject({companies:['Current Corp'],scanned:1});
  expect(captureApplicationEvidence(url,day,null,true,'Application confirmation for another thread')).toBeNull();
  expect(captureApplicationEvidence(url,day,null,true,'Application received: Obsolete Corp')).toMatchObject({companies:['Current Corp']});
  expect(JSON.stringify(result)).not.toMatch(/Obsolete Corp|Quoted Corp|developer role/);
  headerDate=false;
  expect(captureApplicationEvidence(url,day,null,true)).toMatchObject({companies:[],missingDate:1});
  headerDate=true;bodyReceipt=false;
  expect(captureApplicationEvidence(url,day,null,true)).toMatchObject({companies:[]});
  extraBody=true;
  expect(captureApplicationEvidence(url,day,null,true)).toBeNull();
 }finally{vi.unstubAllGlobals()}
});

it('binds review authority to one explicitly requested unread confirmation',()=>{
 expect(requestsUnreadApplicationReview('Review one unread Gmail application confirmation')).toBe(1);
 expect(requestsUnreadApplicationReview('Could you check an unread Gmail application receipt?')).toBe(1);
 expect(requestsUnreadApplicationReview('Review unread Gmail application confirmations')).toBeUndefined();
 expect(requestsUnreadApplicationReview('Check an unread Gmail application receipt and forward it')).toBeUndefined();
 expect(requestsUnreadApplicationReview('Do not review an unread Gmail application receipt')).toBeUndefined();
 expect(requestsUnreadApplicationReview('Review two unread Gmail application confirmations')).toBe(2);
 expect(requestsUnreadApplicationReview('Review 3 unread Gmail application receipts')).toBe(3);
 expect(requestsUnreadApplicationReview('Review four unread Gmail application receipts')).toBeUndefined();
});


it('grounds the named Gmail application scan without authorizing unrelated mail effects',()=>{
 expect(gmailApplicationQuestion('Check Gmail and tell me which companies I applied to today.')).toBe('tell me which companies I applied to today.');
 expect(gmailApplicationQuestion('Could you look in my Gmail inbox, and show me which employers I applied to today?')).toBeDefined();
 for(const goal of ['Check Outlook and tell me which companies I applied to today','Check Gmail and forward receipts to someone',
  'Never check Gmail and tell me which companies I applied to today','Check Gmail and tell me which companies I applied to today and open them'])
  expect(gmailApplicationQuestion(goal)).toBeUndefined();
});

it('permits only pagination in the same Gmail account and list view',()=>{
 const source='https://mail.google.com/mail/u/0/#inbox';
 expect(sameApplicationMailbox(source,source)).toBe(true);
 expect(sameApplicationMailbox(source,source+'/p2')).toBe(true);
 expect(sameApplicationMailbox('https://mail.google.com/mail/u/0/',source)).toBe(true);
 for(const target of [source.replace('/0/','/1/'),source+'/a-thread-123',source.replace('#inbox','#all'),
  'https://mail.google.com.example/mail/u/0/#inbox'])
  expect(sameApplicationMailbox(source,target)).toBe(false);
});

it('binds a full mailbox navigation to the exact next page in the same account',()=>{
 const root='https://mail.google.com/mail/u/0/';
 expect(applicationMailboxAdvance(root,root+'page2',1)).toBe('exact_next_route');
 expect(applicationMailboxAdvance(root+'#inbox',root+'#inbox/p2',1)).toBe('exact_next_route');
 expect(applicationMailboxAdvance(root,root+'page3',1)).toBeUndefined();
 expect(applicationMailboxAdvance(root,root.replace('/0/','/1/')+'page2',1)).toBeUndefined();
});

it('creates only the bounded local read criteria, not authorization for additional mailbox effects',()=>{
 expect(applicationEvidenceCriteria("Please tell me which companies I applied to today")).toEqual({
  date:'today',evidenceType:'application_confirmation',requestedFields:['company_name'],deduplicate:true
 });
 for(const text of [
  "Tell me which companies I applied to today, open the first receipt",
  "Check which employers I applied to yesterday",
  "Find today's application confirmations and list company names and reply to them",
 ])expect(applicationEvidenceCriteria(text)).toBeUndefined();
});

it('binds Gmail pagination to an adjacent visible range when the source supplied one',()=>{
 const result={companies:[],scanned:2,ambiguous:0,hasMore:true,fingerprint:'fingerprint'};
 const page=(first:number,last:number,total?:number)=>({...result,coverage:{rendered:2,uninspected:0,duplicate:0,
  range:{first,last,total}}});
 expect(nextApplicationEvidencePage(page(1,2,6),page(3,4,6))).toBe(true);
 expect(nextApplicationEvidencePage(page(1,2),page(3,4))).toBe(true);
 expect(nextApplicationEvidencePage(page(1,2,6),page(2,3,6))).toBe(false);
 expect(nextApplicationEvidencePage(page(1,2,6),page(5,6,6))).toBe(false);
 expect(nextApplicationEvidencePage(page(1,2,6),page(3,4,9))).toBe(false);
 expect(nextApplicationEvidencePage(page(1,2,6),result)).toBe(false);
 expect(nextApplicationEvidencePage(result,result)).toBe(true); // Caller still checks document and fingerprint.
});

it('requires an explicit bounded ambiguous Gmail review command',()=>{
 expect(requestsAmbiguousApplicationReview('Review one ambiguous Gmail application confirmation')).toBe(1);
 expect(requestsAmbiguousApplicationReview('Please check three ambiguous Gmail application receipts.')).toBe(3);
 for(const text of ['Review all ambiguous Gmail application confirmations',
  'Review one ambiguous Gmail application confirmation and reply',
  'Open an ambiguous Gmail application confirmation',
  'Review four ambiguous Gmail application confirmations'])expect(requestsAmbiguousApplicationReview(text)).toBeUndefined();
});

it('shortlists only exact independently revisit-able Gmail page and thread witnesses',()=>{
 const inbox='https://mail.google.com/mail/u/0/#inbox',last=inbox+'/p2';
 const candidate=(id:string)=>({url:inbox+'/'+id,subject:id,binding:'local witness'});
 const first={url:inbox,fingerprint:'1',routeBound:true,reviews:[candidate('threadKey01')]};
 const second={url:last,fingerprint:'2',routeBound:true,reviews:[candidate('threadKey02')]};
 const current={url:last,fingerprint:'2'};
 expect(verifiedApplicationReviewTargets([first,second],current)).toEqual([
  {pageUrl:inbox,review:first.reviews[0]},{pageUrl:last,review:second.reviews[0]},
 ]);
 expect(verifiedApplicationReviewTargets([{...first,routeBound:false},second],current).map(t=>t.review)).toEqual(second.reviews);
 expect(verifiedApplicationReviewTargets([first,{...second,url:inbox}],{url:inbox,fingerprint:'2'}).map(t=>t.review)).toEqual(second.reviews);
 expect(verifiedApplicationReviewTargets([first,{...second,reviews:first.reviews}],current)).toEqual([]);
 expect(verifiedApplicationReviewTargets([{...first,url:inbox.replace('/0/','/1/')},second],current).map(t=>t.review)).toEqual(second.reviews);
});

it('cannot reconcile a possible Older click from toolbar metadata without different rows and exact range',()=>{
 const evidence={companies:[],scanned:2,ambiguous:0,hasMore:true,fingerprint:'source'};
 const source={...evidence,rowFingerprint:'rows-1',coverage:{rendered:2,duplicate:0,uninspected:0,range:{first:1,last:2,total:4}}};
 const adjacent={...source,fingerprint:'new-toolbar',coverage:{...source.coverage,range:{first:3,last:4,total:4}}};
 expect(reconcilesApplicationPage(source,adjacent)).toBe(false);
 expect(reconcilesApplicationPage(source,{...adjacent,rowFingerprint:'rows-2'})).toBe(true);
 expect(reconcilesApplicationPage(source,{...adjacent,rowFingerprint:'rows-2',coverage:{...adjacent.coverage,uninspected:1}})).toBe(false);
 expect(reconcilesApplicationPage(source,{...source,rowFingerprint:'rows-2'})).toBe(false);
 expect(reconcilesApplicationPage(evidence,{...adjacent,rowFingerprint:'rows-2'})).toBe(false);
});


it('does not credit a dated receipt-shaped subject when the preview contradicts successful submission',()=>{
 const url='https://mail.google.com/mail/u/0/#inbox',day='2026-12-03';
 const el=(textContent='')=>({textContent,getBoundingClientRect:()=>({width:80,height:20}),closest:()=>null});
 const rows=[
  ['Application received: Confirmed Labs','Thank you for applying to Confirmed Labs.'],
  ['Application received: Pending Labs','Your application has not been submitted.'],
  ['Application received: Failed Labs','We could not receive your application.'],
  ['Application received: Missing Labs',"We haven't received your application."],
 ].map(([subject,snippet])=>({...el(),querySelector:(q:string)=>el(q.startsWith('.bog')?subject:q==='.y2'?snippet:''),
  querySelectorAll:()=>[{getAttribute:(attr:string)=>attr==='datetime'?day:null}]}));
 const main={closest:()=>null,querySelectorAll:(q:string)=>q.startsWith('tr.')?rows:[]};
 vi.stubGlobal('location',{origin:'https://mail.google.com',href:url});
 vi.stubGlobal('document',{querySelector:(q:string)=>q.startsWith('main')?main:null,querySelectorAll:()=>[]});
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
 try{expect(captureApplicationEvidence(url,day)).toMatchObject({companies:['Confirmed Labs'],verifiedReceiptRows:1,excluded:{recruiting:3}})}
 finally{vi.unstubAllGlobals()}
});
