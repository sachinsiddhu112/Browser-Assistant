import {privateInferenceIntent,privateInferenceSurface} from './agent/data-policy';
import {applicationEvidenceCriteria,captureApplicationEvidence,captureMailPreviews,mailPreviewCount,privateMailbox,requestsOpenApplicationMessage,requestsVisibleApplicationThread,mailboxPage,approvesNextMailPage,sameApplicationMailbox,type MailSearch} from './private-mail';
import {pageTarget,assertSiteAccess,requireWebTab} from './page-access';
import {inspectProfileForm,matchSavedDetails,Profile,ProfileTarget,ProfileValuesKey} from './profile';
import {z} from 'zod';
import {parseBackgroundProfileIntent} from './background-profile-intent';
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
const gmailApplicationOpen=(text:string)=>/^(?:(?:please|could you|can you)\s+)*open gmail(?: in (?:a )?new tab)?(?:,? and|,? then)\s+(?:check|find|tell me|show me)\b[^.;]{0,80}\b(?:companies|employers)\b[^.;]{0,80}\b(?:applied|applications)\b[^.;]{0,40}\btoday\b[.!?]*$/i.test(text.trim())&&!/\b(?:send|delete|forward|archive|reply|submit)\b/i.test(text);
const asDate=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};

/** Local skills are part of the chat turn lifecycle, not a command-mode fallback.
 * No local response, user text, profile or private observation can reach WSS.
 * After a private turn, keep subsequent ambiguous references local until reset. */
export class LocalConversation{
 private locked=false;
 private lastMail?:{bound:Bound;search:MailSearch;page:string};
 constructor(private readonly windowId:number,private readonly approve:ReviewFn,private readonly selectTab:(id:number)=>void=()=>{}){}
 reset(){this.locked=false;this.lastMail=undefined}
 async handles(text:string,tabId:number|undefined){
  if(this.locked||gmailOpen(text)||gmailApplicationOpen(text)||parseBackgroundProfileIntent(text)?.kind==='page'||privateInferenceIntent(text)||profileRequest(text)||mailPreviewCount(text)||searchRequest(text)||applicationEvidenceCriteria(text)||requestsOpenApplicationMessage(text)||requestsVisibleApplicationThread(text))return true;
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
  // Bind the newly created tab before navigating. Never infer a target from
  // the active tab or let a changed tab inherit the reviewed destination.
  const tab=await browser.tabs.create({windowId:this.windowId,url:'about:blank',active:!background});
  if(tab.id===undefined)throw Error('Tab creation could not be verified.');
  this.selectTab(tab.id);
  for(let i=0;i<10;i++){
   signal.throwIfAborted();const blank=await browser.tabs.get(tab.id);
   if(blank.windowId!==this.windowId||blank.incognito||blank.pendingUrl&&blank.pendingUrl!=='about:blank'||blank.url&&blank.url!=='about:blank')throw Error('The new tab changed before navigation.');
   if(blank.status==='complete'&&blank.url==='about:blank')break;
   await new Promise(r=>setTimeout(r,100));
  }
  // Let the initial blank document commit before starting the new navigation.
  await new Promise(r=>setTimeout(r,250));
  const blank=await browser.tabs.get(tab.id);
  if(blank.windowId!==this.windowId||blank.incognito||blank.pendingUrl||blank.url!=='about:blank'||blank.status!=='complete')throw Error('The new tab changed before navigation.');
  await assertSiteAccess(url);signal.throwIfAborted();
  await browser.tabs.update(tab.id,{url});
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
 async run(text:string,tabId:number|undefined,signal:AbortSignal):Promise<string>{
  this.locked=true;
  const background=parseBackgroundProfileIntent(text);
  if(background?.kind==='page'){
   const opened=await this.open(background.url,signal,true);
   if(opened===undefined)return 'I did not open the form.';
   tabId=opened;text='Fill this form using my saved details';
  }else if(gmailOpen(text)||gmailApplicationOpen(text)){
   const scan=gmailApplicationOpen(text);
   const opened=await this.open('https://mail.google.com/mail/u/0/#inbox',signal,/background|new tab/i.test(text));
   if(opened===undefined)return 'I did not open Gmail.';
   if(!scan)return 'Gmail opened locally. Ask me to read visible message previews or check application evidence.';
   tabId=opened;text='List companies I applied to today';
  }
  if(tabId===undefined)throw Error(protectedMessage+' Select the relevant tab first.');
  if(!profileRequest(text)&&!mailPreviewCount(text)&&!searchRequest(text)&&!applicationEvidenceCriteria(text)&&!requestsOpenApplicationMessage(text)&&!requestsVisibleApplicationThread(text)&&!approvesNextMailPage(text))throw Error(protectedMessage+' Start a new chat to return to cloud-assisted public tasks.');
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
  if(application||open||thread){
   const today=asDate();
   const evidence=await this.exec(b,captureApplicationEvidence,[b.url,today,undefined,thread?'visible-thread':open,undefined,undefined,undefined,undefined,false],signal);
   if(!evidence)return 'I could not verify application evidence on this Gmail view. Open the appropriate list or message yourself and ask again.';
   return 'Local application evidence for '+today+': '+(evidence.companies.length?evidence.companies.join(', '):'No verified company names')+'. Inspected '+evidence.scanned+' entries; '+evidence.ambiguous+' ambiguous. '+(evidence.hasMore?'More pages may exist. ':'')+'This is not a complete mailbox scan.';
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
 private formatSearch(page:{scanned:number;total:number;matches:{sender:string;subject:string;snippet:string}[];next:boolean}){
  return 'Local Gmail search: '+page.total+' matching previews among '+page.scanned+' entries on this page.\n'+page.matches.map(m=>[m.sender,m.subject,m.snippet].join(' — ')).join('\n')+(page.next?'\nAsk me to check the next page to continue.':'');
 }
}
