import {notificationReadRequest,captureNotificationRows,formatNotifications} from './conversation-notifications';
import {privateInferenceIntent,privateInferenceSurface} from './agent/data-policy';
import {applicationEvidenceCriteria,captureApplicationEvidence,captureMailPreviews,mailPreviewCount,privateMailbox,requestsOpenApplicationMessage,requestsVisibleApplicationThread,mailboxPage,approvesNextMailPage,sameApplicationMailbox,applicationMailboxAdvance,nextApplicationEvidencePage,reconcilesApplicationPage,requestsAmbiguousApplicationReview,requestsUnreadApplicationReview,captureUnreadApplicationReview,applicationReviewLabel,type ApplicationEvidence,type UnreadReview,type MailSearch} from './private-mail';
import {pageTarget,assertSiteAccess,requireWebTab} from './page-access';
import {inspectProfileForm,matchSavedDetails,Profile,ProfileTarget,ProfileValuesKey} from './profile';
import {z} from 'zod';
import {parseBackgroundProfileIntent} from './background-profile-intent';
import {reasonOverLocalEvidence} from './conversation-local-model';
import type {Review} from './conversation-executor';

type Bound={id:number;url:string;documentId:string};
type ReviewFn=(review:Review,signal:AbortSignal)=>Promise<boolean>;
const protectedMessage='This request involves protected private information. I can read a selected Gmail inbox locally, check visible application evidence, or fill saved contact details locally. Ask for one of these; other protected requests are not sent to the cloud.';
const profileRequest=(text:string)=>/^(?:(?:please|could you|can you)\s+)*(?:fill|complete|populate)\s+(?:this|the|current|my)\s+(?:(?:application|contact)\s+)?form\s+(?:with|using)\s+my\s+(?:saved\s+)?(?:contact\s+)?(?:details|profile)[.!?]*$/i.test(text.trim());
const searchRequest=(text:string):MailSearch|undefined=>{
 const m=/^(?:(?:please|could you|can you)\s+)*(?:find|search|look for)\s+(?:my\s+)?(?:gmail\s+)?(?:emails?|messages?)\s+(?:from|about|for)\s+([^\r\n;]{1,100})[.!?]*$/i.exec(text.trim());
 return m&&!/\b(?:and|then|send|delete|archive|forward|reply|open)\b/i.test(m[1])?{query:m[1].replace(/[.!?]+$/,''),application:false}:undefined;
};
const gmailOpen=(text:string)=>/^(?:(?:please|could you|can you)\s+)*(?:open|go to)\s+(?:my\s+)?gmail(?:\s+in (?:a |the )?(?:new|background) tab)?[.!?]*$/i.test(text.trim());
const gmailApplicationOpen=(text:string)=>{
 const match=/^(?:(?:please|could you|can you|would you)\s+)*(?:open|go to) (?:my )?gmail(?: in (?:a |the )?(?:new|background|separate) tab)?(?:,\s*|\s+and\s+|\s+then\s+)(.+)$/i.exec(text.trim());
 return !!match&&!!applicationEvidenceCriteria(match[1].replace(/^(?:and|then)\s+/i,''));
};
const continuesApplicationScan=(text:string)=>/^(?:(?:please|could you|can you)\s+)*(?:continue (?:the |that |my )?(?:application|gmail|mailbox) scan|check (?:the )?remaining (?:gmail |inbox )?pages|scan the rest|keep checking)[.!?]*$/i.test(text.trim());
const asDate=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};

/** Local skills are part of the chat turn lifecycle, not a command-mode fallback.
 * No local response, user text, profile or private observation can reach WSS.
 * After a private turn, keep subsequent ambiguous references local until reset. */
export class LocalConversation{
 private locked=false;
 private history:{user:string;answer:string}[]=[];
 private applicationScan?:{bound:Bound;date:string;pages:number;scanned:number;ambiguous:number;uninspected:number;names:Map<string,string>;evidence:ApplicationEvidence};
 private lastMail?:{bound:Bound;search:MailSearch;page:string};
 constructor(private readonly windowId:number,private readonly approve:ReviewFn,private readonly selectTab:(id:number)=>void=()=>{}){}
 reset(){this.locked=false;this.lastMail=undefined;this.applicationScan=undefined;this.history=[]}
 async handles(text:string,tabId:number|undefined){
  if((notificationReadRequest(text)||/\b(?:which|what|how many|show|tell)\b[^.;]{0,100}\bunread\b/i.test(text))&&tabId!==undefined)try{if(/(?:^|\/)notifications(?:\/|$)/i.test(new URL((await browser.tabs.get(tabId)).url??'').pathname))return true}catch{}
  if(this.locked||gmailOpen(text)||gmailApplicationOpen(text)||parseBackgroundProfileIntent(text)?.kind==='page'||privateInferenceIntent(text)||profileRequest(text)||mailPreviewCount(text)||searchRequest(text)||applicationEvidenceCriteria(text)||requestsOpenApplicationMessage(text)||requestsVisibleApplicationThread(text)||requestsAmbiguousApplicationReview(text)||requestsUnreadApplicationReview(text)||continuesApplicationScan(text))return true;
  if(tabId!==undefined)try{return !!privateInferenceSurface((await browser.tabs.get(tabId)).url)}catch{}
  return false;
 }
 private async bound(tabId:number,expected?:Bound){
  const tab=await browser.tabs.get(tabId),{id,url}=requireWebTab(tab,true);
  if(tab.windowId!==this.windowId||tab.incognito||tab.pendingUrl)throw Error('Select an available tab in this window.');
  await assertSiteAccess(url);
  if(!await browser.permissions.contains({origins:[new URL(url).origin+'/*']}))throw Error('Grant persistent website access first.');
  const target=await pageTarget({tabId:id,...(expected?{documentIds:[expected.documentId]}:{})});
  const after=await browser.tabs.get(id);
  if(after.url!==url||after.windowId!==this.windowId||after.pendingUrl||expected&&(expected.url!==url||expected.documentId!==target.documentIds[0]))throw Error('The page changed. Select it again before continuing.');
  return {id,url,documentId:target.documentIds[0]};
 }
 private async open(url:string,signal:AbortSignal,background:boolean){
  await assertSiteAccess(url);
  if(!await this.approve({id:crypto.randomUUID(),title:'Open website locally',detail:url+(background?' in a background tab':''),site:new URL(url).origin},signal))return;
  await assertSiteAccess(url);signal.throwIfAborted();
  // Use the reviewed URL in the create call. A background about:blank tab
  // has no host permission and Chrome may omit its URL from tabs.get.
  const tab=await browser.tabs.create({windowId:this.windowId,url,active:!background});
  if(tab.id===undefined)throw Error('Tab creation could not be verified.');
  this.selectTab(tab.id);
  for(let i=0;i<24;i++){
   signal.throwIfAborted();const current=await browser.tabs.get(tab.id);
   if(current.status==='complete'&&!current.pendingUrl&&current.url&&(current.url===url||privateMailbox(url)&&privateMailbox(current.url)))return current.id;
   await new Promise(r=>setTimeout(r,250));
  }
  throw Error('Website was opened but the destination could not be verified.');
 }
 private async exec<T,A extends unknown[]>(b:Bound,func:(...args:A)=>T,args:A,signal:AbortSignal){
  await this.bound(b.id,b);signal.throwIfAborted();
  const [r]=await browser.scripting.executeScript({target:{tabId:b.id,documentIds:[b.documentId]},func,args:args.map(arg=>arg===undefined?null:arg) as A});
  if(r?.documentId!==b.documentId)throw Error('The page changed during the operation.');
  signal.throwIfAborted();return r.result as Awaited<T>|undefined;
 }
 async respond(text:string,tabId:number|undefined,signal:AbortSignal){
  const request=notificationReadRequest(text)??(/\b(?:which|what|how many|show|tell)\b[^.;]{0,100}\bunread\b/i.test(text)?{count:5,unread:true}:undefined);
  if(request&&tabId!==undefined){
   const b=await this.bound(tabId);if(/(?:^|\/)notifications(?:\/|$)/i.test(new URL(b.url).pathname)){
    let rows=await this.exec(b,captureNotificationRows,[b.url,20],signal);
    for(let i=0;i<8&&!rows?.length;i++){await new Promise(r=>setTimeout(r,300));rows=await this.exec(b,captureNotificationRows,[b.url,20],signal)}
    const answer=formatNotifications(rows??[],request);
    // Local model is optional; never send private content to the cloud.
    if(rows?.length&&!request.unread&&/\b(?:summari[sz]e|what.+about|tell me.+about)\b/i.test(text)){
     try{return await reasonOverLocalEvidence(text,[{user:'Read the visible notifications',answer}],signal)??answer}catch{signal.throwIfAborted()}
    }
    return answer;
   }
  }
  let answer:string;
  try{answer=await this.run(text,tabId,signal)}catch(error){
   signal.throwIfAborted();
   if(!(error instanceof Error)||!error.message.startsWith(protectedMessage))throw error;
   const local=await reasonOverLocalEvidence(text,this.history,signal);
   if(!local)throw error;answer=local;
  }
  this.history.push({user:text,answer});this.history=this.history.slice(-6);
  return answer;
 }
 async run(text:string,tabId:number|undefined,signal:AbortSignal):Promise<string>{
  this.locked=true;
  const background=parseBackgroundProfileIntent(text);
  if(background?.kind==='page'){
   const opened=await this.open(background.url,signal,true);
   if(opened===undefined)return 'I did not open the form.';
   tabId=opened;text='Fill this form using my saved details';
  }else if(gmailOpen(text)||gmailApplicationOpen(text)){
   const scan=gmailApplicationOpen(text);
   const opened=await this.open('https://mail.google.com/mail/u/0/#inbox',signal,/background/i.test(text));
   if(opened===undefined)return 'I did not open Gmail.';
   if(!scan)return 'Gmail opened locally. Ask me to read visible message previews or check application evidence.';
   tabId=opened;text='List companies I applied to today';
  }
  if(tabId===undefined)throw Error(protectedMessage+' Select the relevant tab first.');
  if(!profileRequest(text)&&!mailPreviewCount(text)&&!searchRequest(text)&&!applicationEvidenceCriteria(text)&&!requestsOpenApplicationMessage(text)&&!requestsVisibleApplicationThread(text)&&!approvesNextMailPage(text)&&!requestsAmbiguousApplicationReview(text)&&!requestsUnreadApplicationReview(text)&&!continuesApplicationScan(text))throw Error(protectedMessage+' Start a new chat to return to cloud-assisted public tasks.');
  const b=await this.bound(tabId);signal.throwIfAborted();
  if(profileRequest(text)){
   const parsed=Profile.safeParse((await browser.storage.local.get(ProfileValuesKey))[ProfileValuesKey]);
   if(!parsed.success||!Object.values(parsed.data).some(Boolean))return 'Add your contact details in Website access → Saved contact details first.';
   const capture=await this.exec(b,inspectProfileForm,[undefined,'write',b.url],signal);
   const fields=capture?.kind==='profile-fields'?z.array(ProfileTarget).safeParse(capture.fields):undefined;
   const items=fields?.success?matchSavedDetails(parsed.data,fields.data):[];
   if(!items.length)return 'I could not identify a unique eligible contact form. Nothing was filled.';
   if(!await this.approve({id:crypto.randomUUID(),title:'Fill saved contact details locally',detail:items.map(i=>i.label+': '+i.value).join('\n')+'\nThis does not submit the form.',site:new URL(b.url).origin},signal))return 'I did not fill the form.';
   signal.throwIfAborted();
   const write=await this.exec(b,inspectProfileForm,[items,'write',b.url],signal);
   const verify=await this.exec(b,inspectProfileForm,[items,'verify',b.url],signal);
   if(write?.kind==='profile-filled'&&verify?.kind==='profile-verified'&&write.count===items.length&&verify.count===items.length)return 'I filled and verified '+items.length+' contact fields locally. The form was not submitted.';
   return 'Some fields may have changed, but I could not verify all approved entries. Check the form before retrying.';
  }
  if(!privateMailbox(b.url))throw Error(protectedMessage+' Open Gmail, or select a contact form. Start a new chat for public requests.');
  const count=mailPreviewCount(text);
  if(count){
   const rows=await this.exec(b,captureMailPreviews,[count,b.url],signal);
   if(!rows?.length)return 'I could not find visible Gmail previews in this tab. No messages were opened.';
   return 'Local Gmail previews (not full message bodies):\n'+rows.map((m,i)=>[i+1+'. '+m.sender,m.subject,m.snippet].filter(Boolean).join(' — ')).join('\n');
  }
  const application=applicationEvidenceCriteria(text),open=requestsOpenApplicationMessage(text),thread=requestsVisibleApplicationThread(text);
  const ambiguous=requestsAmbiguousApplicationReview(text),unread=requestsUnreadApplicationReview(text);
  if(ambiguous||unread)return this.reviewApplications(b,ambiguous??unread!,!!ambiguous,signal);
  if(application||continuesApplicationScan(text)||approvesNextMailPage(text)&&this.applicationScan&&!this.lastMail){
   return this.scanApplications(b,!!application,signal);
  }
  if(open||thread){
   const today=asDate();
   const evidence=await this.exec(b,captureApplicationEvidence,[b.url,today,undefined,thread?'visible-thread':open,undefined,undefined,undefined,undefined,false],signal);
   if(!evidence)return 'I could not verify application evidence on this Gmail view. Open the appropriate list or message yourself and ask again.';
   return 'Local application evidence for '+today+': '+(evidence.companies.length?evidence.companies.join(', '):'No verified company names')+'. Inspected '+evidence.scanned+' entries; '+evidence.ambiguous+' ambiguous.';
  }
  const search=searchRequest(text),next=approvesNextMailPage(text);
  if(search||next){
   const previous=this.lastMail;
   if(next){
    if(!previous||previous.bound.id!==b.id||!sameApplicationMailbox(previous.bound.url,b.url))return 'I do not have a verified local search to continue.';
    if(!await this.approve({id:crypto.randomUUID(),title:'Read the next Gmail page',detail:'Use the Gmail Older control, then inspect the same search locally.',site:'https://mail.google.com'},signal))return 'I did not change the Gmail page.';
    const advance=await this.exec(b,mailboxPage,[b.url,previous.search,true,previous.page],signal);
    if(!advance)return 'The Gmail list changed or has no next page; nothing was advanced.';
    this.lastMail=undefined;
    for(let i=0;i<20;i++){
     signal.throwIfAborted();await new Promise(r=>setTimeout(r,250));
     const latest=await this.bound(b.id);
     if(!sameApplicationMailbox(b.url,latest.url))break;
     const page=await this.exec(latest,mailboxPage,[latest.url,previous.search],signal);
     if(page&&page.page!==previous.page){this.lastMail={bound:latest,search:previous.search,page:page.page};return this.formatSearch(page)}
    }
    return 'The next-page operation was sent but the resulting list was not verified. Check Gmail before trying again.';
   }
   if(search){
    const page=await this.exec(b,mailboxPage,[b.url,search],signal);
    if(!page)return 'The Gmail list could not be read. Open the inbox first.';
    this.lastMail={bound:b,search,page:page.page};return this.formatSearch(page);
   }
  }
  throw Error(protectedMessage+' Start a new chat to return to cloud-assisted public tasks.');
 }
 private async scanApplications(bound:Bound,fresh:boolean,signal:AbortSignal){
  const date=asDate();
  const read=(b:Bound)=>this.exec(b,captureApplicationEvidence,[b.url,date,null,false],signal);
  const first=await read(bound);
  if(!first)return 'I could not verify a Gmail application list.';
  this.lastMail=undefined;
  let scan=this.applicationScan;
  if(fresh){
   scan={bound,date,pages:1,scanned:first.scanned,ambiguous:first.ambiguous,uninspected:first.coverage?.uninspected??0,
    names:new Map(first.companies.map(name=>[name.normalize('NFKC').toLowerCase(),name])),evidence:first};
   this.applicationScan=scan;
  }else if(!scan||scan.date!==date||scan.bound.id!==bound.id||scan.bound.documentId!==bound.documentId||scan.bound.url!==bound.url||scan.evidence.fingerprint!==first.fingerprint){
   return 'The previous application scan is not bound to this Gmail page. Start a fresh scan; nothing was advanced.';
  }
  if(!scan)return 'No verified application scan.';
  let stop='';
  // Advance at most eight pages, and ask separately for every browser action.
  // Preview-only evidence is conservative; ambiguous bodies require a separate explicit request.
  for(let i=0;i<7&&scan.evidence.hasMore&&scan.pages<8;i++){
   const previous=scan.evidence,source=scan.bound;
   if(previous.coverage?.uninspected){stop='Some rows were uninspected; I did not skip past them.';break}
   if(!await this.approve({id:crypto.randomUUID(),title:'Read the next Gmail application page',detail:'Use Older once, then inspect application confirmation dates locally.',site:'https://mail.google.com'},signal)){stop='Further pagination was declined.';break}
   const dispatched=await this.exec(source,captureApplicationEvidence,[source.url,date,previous.fingerprint,false],signal);
   if(!dispatched?.advanced){stop='The next-page control or list changed. Nothing more was advanced.';break}
   let verified:{b:Bound;evidence:ApplicationEvidence}|undefined;
   for(let attempt=0;attempt<24;attempt++){
    signal.throwIfAborted();await new Promise(r=>setTimeout(r,250));
    try{
     const next=await this.bound(source.id);
     if(!sameApplicationMailbox(source.url,next.url)&&!applicationMailboxAdvance(source.url,next.url,scan.pages))break;
     if(next.documentId!==source.documentId&&!applicationMailboxAdvance(source.url,next.url,scan.pages))break;
     const evidence=await read(next);
     if(evidence&&evidence.fingerprint!==previous.fingerprint&&evidence.scanned>0&&evidence.rowFingerprint!==previous.rowFingerprint&&nextApplicationEvidencePage(previous,evidence)&&
       (next.documentId===source.documentId||reconcilesApplicationPage(previous,evidence))){
      verified={b:next,evidence};break;
     }
    }catch{signal.throwIfAborted()}
   }
   if(!verified){stop='Pagination was dispatched but the adjacent page could not be verified. Do not repeat it automatically.';this.applicationScan=undefined;break}
   const {b,evidence}=verified;
   scan.bound=b;scan.evidence=evidence;scan.pages++;scan.scanned+=evidence.scanned;scan.ambiguous+=evidence.ambiguous;scan.uninspected+=evidence.coverage?.uninspected??0;
   for(const name of evidence.companies)scan.names.set(name.normalize('NFKC').toLowerCase(),name);
  }
  const incomplete=!!stop||scan.evidence.hasMore||scan.uninspected>0||scan.ambiguous>0;
  return 'Local application confirmation email evidence for '+date+': '+([...scan.names.values()].join(', ')||'No verified company names')+'. Inspected '+scan.scanned+' entries across '+scan.pages+' page(s); '+scan.ambiguous+' ambiguous; '+scan.uninspected+' uninspected. '+(stop?stop+' ':'')+(incomplete?'Coverage is partial; review ambiguous receipts locally or inspect remaining pages.':'Reached the end of the observed Gmail list with no unresolved entries. This covers the selected mailbox view, not every mailbox folder.');
 }
 private async reviewApplications(initial:Bound,count:number,ambiguous:boolean,signal:AbortSignal){
  let b=initial;
  const date=asDate(),names=new Set<string>();
  let reviewed=0;
  const seen=new Set<string>();
  for(let i=0;i<count;i++){
   const list=b;
   const shortlist=ambiguous?(await this.exec(list,captureApplicationEvidence,[list.url,date,null,false,null,{limit:3}],signal))?.review:
    await this.exec(list,captureUnreadApplicationReview,[list.url,null,3,true],signal);
   const candidates=shortlist?.kind==='shortlist'?shortlist.reviews:shortlist?.kind==='candidate'?[shortlist.review]:[];
   const candidate:UnreadReview|undefined=candidates.find(r=>!seen.has(r.url));
   if(!candidate)break;
   const detail=applicationReviewLabel(candidate,list.url)+'\nOpening may mark the message as read.';
   if(!await this.approve({id:crypto.randomUUID(),title:'Open Gmail application confirmation locally',detail,site:'https://mail.google.com'},signal))break;
   const clicked=ambiguous?(await this.exec(list,captureApplicationEvidence,[list.url,date,null,false,null,{limit:3,approved:candidate}],signal))?.review:
    await this.exec(list,captureUnreadApplicationReview,[list.url,candidate,3,false],signal);
   if(clicked?.kind!=='clicked')break;
   seen.add(candidate.url);
   let body:ApplicationEvidence|null|undefined;
   for(let attempt=0;attempt<20;attempt++){
    signal.throwIfAborted();await new Promise(r=>setTimeout(r,250));
    try{
     b=await this.bound(list.id);
     if(b.url!==candidate.url)continue;
     body=await this.exec(b,captureApplicationEvidence,[b.url,date,null,true,candidate.subject,null,candidate.bindBodySender?candidate.previewContext?.sender:null],signal);
     if(body&&body.scanned>0)break;
    }catch{signal.throwIfAborted()}
   }
   if(!body||!body.scanned)return 'Message opening was dispatched but the exact body was not verified. Do not repeat it. Verified companies so far: '+([...names].join(', ')||'none')+'.';
   reviewed++;
   for(const name of body.companies)names.add(name);
   if(i+1>=count)break;
   if(!await this.approve({id:crypto.randomUUID(),title:'Return to reviewed Gmail list',detail:'Return to the exact observed list before reviewing another message.',site:'https://mail.google.com'},signal))break;
   await this.bound(b.id,b);signal.throwIfAborted();await browser.tabs.update(b.id,{url:list.url});
   for(let attempt=0;attempt<20;attempt++){
    signal.throwIfAborted();await new Promise(r=>setTimeout(r,250));
    try{b=await this.bound(list.id);if(b.url===list.url)break}catch{signal.throwIfAborted()}
   }
   if(b.url!==list.url)break;
  }
  return 'Reviewed '+reviewed+' application message(s) locally. Verified company names: '+([...names].join(', ')||'none')+'. Only dated, explicit body evidence was counted; ambiguous messages remain unverified.';
 }
 private formatSearch(page:{scanned:number;total:number;matches:{sender:string;subject:string;snippet:string}[];next:boolean}){
  return 'Local Gmail search: '+page.total+' matching previews among '+page.scanned+' entries on this page.\n'+page.matches.map(m=>[m.sender,m.subject,m.snippet].join(' — ')).join('\n')+(page.next?'\nAsk me to check the next page to continue.':'');
 }
}
