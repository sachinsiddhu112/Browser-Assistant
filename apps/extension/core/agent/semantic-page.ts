import type {AgentElementKind,AgentPurpose} from '@browser-assistant/shared';
type PageRequest={kind:'observe';id:string;draftText?:string;allowSend?:boolean}|
 {kind:'target'|'expand'|'draft'|'send'|'select'|'verify_send';id:string;element:string;text?:string;option?:string};
type Entry={node:HTMLElement;kind:AgentElementKind;purpose:AgentPurpose;label:string;target?:string;container:Element|null;group?:Element;collection?:'content'|'navigation';options?:{id:string;label:string}[]};
/** Runs in Chrome's isolated world. References never leave the document. */
export function semanticPage(expectedUrl:string,request:PageRequest){
 if(location.href!==expectedUrl)return null;
 const host=globalThis as typeof globalThis & {baAgentObservation?:{id:string;map:Map<string,Entry>};baVerifiedEditor?:HTMLElement};
 const visible=(el:HTMLElement)=>{
  const r=el.getBoundingClientRect();
  return !!r.width&&!!r.height&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&
   getComputedStyle(el).visibility==='visible'&&!el.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],fieldset:disabled');
 };
 const clean=(s:string)=>s.replace(/\s+/g,' ').trim().slice(0,90);
 const sensitive=/\b(?:password|passcode|otp|pin|security code|verification code|credential|secret|token|credit card|card number|cvv|cvc|payment|bank account|sign.?in|log.?in|email address|phone number|postal address|credit|debit)\b/i;
 const name=(el:HTMLElement)=>clean(el.getAttribute('aria-label')||
  (el.getAttribute('aria-labelledby')??'').split(/\s+/).map(id=>document.getElementById(id)?.textContent??'').join(' ').trim()||
  (el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement?Array.from(el.labels??[]).map(l=>l.textContent).join(' ').trim():'')||
  el.getAttribute('placeholder')||el.getAttribute('data-placeholder')||
  (el.isContentEditable||el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement?'Editable text':el.innerText)||el.title||'');
 const fieldValue=(node:HTMLElement)=>node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement?node.value:node.innerText;
 const hit=(node:HTMLElement)=>{
  const r=node.getBoundingClientRect();
  const el=document.elementFromPoint(Math.max(0,Math.min(innerWidth-1,r.left+r.width/2)),Math.max(0,Math.min(innerHeight-1,r.top+r.height/2)));
  return !!el&&node.contains(el);
 };
 const classify=(node:HTMLElement):Entry|undefined=>{
  if(!visible(node)||node.parentElement?.closest('details:not([open])')||node.matches(':disabled,[readonly],[aria-readonly="true"]'))return;
  const label=name(node);
  const container=node.closest('form,[role="form"]');
  if(node instanceof HTMLAnchorElement&&node.hasAttribute('href')&&label&&!node.hasAttribute('download')){
   try{
    const u=new URL(node.href);
    if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.port||
       !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(u.hostname)||/(?:^|\.)(?:local|localhost|invalid|internal|test|onion)$/i.test(u.hostname)||
       /(?:^|[/_.-])(?:login|signin|logout|signout|delete|remove|purchase|unsubscribe|checkout|cancel|submit|download|payments?|billing)(?:[/_.-]|$)/i.test(decodeURIComponent(u.pathname)))return;
    if(node.closest('[data-ad],[data-ad-slot],[data-text-ad],[rel~="sponsored"],#tads,#tadsb,#bottomads'))return;
    const nav=node.closest('nav,header,footer,[role="navigation"],[role="banner"],[role="contentinfo"]');
    const main=node.closest('main,[role="main"]');
    const group=nav??node.closest('ul,ol,[role="list"],[role="grid"],section[aria-label],section[aria-labelledby]')??main??document.body;
    return {node,kind:'link',purpose:nav?'navigation':'content_item',label,target:u.href,container,group,collection:nav?'navigation':'content'};
   }catch{return}
  }
  if(node instanceof HTMLDetailsElement&&label&&node.firstElementChild?.tagName==='SUMMARY')return {node,kind:'disclosure',purpose:'section',label,container};
  if(node instanceof HTMLButtonElement||node.matches('[role="button"]')){
   if(/^(?:send|submit) (?:a |the )?(?:prompt|message|question)$/i.test(label)||/^send$/i.test(label))
    return {node,kind:'button',purpose:'send',label,container};
   return;
  }
  if(node instanceof HTMLSelectElement&&!node.multiple&&!sensitive.test([label,node.id,node.name].join(' '))){
   const options=Array.from(node.options).slice(0,50).flatMap((option,index)=>option.disabled||option.parentElement?.matches('optgroup:disabled')||option.hidden?[]:[{id:'option-'+index,label:clean(option.label)}]);
   if(label&&options.length)return {node,kind:'select',purpose:'choose',label,container,options};
  }
  const editable=node instanceof HTMLTextAreaElement||
   node instanceof HTMLInputElement&&['text','search'].includes(node.type)||
   node.isContentEditable&&node.hasAttribute('contenteditable')&&!(node.parentElement?.isContentEditable);
  if(!editable||!label||sensitive.test([label,node.id,node.getAttribute('name'),node.getAttribute('autocomplete'),node.getAttribute('aria-description')].join(' '))||
    /(?:password|passcode|otp|credential|secret|token|creditcard|cardnumber|cvv|cvc)/i.test(node.id+' '+node.getAttribute('name'))||
    Array.from(document.querySelectorAll<HTMLElement>('input[type="password"],input[autocomplete="one-time-code" i],input[autocomplete^="cc-" i]')).some(visible))return;
  const markers=[label,node.getAttribute('role'),node.id,node.querySelector('[data-placeholder]')?.getAttribute('data-placeholder')].join(' ');
  const purpose=/\bsearch\b/i.test(markers)||node instanceof HTMLInputElement&&node.type==='search'?'search':
   /\b(?:message|prompt|composer|ask)\b/i.test(markers)?'composer':'text';
  return {node,kind:'editable',purpose,label,container};
 };
 const editorSelector='input,textarea,[contenteditable]';
 const sentState=host as typeof host & {baPendingSend?:{id:string;element:string;field:HTMLElement}};
 const exactVisibleCopy=(text:string)=>Array.from(document.querySelectorAll<HTMLElement>('main *,[role="main"] *,[role="log"] *,article,article *')).slice(0,3500)
  .some(node=>node.childElementCount===0&&!node.closest('form,[contenteditable],textarea,input,button,[role="button"]')&&visible(node)&&node.innerText?.trim()===text.trim());
 const composePair=(button:Entry,text:string)=>{
  const editors=Array.from(document.querySelectorAll<HTMLElement>(editorSelector)).slice(0,300)
   .flatMap(n=>{const e=classify(n);return e?.kind==='editable'&&e.purpose!=='search'&&n===host.baVerifiedEditor&&fieldValue(n)===text?[e]:[]});
  if(editors.length!==1)return;
  const field=editors[0];
  if(button.container||field.container)return button.container&&button.container===field.container?field.node:undefined;
  let near=field.node.parentElement;
  for(let i=0;i<5&&near&&near!==document.body&&near.tagName!=='MAIN';i++,near=near.parentElement)
   if(near.contains(button.node))return field.node;
 };
 if(request.kind==='verify_send'){
  const pending=sentState.baPendingSend;
  if(!pending||pending.id!==request.id||pending.element!==request.element||!request.text)return null;
  if(pending.field.isConnected&&fieldValue(pending.field).trim())return null;
  if(exactVisibleCopy(request.text)){
   delete sentState.baPendingSend;
   return {kind:'verified' as const};
  }
  return null;
 }
 if(request.kind==='observe'){
  const map=new Map<string,Entry>();
  const controls=Array.from(document.querySelectorAll<HTMLElement>(editorSelector+',button,[role="button"],select,details')).slice(0,600);
  const links=Array.from(document.querySelectorAll<HTMLElement>('a[href]')).slice(0,400);
  for(const node of [...controls,...links]){
   const entry=classify(node);
   if(!entry)continue;
   if(entry.purpose==='send'&&(!request.allowSend||!request.draftText||!composePair(entry,request.draftText)))continue;
   map.set('e'+(map.size+1),entry);
   if(map.size>=32)break;
  }
  host.baAgentObservation={id:request.id,map};
  // No form values, hidden content, entire DOM, or URLs in the model observation.
  const text=Array.from(document.querySelectorAll<HTMLElement>('main h1,main h2,main p,article h1,article p')).slice(0,100)
   .filter(x=>visible(x)&&!x.closest('form,[contenteditable]')).slice(0,8).map(x=>clean(x.innerText)).filter(Boolean);
  const groups=new Map<Element,string>();
  const items=Array.from(map).flatMap(([id,entry])=>{
   if(entry.kind!=='link'||!entry.target||!entry.group)return [];
   if(!groups.has(entry.group))groups.set(entry.group,'g'+(groups.size+1));
   return [{id,title:entry.label,url:entry.target,groupId:groups.get(entry.group)!,collection:entry.collection??'content',card:!!entry.node.querySelector('h2,h3,h4,[role="heading"]')}];
  });
  return {kind:'observation' as const,id:request.id,items,elements:Array.from(map,([id,e])=>({id,kind:e.kind,label:e.label,purpose:e.purpose,...(e.options?{options:e.options}:{})})),text,canSend:[...map.values()].some(e=>e.purpose==='send')};
 }
 const registry=host.baAgentObservation;
 const original=registry?.id===request.id?registry.map.get(request.element):undefined;
 const current=original?.node.isConnected?classify(original.node):undefined;
 if(!current||!original||current.kind!==original.kind||current.target!==original.target||current.label!==original.label||current.container!==original.container||current.purpose!==original.purpose||current.group!==original.group)return null;
 if(request.kind==='target'&&current.kind==='link')return {kind:'link' as const,url:current.target!};
 if(request.kind==='expand'&&current.kind==='disclosure'&&current.node instanceof HTMLDetailsElement){
  current.node.open=true;
  return {kind:'verified' as const};
 }
 if(request.kind==='send'&&current.purpose==='send'&&request.text&&hit(current.node)){
  const field=composePair(current,request.text);
  if(!field||exactVisibleCopy(request.text)||sentState.baPendingSend)return null;
  sentState.baPendingSend={id:request.id,element:request.element,field};
  current.node.click();
  return {kind:'changed' as const};
 }
 if(request.kind==='select'&&current.node instanceof HTMLSelectElement&&request.option&&hit(current.node)){
  const option=original.options?.find(o=>o.id===request.option);
  if(!option||!current.options?.some(o=>o.id===option.id&&o.label===option.label))return null;
  const index=Number(request.option.split('-')[1]);
  const nativeOption=current.node.options[index];
  if(!nativeOption)return null;
  current.node.selectedIndex=index;
  current.node.dispatchEvent(new Event('input',{bubbles:true}));
  current.node.dispatchEvent(new Event('change',{bubbles:true}));
  return current.node.isConnected&&current.node.options[current.node.selectedIndex]===nativeOption?{kind:'verified' as const}:{kind:'changed' as const};
 }
 if(request.kind==='draft'&&current.kind==='editable'&&request.text){
  const node=current.node;
  if(!hit(node))return null;
  const field=node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement;
  const before=field?node.value:node.innerText;
  if(before.trim())return {kind:'occupied' as const};
  if(field){
   const proto=node instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLTextAreaElement.prototype;
   const setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;
   if(!setter)return null;
   setter.call(node,request.text);
  }else node.textContent=request.text;
  node.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:request.text}));
  return {kind:'changed' as const};
 }
 return null;
}

export function verifyDraft(expectedUrl:string,id:string,element:string,text:string){
 if(location.href!==expectedUrl)return false;
 const host=globalThis as typeof globalThis & {baAgentObservation?:{id:string;map:Map<string,Entry>};baVerifiedEditor?:HTMLElement};
 const registry=host.baAgentObservation;
 const node=registry?.id===id?registry.map.get(element)?.node:undefined;
 const verified=!!node?.isConnected&&(node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement?node.value:node.innerText)===text;
 host.baVerifiedEditor=verified?node:undefined;
 return verified;
}
