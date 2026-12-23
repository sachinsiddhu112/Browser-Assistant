import {conversationTools,type ToolCall,type ToolResult,type Observation} from '@browser-assistant/shared';
import {allowedConversationTab,captureContext,describeSnapshot,performDocument,readSnapshot,type PageSnapshot} from './conversation-perception';
import {assertSiteAccess} from './page-access';
import {privateInferenceSurface} from './agent/data-policy';
import {assertTabOriginAllowed} from './blocked-origins';
import {nextZoom} from './tab-operations';
import {maskCloudText} from './cloud-client';

export type Review={id:string;title:string;detail:string;site:string};
type Approval=(review:Review,signal:AbortSignal)=>Promise<boolean>;
const message=(error:unknown)=>error instanceof Error?error.message.slice(0,300):'Browser operation could not complete.';
const reply=(id:string,status:ToolResult['status'],text:string):ToolResult=>({id,status,observation:{text}});
export class ConversationExecutor{
 private tabId:number|undefined;
 private snapshot:PageSnapshot|undefined;
 private uncertain=false;
 private denied=false;
 private seen=new Set<string>();
 private dispatchedOperations=new Set<string>();
 constructor(private readonly windowId:number,private readonly approve:Approval){}
 async startTurn(useActive=false){
  this.snapshot=undefined;this.uncertain=false;this.denied=false;this.seen.clear();this.dispatchedOperations.clear();
  if(useActive||this.tabId===undefined){
   const [tab]=await browser.tabs.query({windowId:this.windowId,active:true});
   this.tabId=tab?.id;
  }
 }
 resetTarget(){this.tabId=undefined;this.snapshot=undefined}
 private async target(){
  if(this.tabId===undefined)throw new Error('No task tab selected.');
  const tab=await browser.tabs.get(this.tabId);
  if(tab.windowId!==this.windowId||tab.incognito)throw new Error('Task tab is no longer available.');
  return this.tabId;
 }
 private async observe(vision=false,region?:{x:number;y:number;width:number;height:number}):Promise<Observation>{
  const tab=await this.target();
  this.snapshot=await readSnapshot(tab);
  return vision?captureContext(this.snapshot,region):describeSnapshot(this.snapshot);
 }
 async initialObservation():Promise<Observation|undefined>{
  try{return await this.observe(true)}catch{return undefined}
 }
 private async review(call:ToolCall,title:string,detail:string,site:string,signal:AbortSignal){
  const allowed=await this.approve({id:call.id,title,detail,site},signal);
  signal.throwIfAborted();
  if(!allowed){this.denied=true;return false}
  return true;
 }
 async execute(call:ToolCall,signal:AbortSignal):Promise<ToolResult>{
  if(this.seen.has(call.id))return reply(call.id,'blocked','Duplicate operation. It was not executed again.');
  this.seen.add(call.id);
  const args=conversationTools[call.name].safeParse(call.args);
  if(!args.success)return reply(call.id,'error','Invalid tool arguments. Use the tool schema.');
  signal.throwIfAborted();
  const result=(observation:Observation,status:ToolResult['status']='ok'):ToolResult=>({id:call.id,status,observation});
  let dispatched=false;
  try{
   if(call.name==='observe')return result(await this.observe());
   if(call.name==='capture'){
    const {region}=conversationTools.capture.parse(args.data);
    return result(await this.observe(true,region));
   }
   if(call.name==='tabs'){
    const tabs=await browser.tabs.query({windowId:this.windowId});
    const visible=[];
    for(const tab of tabs.slice(0,30)){
     if(tab.id===undefined||!tab.url||!tab.url.startsWith('https://')||tab.incognito||privateInferenceSurface(tab.url))continue;
     try{
      await allowedConversationTab(tab.id);
      visible.push({tab:tab.id,origin:new URL(tab.url).origin,title:maskCloudText(tab.title??''),active:tab.active,task:tab.id===this.tabId});
     }catch{/* Do not disclose ungranted destinations. */}
    }
    return result({text:JSON.stringify(visible)});
   }
   if(call.name==='select_tab'){
    const {tab}=conversationTools.select_tab.parse(args.data);
    const target=await allowedConversationTab(tab);
    if(target.windowId!==this.windowId)throw new Error('Tab is outside this conversation window.');
    this.tabId=tab;this.snapshot=undefined;
    return result(await this.observe());
   }
   if(this.denied||this.uncertain)return reply(call.id,'blocked',this.denied?'A review was declined. Do not attempt another mutation this turn.':'An earlier mutation has an uncertain outcome. Observe or ask the user; do not dispatch another mutation this turn.');
   if(call.name==='tab_action'){
    const {operation,tab,background}=conversationTools.tab_action.parse(args.data);
    if(operation==='open'){
     if(!await this.review(call,'Open a blank tab',background?'Background tab':'Active tab','Chrome',signal))return reply(call.id,'blocked','User declined.');
     signal.throwIfAborted();dispatched=true;
     const created=await browser.tabs.create({windowId:this.windowId,active:!background});
     this.tabId=created.id;this.snapshot=undefined;
     return reply(call.id,created.id===undefined?'uncertain':'ok','Blank tab created'+(background?' in background.':'.'));
    }
    const target=tab??await this.target();
    const before=await browser.tabs.get(target);
    if(before.windowId!==this.windowId||before.incognito)throw new Error('Tab unavailable in this window.');
    if(tab!==undefined&&tab!==this.tabId)await allowedConversationTab(tab);
    await assertTabOriginAllowed(before,true);
    if(before.url&&/^https?:/.test(before.url))await assertSiteAccess(before.url);
    const site=before.url&&/^https?:/.test(before.url)?new URL(before.url).origin:'Chrome tab';
    if(!await this.review(call,operation.replace('_',' '),site+' · tab '+target,site,signal))return reply(call.id,'blocked','User declined.');
    const latest=await browser.tabs.get(target);
    if(latest.url!==before.url||latest.windowId!==before.windowId||latest.pendingUrl)throw new Error('Tab changed during review.');
    await assertTabOriginAllowed(latest,true);signal.throwIfAborted();
    dispatched=true;
    if(operation==='close'){
     await browser.tabs.remove(target);if(target===this.tabId)this.resetTarget();
     try{await browser.tabs.get(target);this.uncertain=true;return reply(call.id,'uncertain','Tab close was not verified.')}catch{return reply(call.id,'ok','The reviewed tab was closed.')}
    }
    if(operation==='activate'){
     await browser.tabs.update(target,{active:true});this.tabId=target;this.snapshot=undefined;
     const after=await browser.tabs.get(target);if(after.active)return reply(call.id,'ok','Tab activated and selected.');
    }else if(operation==='mute'||operation==='unmute'){
     await browser.tabs.update(target,{muted:operation==='mute'});
     const after=await browser.tabs.get(target);
     if(after.mutedInfo?.muted===(operation==='mute'))return reply(call.id,'ok','Tab audio state verified: '+operation+'.');
    }else{
     const current=await browser.tabs.getZoom(target),zoom=nextZoom(current,operation==='zoom_in'?'in':'out');
     signal.throwIfAborted();await browser.tabs.setZoom(target,zoom);
     if(Math.abs(await browser.tabs.getZoom(target)-zoom)<0.001)return reply(call.id,'ok','Zoom verified: '+Math.round(zoom*100)+'%.');
    }
    this.uncertain=true;return reply(call.id,'uncertain','Tab operation was dispatched but its effect was not verified.');
   }
   if(call.name==='navigate'){
    const {url,newTab}=conversationTools.navigate.parse(args.data);
    const destination=new URL(url);
    if(destination.protocol!=='https:'||destination.username||destination.password||privateInferenceSurface(url))throw new Error('Destination is not supported by the cloud agent.');
    await assertSiteAccess(url);
    if(!await this.review(call,'Open website',destination.href,destination.origin,signal))return reply(call.id,'blocked','User declined the destination.');
    await assertSiteAccess(url);signal.throwIfAborted();
    if(newTab||this.tabId===undefined){dispatched=true;const tab=await browser.tabs.create({windowId:this.windowId,url,active:false});this.tabId=tab.id}
    else{const tab=await this.target();await assertTabOriginAllowed(await browser.tabs.get(tab),true);signal.throwIfAborted();dispatched=true;await browser.tabs.update(tab,{url})}
    this.snapshot=undefined;
    // Wait for an observable committed destination, not just a tabs.update acknowledgment.
    for(let i=0;i<15;i++){
     signal.throwIfAborted();
     const tab=await browser.tabs.get(await this.target());
     if(tab.status==='complete'&&!tab.pendingUrl&&tab.url===destination.href){
      try{return result({text:'Destination loaded. '+(await this.observe()).text})}
      catch{return result({text:'Requested destination loaded. Page context is not available; do not claim any page actions.'})}
     }
     await new Promise(resolve=>setTimeout(resolve,250));
    }
    this.uncertain=true;return reply(call.id,'uncertain','Navigation was dispatched; the exact requested destination was not verified. Observe before any further action.');
   }
   const tabId=await this.target();
   const prior=this.snapshot;
   const fresh=await readSnapshot(tabId);
   if(call.name==='scroll'){
    const {direction,pixels}=conversationTools.scroll.parse(args.data);
    dispatched=true;const actual=await performDocument(fresh,{type:'scroll',direction,pixels:pixels??Math.round(fresh.viewport.height*.75)},signal);
    const current=await this.observe();
    return result({...current,text:(actual.reason??'Scroll sent.')+'\n'+current.text},actual.verified?'ok':'uncertain');
   }
   if(call.name==='press'){
    const {key}=conversationTools.press.parse(args.data);
    const focus=fresh.elements.find(el=>el.ref===fresh.focused);
    if(!focus)return reply(call.id,'stale','No supported focused element. Observe and select the control.');
    if(!await this.review(call,'Press '+key,focus.name,new URL(fresh.url).origin,signal))return reply(call.id,'blocked','User declined the keyboard operation.');
    dispatched=true;const action=await performDocument(fresh,{type:'press',key,focus},signal);
    if(!action.dispatched)return reply(call.id,'stale',action.reason??'Key was not dispatched.');
    this.uncertain=true;return reply(call.id,'uncertain',action.reason??'Key event dispatched but its effect was not verified.');
   }
   if(call.name!=='click'&&call.name!=='type')return reply(call.id,'error','Unsupported operation.');
   const targetArgs=call.name==='click'?conversationTools.click.parse(args.data):conversationTools.type.parse(args.data);
   if(!prior||prior.id!==targetArgs.snapshot||prior.documentId!==fresh.documentId||prior.url!==fresh.url){
    this.snapshot=fresh;return result({text:'Snapshot is stale. Refresh using this observation:\n'+describeSnapshot(fresh).text},'stale');
   }
   const old=prior.elements.find(el=>el.ref===targetArgs.ref);
   const element=fresh.elements.find(el=>el.ref===targetArgs.ref);
   if(!old||!element||old.fingerprint!==element.fingerprint){
    this.snapshot=fresh;return result({text:'Element changed. Observe again:\n'+describeSnapshot(fresh).text},'stale');
   }
   const destinations=[element.href,element.formDestination].filter((value):value is string=>!!value);
   for(const destination of destinations){
    const url=new URL(destination);
    if(url.protocol!=='https:'||url.username||url.password||privateInferenceSurface(destination))throw new Error('Control destination is not supported.');
    await assertSiteAccess(destination);
   }
   const value=call.name==='type'?conversationTools.type.parse(args.data).text:undefined;
   if(value!==undefined&&!element.editable)return reply(call.id,'error','Target is not editable.');
   const detail=element.role+' · '+element.name+(destinations.length?'\nDestination: '+destinations.join('\n'):'')+(value!==undefined?'\nText: '+value:'');
   if(!await this.review(call,call.name==='type'?'Enter text':'Click control',detail,new URL(fresh.url).origin,signal))return reply(call.id,'blocked','User declined the operation.');
   for(const destination of destinations)await assertSiteAccess(destination);
   signal.throwIfAborted();
   const operationKey=JSON.stringify([fresh.documentId,element.ref,element.fingerprint,call.name,value]);
   if(this.dispatchedOperations.has(operationKey))return reply(call.id,'blocked','This same mutation was already dispatched this turn. Verify the resulting page; do not repeat it.');
   this.dispatchedOperations.add(operationKey);
   dispatched=true;
   const action=await performDocument(fresh,call.name==='type'?{type:'type',element,text:value}:{type:'click',element},signal);
   if(!action.dispatched){this.dispatchedOperations.delete(operationKey);dispatched=false;return reply(call.id,'stale',action.reason??'Target could not be reached; no action was dispatched. Observe again.')}
   const before=fresh;
   await new Promise(resolve=>setTimeout(resolve,400));
   signal.throwIfAborted();
   let after:PageSnapshot;
   try{after=await readSnapshot(tabId)}catch{
    this.uncertain=true;return reply(call.id,'uncertain','Operation was dispatched but the next page could not be inspected. Do not repeat it.');
   }
   this.snapshot=after;
   const changed=after.url!==before.url||after.documentId!==before.documentId||after.body!==before.body||
    JSON.stringify(after.elements.map(e=>[e.ref,e.fingerprint]))!==JSON.stringify(before.elements.map(e=>[e.ref,e.fingerprint]));
   if(call.name==='type'&&action.verified&&before.documentId===after.documentId){
    return result({text:'Field value matched immediately after input. Check the later page state before claiming submission.\n'+describeSnapshot(after).text});
   }
   if(call.name==='click'&&changed)return result({text:'Click dispatched and page state changed. This is not proof of the requested outcome; verify the new state.\n'+describeSnapshot(after).text});
   this.uncertain=true;
   return result({text:'Operation was dispatched but no reliable effect was verified. Do not repeat it.\n'+describeSnapshot(after).text},'uncertain');
  }catch(error){
   if(dispatched){this.uncertain=true;return reply(call.id,'uncertain','Operation may have been dispatched; do not retry automatically. '+message(error))}
   return reply(call.id,'error',message(error));
  }
 }
}
