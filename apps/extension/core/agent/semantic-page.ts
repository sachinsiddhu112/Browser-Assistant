import type {AgentElementKind,AgentPurpose} from '@browser-assistant/shared';
type PageRequest={kind:'observe';id:string;draftText?:string;allowSend?:boolean;preferEditor?:boolean}|
 {kind:'target'|'expand'|'draft'|'send'|'select'|'verify_send'|'verify_existing_draft';id:string;element:string;text?:string;option?:string};
type LogicalRank={position:number;size:number};
type Entry={node:HTMLElement;kind:AgentElementKind;purpose:AgentPurpose;label:string;target?:string;container:Element|null;group?:Element;logicalRank?:LogicalRank|null;rankedViewport?:Element;collection?:'content'|'navigation';options?:{id:string;label:string}[]};
type RankedGroup={viewport:Element;id:string};
type ObservationRegistry={id:string;map:Map<string,Entry>;recheck:(entry:Entry)=>Entry|undefined};
/** Runs in Chrome's isolated world. References never leave the document. */
export function semanticPage(expectedUrl:string,request:PageRequest){
 if(location.href!==expectedUrl)return null;
 const host=globalThis as typeof globalThis & {
  baAgentObservation?:ObservationRegistry;
  baVerifiedEditor?:HTMLElement;
  baRankedGroups?:{ids:WeakMap<Element,RankedGroup>;next:number};
  baRenderedGroups?:{ids:WeakMap<Element,string>;next:number};
  baPendingDraft?:{id:string;element:string;node:HTMLElement};
  baDraftAnchor?:{id:string;element:string;node:HTMLElement};
 };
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
 // An ARIA catalog need not own its own scrollport. Bind the exact enclosing
 // scrollport, and test candidate visibility against all clips, not just the
 // outer document viewport. Competing vertically scrolling ancestors are
 // not equivalent to either the list or the document.
 const rankedViewport=(group:Element,link:Element)=>{
  const root=document.scrollingElement;
  if(!root)return;
  const box=link.getBoundingClientRect();
  let top=0,bottom=innerHeight,left=0,right=innerWidth,scrollport:Element|undefined,depth=0;
  for(let parent=link.parentElement;parent&&parent!==root;parent=parent.parentElement){
   if(++depth>32)return;
   const style=getComputedStyle(parent);
   if(/^(?:auto|scroll|hidden|clip)$/.test(style.overflowY)){
    const rect=parent.getBoundingClientRect(),offset=rect.top+parent.clientTop;
    top=Math.max(top,offset);bottom=Math.min(bottom,offset+parent.clientHeight);
    if(/^(?:auto|scroll)$/.test(style.overflowY)&&parent.scrollHeight>parent.clientHeight+1){
     if(scrollport||!parent.contains(group))return;
     scrollport=parent;
    }
    if(/^(?:hidden|clip)$/.test(style.overflowY)&&parent.scrollHeight>parent.clientHeight+1)return;
   }
   if(/^(?:auto|scroll|hidden|clip)$/.test(style.overflowX)){
    const rect=parent.getBoundingClientRect(),offset=rect.left+parent.clientLeft;
    left=Math.max(left,offset);right=Math.min(right,offset+parent.clientWidth);
   }
  }
  return top<bottom&&left<right&&box.bottom>top&&box.top<bottom&&box.right>left&&box.left<right?
   scrollport??root:undefined;
 };
 const rankedContainer='ul,ol,[role="list"],[role="grid"]';
 const rankMarkers='li[aria-posinset],li[aria-setsize],[role="listitem"][aria-posinset],[role="listitem"][aria-setsize]';
 const markedGroup=(group:Element,cache?:WeakMap<Element,boolean>)=>{
  if(!group.matches(rankedContainer))return false;
  const known=cache?.get(group);
  if(known!==undefined)return known;
  const markers=group.querySelectorAll(rankMarkers);
  const found=markers.length>500||Array.from(markers).some(marker=>marker.closest(rankedContainer)===group);
  cache?.set(group,found);
  return found;
 };
 const classify=(node:HTMLElement,cache?:WeakMap<Element,boolean>):Entry|undefined=>{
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
    const row=nav?null:node.closest('li,[role="listitem"]');
    let logicalRank:LogicalRank|null|undefined,viewport:Element|undefined;
    const direct=row&&row!==group&&row.closest(rankedContainer)===group?row:null;
    if(!nav&&(direct?.matches(rankMarkers)||markedGroup(group,cache))){
     viewport=rankedViewport(group,node);
     if(!viewport)return;
     const rank=direct?.getAttribute('aria-posinset')??'',size=direct?.getAttribute('aria-setsize')??'';
     logicalRank=/^[1-9][0-9]{0,4}$/.test(rank)&&/^[1-9][0-9]{0,4}$/.test(size)&&Number(rank)<=Number(size)?
      {position:Number(rank),size:Number(size)}:null;
    }
    return {node,kind:'link',purpose:nav?'navigation':'content_item',label,target:u.href,container,group,logicalRank,rankedViewport:viewport,collection:nav?'navigation':'content'};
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
 const recheck=(original:Entry)=>{
  const fresh=original.node.isConnected?classify(original.node):undefined;
  if(!fresh||fresh.kind!==original.kind||fresh.target!==original.target||fresh.label!==original.label||
     fresh.container!==original.container||fresh.purpose!==original.purpose||fresh.group!==original.group||
     fresh.rankedViewport!==original.rankedViewport||JSON.stringify(fresh.logicalRank)!==JSON.stringify(original.logicalRank))return;
  return fresh;
 };
 const editorSelector='input,textarea,[contenteditable]';
 const sentState=host as typeof host & {baPendingSend?:{id:string;element:string;field:HTMLElement}};
 const exactVisibleCopy=(text:string)=>Array.from(document.querySelectorAll<HTMLElement>('main *,[role="main"] *,[role="log"] *,article,article *')).slice(0,3500)
  .some(node=>node.childElementCount===0&&!node.closest('form,[contenteditable],textarea,input,button,[role="button"]')&&visible(node)&&node.innerText?.trim()===text.replace(/\r\n?/g,'\n').trim());
 const composePair=(button:Entry,text:string)=>{
  const editors=Array.from(document.querySelectorAll<HTMLElement>(editorSelector)).slice(0,300)
   .flatMap(n=>{const e=classify(n);return e?.kind==='editable'&&e.purpose!=='search'&&n===host.baVerifiedEditor&&fieldValue(n)===text.replace(/\r\n?/g,'\n')?[e]:[]});
  if(editors.length!==1)return;
  const field=editors[0];
  if(button.container||field.container)return button.container&&button.container===field.container?field.node:undefined;
  let near=field.node.parentElement;
  for(let i=0;i<5&&near&&near!==document.body&&near.tagName!=='MAIN';i++,near=near.parentElement)
   if(near.contains(button.node))return field.node;
 };
 if(request.kind==='verify_existing_draft'){
  const anchor=host.baDraftAnchor;
  if(!anchor||anchor.id!==request.id||anchor.element!==request.element||!request.text||
    !anchor.node.isConnected||!hit(anchor.node))return null;
  // Exact original editor only. Replacements and ambiguous controls are
  // unverified, even when another control contains identical text.
  const editor=classify(anchor.node);
  if(editor?.kind!=='editable'||editor.purpose!=='composer'||
    fieldValue(anchor.node)!==request.text.replace(/\r\n?/g,'\n'))return null;
  host.baVerifiedEditor=anchor.node;
  return {kind:'verified' as const};
 }
 if(request.kind==='verify_send'){
  const pending=sentState.baPendingSend;
  if(!pending||pending.id!==request.id||pending.element!==request.element||!request.text)return null;
  if(pending.field.isConnected&&fieldValue(pending.field).trim())return null;
  if(exactVisibleCopy(request.text)){
   delete sentState.baPendingSend;
   delete host.baDraftAnchor;
   delete host.baVerifiedEditor;
   return {kind:'verified' as const};
  }
  return null;
 }
 if(request.kind==='observe'){
  const map=new Map<string,Entry>();
  // Share marker lookups only within this synchronous observation, never
  // with a later target/scroll preflight that must see new DOM.
  const markerCache=new WeakMap<Element,boolean>();
  const general=Array.from(document.querySelectorAll<HTMLElement>(editorSelector+',button,[role="button"],select,details')).slice(0,600);
  const controls=request.preferEditor?[...new Set([
   ...Array.from(document.querySelectorAll<HTMLElement>(editorSelector)).slice(0,250),
   ...general,
  ])].slice(0,600):general;
  const links=Array.from(document.querySelectorAll<HTMLElement>('a[href]')).slice(0,400);
  for(const node of [...controls,...links]){
   const entry=classify(node,markerCache);
   if(!entry)continue;
   if(entry.purpose==='send'&&(!request.allowSend||!request.draftText||!composePair(entry,request.draftText)))continue;
   map.set('e'+(map.size+1),entry);
   if(map.size>=32)break;
  }
  host.baAgentObservation={id:request.id,map,recheck};
  // No form values, hidden content, entire DOM, or URLs in the model observation.
  const text=Array.from(document.querySelectorAll<HTMLElement>('main h1,main h2,main p,article h1,article p')).slice(0,100)
   .filter(x=>visible(x)&&!x.closest('form,[contenteditable],[data-private],[data-sensitive],[data-message-author-role]')&&
    !x.querySelector('input,textarea,[contenteditable],[data-private],[data-sensitive]'))
   .slice(0,8).map(x=>clean(x.innerText)).filter(Boolean);
  // Local-only metadata; the cloud projection deliberately omits it.
  const headings=Array.from(document.querySelectorAll<HTMLElement>('main h1,main h2,main h3,main h4,article h1,article h2,article h3,article h4,[role="main"] [role="heading"]')).slice(0,160)
   .filter(x=>visible(x)&&!x.closest('form,nav,aside,[contenteditable],[data-private],[data-sensitive],[data-message-author-role],[role="log"]')&&
    !x.querySelector('input,textarea,[contenteditable],[data-private],[data-sensitive]'))
   .map(x=>clean(x.innerText)).filter(Boolean).slice(0,12);
  const page={title:clean(document.title),headings:[...new Set(headings)]};
  const groups=new Map<Element,string>();
  const ranked=new Map<Element,Set<Element>>();
  for(const entry of map.values()){
   if(!entry.group||entry.logicalRank===undefined)continue;
   const scopes=ranked.get(entry.group)??new Set<Element>();
   if(entry.rankedViewport)scopes.add(entry.rankedViewport);
   ranked.set(entry.group,scopes);
  }
  const rankedGroups=host.baRankedGroups??={ids:new WeakMap(),next:0};
  const renderedGroups=host.baRenderedGroups??={ids:new WeakMap(),next:0};
  const items=Array.from(map).flatMap(([id,entry])=>{
   if(entry.kind!=='link'||!entry.target||!entry.group)return [];
   const {group,logicalRank}=entry;
   let groupId=groups.get(group);
   if(!groupId){
    if(ranked.has(group)){
     const scopes=ranked.get(group)!;
     if(scopes.size!==1)return [];
     const [viewport]=scopes;
     const old=rankedGroups.ids.get(group);
     if(old?.viewport===viewport)groupId=old.id;
     else{
      if(rankedGroups.next>=512)return [];
      groupId='ranked-'+(++rankedGroups.next);
      rankedGroups.ids.set(group,{id:groupId,viewport});
     }
    }else{
     // A group ID belongs to its exact DOM group for this document, not
     // the current viewport's order of discovery. Identical replacements
     // and reparenting to another list cannot inherit its ordinal binding.
     groupId=renderedGroups.ids.get(group);
     if(!groupId){
      if(renderedGroups.next>=512)return [];
      groupId='g'+(++renderedGroups.next);
      renderedGroups.ids.set(group,groupId);
     }
    }
    groups.set(group,groupId);
   }
   return [{id,title:entry.label,url:entry.target,groupId,collection:entry.collection??'content',
    ...(ranked.has(group)?{logicalRank:logicalRank??null}:{}),card:!!entry.node.querySelector('h2,h3,h4,[role="heading"]')}];
  });
  return {kind:'observation' as const,id:request.id,items,elements:Array.from(map,([id,e])=>({id,kind:e.kind,label:e.label,purpose:e.purpose,...(e.options?{options:e.options}:{})})),text,page,canSend:[...map.values()].some(e=>e.purpose==='send')};
 }
 const registry=host.baAgentObservation;
 const original=registry?.id===request.id?registry.map.get(request.element):undefined;
 const currentEntry=()=>original?recheck(original):undefined;
 const current=currentEntry();
 if(!current||!original)return request.kind==='draft'?{kind:'stale' as const}:null;
 if(request.kind==='target'&&current.kind==='link')return {kind:'link' as const,url:current.target!};
 if(request.kind==='expand'&&current.kind==='disclosure'&&current.node instanceof HTMLDetailsElement){
  current.node.open=true;
  return current.node.isConnected&&current.node.open?{kind:'verified' as const}:{kind:'changed' as const};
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
  const text=request.text.replace(/\r\n?/g,'\n');
  const field=node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement;
  const occupied=()=>!!fieldValue(node).trim()||(!field&&!!node.querySelector(
   'img,svg,video,audio,iframe,object,embed,canvas,input,textarea,select'
  ));
  if(occupied())return {kind:'occupied' as const};
  if(!hit(node))return {kind:'stale' as const};
  if(node instanceof HTMLInputElement&&text.includes('\n'))return {kind:'unsupported' as const};
  const setter=field?Object.getOwnPropertyDescriptor(
   node instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLTextAreaElement.prototype,'value'
  )?.set:undefined;
  if(field?!setter:typeof document.execCommand!=='function')return {kind:'unsupported' as const};
  try{node.focus({preventScroll:true})}catch{return {kind:'unsupported' as const}}
  // Focus handlers may synchronously replace the editor or make it read-only.
  // Never apply approval for this node to its replacement, even with the same label.
  if(location.href!==expectedUrl||!currentEntry()||!hit(node))return {kind:'stale' as const};
  if(document.activeElement!==node)return {kind:'unsupported' as const};
  if(occupied())return {kind:'occupied' as const};
  if(!field){
   const selection=document.getSelection();
   if(!selection)return {kind:'unsupported' as const};
   const ownsCaret=()=>selection.isCollapsed&&!!selection.anchorNode&&node.contains(selection.anchorNode)&&
    !(selection.anchorNode instanceof Element?selection.anchorNode:selection.anchorNode.parentElement)?.closest('[contenteditable="false"]');
   // Preserve the editor's own caret after focus. If there is no caret in the
   // editing host, establish one without selecting or clearing its DOM.
   if(!ownsCaret()){
    try{
     const range=document.createRange();
     let block=node;
     for(let depth=0;depth<8;depth++){
      const child=block.firstElementChild;
      if(!(child instanceof HTMLElement)||!child.isContentEditable||!child.matches('div,p,li,blockquote,pre'))break;
      block=child;
     }
     range.setStart(block,0);
     range.collapse(true);
     selection.removeAllRanges();
     selection.addRange(range);
    }catch{return {kind:'unsupported' as const}}
   }
   if(location.href!==expectedUrl||!currentEntry()||!hit(node)||document.activeElement!==node||!ownsCaret())
    return {kind:'stale' as const};
   if(occupied())return {kind:'occupied' as const};
  }
  delete host.baVerifiedEditor;
  const ticket={id:request.id,element:request.element,node};
  host.baPendingDraft=ticket;
  host.baDraftAnchor=ticket;
  try{
   if(field){
    setter!.call(node,text);
    node.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:text}));
   }else if(!document.execCommand('insertText',false,text)){
    // The page may have reacted to an attempted edit even when the command
    // reports failure. Never fall back to assigning innerHTML/textContent.
    delete host.baPendingDraft;
    return {kind:'uncertain' as const};
   }
  }catch{
   delete host.baPendingDraft;
   return {kind:'uncertain' as const};
  }
  return {kind:'changed' as const};
 }
 return null;
}

export async function verifyDraft(expectedUrl:string,id:string,element:string,text:string){
 const host=globalThis as typeof globalThis & {
  baAgentObservation?:ObservationRegistry;
  baVerifiedEditor?:HTMLElement;
  baPendingDraft?:{id:string;element:string;node:HTMLElement};
 };
 const ticket=host.baPendingDraft;
 if(!ticket||ticket.id!==id||ticket.element!==element)return false;
 const {node}=ticket;
 const expected=text.replace(/\r\n?/g,'\n');
 const read=()=>node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement?node.value:node.innerText;
 // Observe through async framework reconciliation; require the exact text to
 // survive a minimum dwell, and reject all replacements after an attempted edit.
 let consecutive=0;
 try{
  for(let sample=0;sample<=10;sample++){
   const registry=host.baAgentObservation;
   if(location.href!==expectedUrl||!node.isConnected||host.baPendingDraft!==ticket||registry?.id!==id||
      registry.map.get(element)?.node!==node||node.matches(':disabled,[readonly],[aria-readonly="true"]')||
      node.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],fieldset:disabled')||
      (!(node instanceof HTMLInputElement)&&!(node instanceof HTMLTextAreaElement)&&!node.isContentEditable)||
      !node.getClientRects().length||getComputedStyle(node).visibility!=='visible')return false;
   consecutive=read()===expected?consecutive+1:0;
   if(sample>=4&&consecutive>=4){host.baVerifiedEditor=node;return true}
   if(sample<10)await new Promise<void>(resolve=>setTimeout(resolve,100));
  }
  return false;
 }finally{if(host.baPendingDraft===ticket)delete host.baPendingDraft}
}

/** Isolated world: scroll only the container from the exact ranked observation.
 * No injected selector, parent frame, model-chosen node, or fallback if stale. */
export async function scrollObservedRankedList(expectedUrl:string,observationId:string,groupId:string,direction:'up'|'down'='down',allowBackground=false){
 if(location.href!==expectedUrl||(!allowBackground&&document.visibilityState!=='visible')||document.querySelector('dialog[open],[aria-modal="true"]'))return 'not_dispatched' as const;
 const state=globalThis as typeof globalThis & {
  baAgentObservation?:ObservationRegistry;baRankedGroups?:{ids:WeakMap<Element,RankedGroup>};
 };
 const registry=state.baAgentObservation;
 if(registry?.id!==observationId)return 'not_dispatched' as const;
 const anchors=[...registry.map.values()].filter(entry=>entry.group&&entry.logicalRank&&
  state.baRankedGroups?.ids.get(entry.group)?.id===groupId);
 if(!anchors.length||anchors.some(entry=>!registry.recheck(entry)))return 'not_dispatched' as const;
 const groups=new Set(anchors.map(entry=>entry.group!));
 if(groups.size!==1)return 'not_dispatched' as const;
 const group=[...groups][0];
 const viewport=state.baRankedGroups?.ids.get(group)?.viewport;
 if(!viewport?.isConnected||!viewport.contains(group)||anchors.some(entry=>entry.rankedViewport!==viewport)||
    (direction==='down'?viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop:viewport.scrollTop)<2)return 'not_dispatched' as const;
 const before=viewport.scrollTop,available=viewport===document.scrollingElement?innerHeight:viewport.clientHeight;
 if(available<2)return 'not_dispatched' as const;
 viewport.scrollBy({top:(direction==='down'?1:-1)*Math.max(1,Math.round(available*.68)),behavior:'instant'});
 await new Promise(resolve=>setTimeout(resolve,150));
 return viewport.isConnected&&group.isConnected&&viewport.contains(group)&&location.href===expectedUrl&&
  (allowBackground||document.visibilityState==='visible')&&(viewport.scrollTop-before)*(direction==='down'?1:-1)>0?'verified' as const:'uncertain' as const;
}

/** Isolated world: distinguish a provably untouched page from a scroll whose
 * movement could not be measured after dispatch. */
export async function scrollObservedDocument(expectedUrl:string,direction:'up'|'down'){
 if((direction!=='up'&&direction!=='down')||location.href!==expectedUrl||document.visibilityState!=='visible'||
    document.querySelector('dialog[open],[aria-modal="true"]'))return 'not_dispatched' as const;
 const root=document.scrollingElement,before=scrollY,sign=direction==='down'?1:-1;
 const remaining=sign===1?(root?.scrollHeight??0)-before-innerHeight:before;
 if(!root||remaining<2||innerHeight<2)return 'not_dispatched' as const;
 scrollBy({top:Math.round(innerHeight*.78)*sign,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
 await new Promise(resolve=>setTimeout(resolve,490));
 return location.href===expectedUrl&&document.visibilityState==='visible'&&
  root===document.scrollingElement&&(scrollY-before)*sign>1?'verified' as const:'uncertain' as const;
}
