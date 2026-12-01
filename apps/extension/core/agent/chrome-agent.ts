import {agentDecisionSchema,agentPrompt,objectRecord,parseAgentDecision,type AgentContext} from '@browser-assistant/shared';
import {createLocalTaskModel,checkGuidedModel} from '../guided-model';
import {assertSiteAccess,pageTarget} from '../page-access';
import {assertTabOriginAllowed} from '../blocked-origins';
import {privateMailbox} from '../private-mail';
import {commandSites} from '../command-intent';
import {parseNamedSite,parseSiteIntent,siteCommand,tabPlacement,type SiteIntent,type TabPlacement} from '../site-intent';
import {semanticPage,verifyDraft} from './semantic-page';
import {InvalidAgentDecision,runBrowserAgent} from './runtime';
import {decideWithCloud} from './planner';
type Options={
 windowId:number;goal:string;signal:AbortSignal;previous?:string;incognito?:boolean;
 selectSite(name:string,placement:TabPlacement):Promise<SiteIntent>;
 reviewSite(site:SiteIntent,needsPermission:boolean):Promise<void>;
 reviewDraft(draft:{origin:string;label:string;text:string}):Promise<boolean>;
 skill(command:string,tab:{id:number;url?:string}):Promise<{ok:boolean;tabId:number}>;
 progress(message:string):void;
};
export function agentCheckpointKey(windowId:number){return 'assistant.agent.preview.'+windowId}
export async function runChromeAgent(options:Options){
 const {signal,goal,windowId}=options;
 return navigator.locks.request('browser-assistant-agent-'+windowId,{ifAvailable:true},async lock=>{
  if(!lock)throw new Error('A dynamic task is already running in this window.');
  signal.throwIfAborted();
  let local:Awaited<ReturnType<typeof createLocalTaskModel>>|undefined;
  if(await checkGuidedModel()==='available'){
   try{local=await createLocalTaskModel(agentPrompt,signal)}catch{signal.throwIfAborted()}
  }
  let cloudCalls=0;
  const localOnly=options.incognito||/\b(?:password|passcode|otp|secret|api\s*key|token|profile|email|gmail|private key|credit card|cvv|personal details)\b/i.test(goal);
  async function decide(context:AgentContext,signal:AbortSignal){
   if(local){
    const raw=await local.prompt(JSON.stringify(context),{signal,responseConstraint:agentDecisionSchema});
    try{return parseAgentDecision(JSON.parse(raw))}
    catch{throw new InvalidAgentDecision('Invalid local agent decision.')}
   }
   if(localOnly||expected?.url&&privateMailbox(expected.url))throw new Error('This task requires on-device AI. Nothing was sent to the cloud.');
   if(++cloudCalls>4)throw new Error('The task reached its cloud planning limit. No later action ran.');
   return decideWithCloud(context,signal);
  }
  const candidates=new Map<string,{site:SiteIntent;reviewed:boolean;label:string}>();
  const key=agentCheckpointKey(windowId);
  const taskId=crypto.randomUUID();
  const checkpoint=await browser.storage.session.get(key);
  if(objectRecord(checkpoint[key])&&checkpoint[key].inFlight)options.progress('The earlier action may have run. Check the page before continuing; no earlier step will be replayed.');
  let expected:{id:number;url?:string}|undefined, bound:Awaited<ReturnType<typeof pageTarget>>|undefined;
  let observed:AgentContext['observation'];
  const active=async()=>{
   signal.throwIfAborted();
   const [tab]=await browser.tabs.query({active:true,windowId});
   if(tab?.id===undefined)throw new Error('No active tab.');
   await assertTabOriginAllowed(tab);
   if(tab.url?.startsWith('https:'))await assertSiteAccess(tab.url);
   signal.throwIfAborted();
   return {id:tab.id,url:tab.url};
  };
  const same=async()=>{
   const tab=await active();
   if(!expected||tab.id!==expected.id||tab.url!==expected.url)throw new Error('The active tab changed. No later step ran.');
   return tab;
  };
  const add=(site:SiteIntent,label:string,reviewed:boolean)=>{
   const existing=[...candidates].find(([,c])=>c.site.url===site.url&&c.site.tab===site.tab);
   if(existing)return existing[0];
   const id='site-'+(candidates.size+1);
   candidates.set(id,{site,label,reviewed});return id;
  };
  const status=(summary:string,status:'verified'|'stale'|'uncertain'|'blocked'='verified')=>({status,summary});
  async function navigate(site:SiteIntent,reviewed:boolean){
   await assertSiteAccess(site.url);
   const permission=await browser.permissions.contains({origins:[site.origin+'/*']});
   if(!reviewed||!permission)await options.reviewSite(site,!permission);
   const tab=await same();
   signal.throwIfAborted();
   const result=await options.skill(siteCommand(site),tab);
   const next=await active();
   if(!result.ok||next.id!==result.tabId||!next.url||new URL(next.url).origin!==site.origin)
    return status('Could not verify the destination. No later step ran.','uncertain');
   expected=next;
   return status('Verified destination opened.');
  }
  async function target(d:{observation:string;element:string},kind:'target'|'expand'|'draft',text?:string){
   const tab=await same();
   if(!tab.url||!bound||privateMailbox(tab.url))return null;
   await pageTarget(bound);
   await same();
   const [result]=await browser.scripting.executeScript({target:bound,func:semanticPage,args:[tab.url,{kind,id:d.observation,element:d.element,text}]});
   return result?.result??null;
  }
  try{
   expected=await active();
   for(const site of commandSites(goal))add({...site,tab:tabPlacement(goal)},site.origin,false);
   const result=await runBrowserAgent({
    signal,goal,previous:options.previous,progress:options.progress,
    checkpoint:async record=>{
     // Store progress types only, not goals, draft text, page text or model summaries.
     await browser.storage.session.set({[key]:{taskId,inFlight:record.inFlight,
      history:record.history.slice(-8).map(({kind,status})=>({kind,status})),updatedAt:Date.now()}});
    },
    observe:async()=>{
     const tab=await same(),id=crypto.randomUUID();
     bound=undefined;
     observed={id,elements:[],text:[]};
     if(!tab.url?.startsWith('https:')||privateMailbox(tab.url))return observed;
     try{
      bound=await pageTarget({tabId:tab.id});
      await same();
      const [observation]=await browser.scripting.executeScript({target:bound,func:semanticPage,args:[tab.url,{kind:'observe',id}]});
      if(observation?.result?.kind==='observation')observed=observation.result;
     }catch{bound=undefined}
     return observed;
    },
    candidates:()=>[...candidates].map(([id,{label}])=>({id,label})),
    decide,
    tools:{
     resolve:async d=>{
      const named=parseNamedSite('Open '+d.name+' in '+(d.placement==='current'?'the same':'a new')+' tab');
      if(!named)return status('The proposed site name is not usable. Pass an official HTTPS address.','blocked');
      const normalize=(text:string)=>text.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
      const grounded=(' '+normalize(goal)+' ').includes(' '+normalize(named.name)+' ');
      // Local page text is not allowed to supply a string that the extension sends
      // to the search engine. Known sites may be proposed but still need review.
      if(!named.known&&(!grounded||localOnly))
       return status('Confirm the site name or paste its official HTTPS address. No search was sent.','blocked');
      const source=await same();
      const site=named.known??await options.selectSite(named.name,d.placement);
      const current=await same();
      if(source.id!==current.id)return status('The active tab changed during site lookup.','blocked');
      await assertSiteAccess(site.url);
      const id=add(site,named.name,!named.known);
      return status('Resolved '+id+'; choose it to navigate.');
     },
     navigate:async d=>{
      const candidate=candidates.get(d.candidate);
      return candidate?navigate(candidate.site,candidate.reviewed):status('Website candidate is unavailable.','blocked');
     },
     open_link:async d=>{
      const result=await target(d,'target');
      if(result?.kind!=='link')return status('The visible link changed.','stale');
      const site=parseSiteIntent('Open '+result.url+' in '+(d.placement==='current'?'the same':'a new')+' tab');
      if(!site)return status('The link is not a supported destination.','blocked');
      return navigate(site,false);
     },
     expand:async d=>(await target(d,'expand'))?.kind==='verified'?status('Native section is expanded.'):status('The section changed.','stale'),
     scroll:async d=>{
      const tab=await same();
      // Do not invoke even local generic skills on a private inbox.
      if(!tab.url||!bound||privateMailbox(tab.url))return status('Select a permitted web page.','blocked');
      const done=await options.skill('Scroll '+d.direction,tab);
      if(!done.ok||done.tabId!==tab.id)return status('Could not verify scrolling.','uncertain');
      await same();
      return status('Scroll completed on the verified tab.');
     },
     draft:async d=>{
      const tab=await same(),element=observed.elements.find(x=>x.id===d.element);
      if(!tab.url||!bound||!element||privateMailbox(tab.url))return status('There is no permitted editable field to draft into.','blocked');
      if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(d.text)||
       /\b(?:password|passcode|otp|access token|api key|credit card|cvv|private key)\b/i.test(goal+' '+d.text))
       return status('This draft may contain credentials or payment data. Enter it yourself.','blocked');
      if(!await options.reviewDraft({origin:new URL(tab.url).origin,label:element.label??'Editable field',text:d.text}))
       return status('Draft was not approved. Nothing was entered.','blocked');
      try{
       const result=await target(d,'draft',d.text);
       if(result?.kind==='occupied')return status('That field already contains a draft. It was left unchanged.','blocked');
       if(result?.kind!=='changed')return status('The editable field changed.','stale');
       await same();
       const [verification]=await browser.scripting.executeScript({target:bound,func:verifyDraft,args:[tab.url,d.observation,d.element,d.text]});
       return verification?.result?status('Draft text verified without sending.'):status('Draft could not be verified. Check the page before trying again.','uncertain');
      }catch{return status('Draft could not be verified. Check the page before trying again.','uncertain')}
     },
    },
   });
   return result;
  }finally{local?.destroy()}
 });
}
