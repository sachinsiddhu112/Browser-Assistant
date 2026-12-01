type PageRequest={kind:'observe';id:string}|{kind:'target'|'expand'|'draft';id:string;element:string;text?:string};
type Entry={node:HTMLElement;kind:'link'|'disclosure'|'editable';label:string;target?:string;container:Element|null};

/** Runs in Chrome's isolated world. References never leave the document. */
export function semanticPage(expectedUrl:string,request:PageRequest){
 if(location.href!==expectedUrl)return null;
 const host=globalThis as typeof globalThis & {baAgentObservation?:{id:string;map:Map<string,Entry>}};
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
 const classify=(node:HTMLElement):Entry|undefined=>{
  if(!visible(node)||node.parentElement?.closest('details:not([open])')||node.matches(':disabled,[readonly],[aria-readonly="true"]'))return;
  const label=name(node);
  const container=node.closest('form,[role="form"]');
  if(node instanceof HTMLAnchorElement&&node.hasAttribute('href')&&label&&!node.hasAttribute('download')){
   try{
    const u=new URL(node.href);
    if(u.origin!==location.origin||u.protocol!=='https:'||u.username||u.password||u.search||u.hash||
       /(?:^|[/_.-])(?:logout|signout|delete|remove|purchase|unsubscribe|checkout|cancel|submit|download)(?:[/_.-]|$)/i.test(decodeURIComponent(u.pathname)))return;
    return {node,kind:'link',label,target:u.href,container};
   }catch{return}
  }
  if(node instanceof HTMLDetailsElement&&label&&node.firstElementChild?.tagName==='SUMMARY')return {node,kind:'disclosure',label,container};
  const editable=node instanceof HTMLTextAreaElement||
   node instanceof HTMLInputElement&&['text','search'].includes(node.type)||
   node.isContentEditable&&node.hasAttribute('contenteditable')&&!(node.parentElement?.isContentEditable);
  if(!editable||!label||sensitive.test([label,node.id,node.getAttribute('name'),node.getAttribute('autocomplete'),node.getAttribute('aria-description')].join(' '))||
    /(?:password|passcode|otp|credential|secret|token|creditcard|cardnumber|cvv|cvc)/i.test(node.id+' '+node.getAttribute('name'))||
    document.querySelector('input[type="password"],input[autocomplete="one-time-code" i],input[autocomplete^="cc-" i]'))return;
  return {node,kind:'editable',label,container};
 };
 if(request.kind==='observe'){
  const map=new Map<string,Entry>();
  for(const node of Array.from(document.querySelectorAll<HTMLElement>('a[href],details,input,textarea,[contenteditable]')).slice(0,800)){
   const entry=classify(node);
   if(!entry)continue;
   map.set('e'+(map.size+1),entry);
   if(map.size>=32)break;
  }
  host.baAgentObservation={id:request.id,map};
  // No form values, hidden content, entire DOM, or URLs in the model observation.
  const text=Array.from(document.querySelectorAll<HTMLElement>('main h1,main h2,main p,article h1,article p')).slice(0,100)
   .filter(x=>visible(x)&&!x.closest('form,[contenteditable]')).slice(0,8).map(x=>clean(x.innerText)).filter(Boolean);
  return {kind:'observation' as const,id:request.id,elements:Array.from(map,([id,e])=>({id,kind:e.kind,label:e.label})),text};
 }
 const registry=host.baAgentObservation;
 const original=registry?.id===request.id?registry.map.get(request.element):undefined;
 const current=original?.node.isConnected?classify(original.node):undefined;
 if(!current||!original||current.kind!==original.kind||current.target!==original.target||current.label!==original.label||current.container!==original.container)return null;
 if(request.kind==='target'&&current.kind==='link')return {kind:'link' as const,url:current.target!};
 if(request.kind==='expand'&&current.kind==='disclosure'&&current.node instanceof HTMLDetailsElement){
  current.node.open=true;
  return {kind:'verified' as const};
 }
 if(request.kind==='draft'&&current.kind==='editable'&&request.text){
  const node=current.node;
  const r=node.getBoundingClientRect(),hit=document.elementFromPoint(Math.max(0,Math.min(innerWidth-1,r.left+r.width/2)),Math.max(0,Math.min(innerHeight-1,r.top+r.height/2)));
  if(!hit||!node.contains(hit))return null;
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
 const registry=(globalThis as typeof globalThis & {baAgentObservation?:{id:string;map:Map<string,Entry>}}).baAgentObservation;
 const node=registry?.id===id?registry.map.get(element)?.node:undefined;
 return !!node?.isConnected&&(node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement?node.value:node.innerText)===text;
}
