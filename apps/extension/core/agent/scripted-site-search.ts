export type ScriptedSearchOperation='capture'|'dispatch'|'dispatch_approved_button'|'verify';
export type ScriptedSearchStatus='ready'|'review_button'|'dispatched'|'verified'|'pending'|'unavailable';

/** Self-contained isolated-world entry point. Only a unique native search box
 * connected to its own rendered status region is supported. A labeled region
 * must show a fresh list or explicit empty result, not just an updated label.
 * A narrowly bound native Search button requires a separate explicit review.
 * No form submit, keyboard activation, arbitrary selector, page code, or navigation. */
export function scriptedSiteSearch(expectedUrl:string,query:string,nonce:string,operation:ScriptedSearchOperation):ScriptedSearchStatus{
 if(location.href!==expectedUrl||location.protocol!=='https:'||document.visibilityState!=='visible'||
  !query.trim()||query.length>120||/[@<>;\u0000-\u001f]|https?:/i.test(query)||!/^[a-f\d-]{36}$/i.test(nonce))return 'unavailable';
 const privateOrInteractive='form,[contenteditable],dialog,[role="dialog"],[aria-modal="true"],[role="log"],[data-private],[data-sensitive],[hidden],[inert],[aria-hidden="true"]';
 if(document.querySelector('dialog[open],[aria-modal="true"]'))return 'unavailable';
 const visible=(element:HTMLElement)=>element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  !element.closest(privateOrInteractive)&&element.getBoundingClientRect().width>0&&element.getBoundingClientRect().height>0;
 const all=document.querySelectorAll<HTMLInputElement>('input[type="search"]');
 if(all.length>30)return 'unavailable';
 // Unrelated forms count as competing controls if visible, even though this
 // lane cannot operate them. Do not let their presence choose a different UI.
 const rendered=Array.from(all).filter(input=>input.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  !input.closest('[hidden],[inert],[aria-hidden="true"]'));
 if(rendered.length!==1)return 'unavailable';
 const input=rendered[0];
 const regionId=input.getAttribute('aria-controls')??'';
 const landmark=input.closest('search,[role="search"]');
 if(!visible(input)||input.matches('[role="combobox"]')||input.form||input.disabled||input.readOnly||input.matches(':disabled')||
  !landmark||!['q','query','search','keyword','term'].includes(input.name)||
  !/^[A-Za-z][\w-]{0,63}$/.test(regionId)||!input.id||
  !Array.from(input.attributes).every(({name})=>!name.startsWith('on'))||
  (input.maxLength>=0&&query.length>input.maxLength))return 'unavailable';
 const regions=document.querySelectorAll<HTMLElement>('#'+regionId);
 const region=regions[0];
 if(regions.length!==1||!region.matches('[role="status"],[aria-live="polite"]')||region.contains(input)||
    !region.closest('main,[role="main"]')||!visible(region))return 'unavailable';
 const markers=region.querySelectorAll<HTMLElement>('h1,h2,h3,h4,[role="heading"]');
 if(markers.length>12)return 'unavailable';
 const headings=Array.from(markers).filter(node=>visible(node)&&!node.querySelector(privateOrInteractive))
  .map(node=>node.innerText.normalize('NFKC').trim().replace(/\s+/gu,' ').slice(0,230));
 const queryEcho=(label:string)=>{
  const match=/^(?:(?:search results|results|no (?:search )?results|[0-9]+ (?:search )?results) for)\s+(.+)$/i.exec(label);
  return match?.[1].replace(/^(?:"(.+)"|“(.+)”|'(.+)')$/,(_all,a,b,c)=>a??b??c);
 };
 const echoed=headings.map(queryEcho).filter(value=>value!==undefined);
 const rawLabel=region.getAttribute('aria-label');
 if(rawLabel!==null&&rawLabel.length>230)return 'unavailable';
 const label=rawLabel?.normalize('NFKC').trim().replace(/\s+/gu,' ')??null;
 const labeled=label!==null;
 // A native button must have an explicit same-result binding and ordinary
 // visible Search text; do not infer a control from position, icons or labels
 // alone. Separate its approval from the existing live-input-only action.
 let button:HTMLButtonElement|null=null;
 if(operation!=='verify'){
  const controls=landmark.querySelectorAll<HTMLElement>('button,[role="button"],input[type="button"],input[type="submit"]');
  if(controls.length>24)return 'unavailable';
  const candidates=Array.from(controls).filter(node=>visible(node)&&
   (node.getAttribute('aria-controls')===regionId||/^(?:search|find)$/i.test(
    (node.getAttribute('aria-label')??node.innerText??'').trim())));
  const bound=candidates.filter(node=>node.getAttribute('aria-controls')===regionId);
  if(bound.length>0){
   const candidate=bound[0];
   if(candidates.length!==1||bound.length!==1||!/^search$/i.test(candidate.innerText?.trim()??'')||!labeled||!(candidate instanceof HTMLButtonElement)||candidate.getAttribute('type')!=='button'||
     candidate.closest('search,[role="search"]')!==landmark||candidate.form||candidate.matches(':disabled')||
     candidate.hasAttribute('title')||candidate.hasAttribute('aria-labelledby')||
     (candidate.hasAttribute('aria-label')&&candidate.getAttribute('aria-label')?.trim()!==candidate.innerText.trim())||
     Array.from(candidate.attributes).some(({name})=>name.startsWith('on')||name.startsWith('form')||
      ['popovertarget','command','commandfor','aria-haspopup','aria-expanded','aria-pressed','aria-disabled'].includes(name))||
     candidate.querySelector('a,input,button,[contenteditable],[role],'+privateOrInteractive))return 'unavailable';
   button=candidate;
  }
 }
 const resultPayload=():string|null|undefined=>{
  const lists=region.querySelectorAll<HTMLElement>('ul,ol,[role="list"]');
  const messages=region.querySelectorAll<HTMLElement>('p,[role="status"]');
  if(lists.length>12||messages.length>40)return undefined;
  const shownLists=Array.from(lists).filter(visible);
  const empty=Array.from(messages).filter(node=>visible(node)&&!node.querySelector(privateOrInteractive)&&
   /^(?:no (?:search )?results(?: found)?|0 (?:search )?results)[.!]?$/i.test(node.innerText.trim()));
  if(shownLists.length>1||empty.length>1||shownLists.length&&empty.length)return undefined;
  if(!shownLists.length)return empty.length?'empty':null;
  const nodes=Array.from(shownLists[0].children);
  if(nodes.length>24)return undefined;
  if(!nodes.length)return null;
  const items:string[]=[];
  for(const node of nodes){
   if(!(node instanceof HTMLElement)||!node.matches('li,[role="listitem"]')||!visible(node)||node.querySelector(privateOrInteractive))return undefined;
   const title=node.innerText.normalize('NFKC').trim().replace(/\s+/gu,' ');
   if(!title||title.length>240)return undefined;
   items.push(title);
  }
  return JSON.stringify(items);
 };
 const wanted=query.normalize('NFKC').trim().replace(/\s+/gu,' ');
 const headline=JSON.stringify(headings);
 // The isolated-world binding stores native object identity rather than
 // accepting a site-controlled ID as proof that another node is the same.
 type Proof={nonce:string;query:string;input:HTMLInputElement;region:HTMLElement;button:HTMLButtonElement|null;headline:string;label:string|null;
  payload:string|null;lastCandidate:string|null;sent:boolean};
 const state=globalThis as typeof globalThis&{__browserAssistantScriptedSearch?:Proof};
 if(operation==='capture'){
  if(input.value!==''||echoed.includes(wanted)||labeled&&
   (queryEcho(label)===wanted||region.getAttribute('aria-busy')==='true'))return 'unavailable';
  const payload=labeled?resultPayload():null;
  if(payload===undefined)return 'unavailable';
  state.__browserAssistantScriptedSearch={nonce,query,input,region,button,headline,label,payload,lastCandidate:null,sent:false};
  return button?'review_button':'ready';
 }
 const proof=state.__browserAssistantScriptedSearch;
 if(!proof||proof.nonce!==nonce||proof.query!==query||proof.input!==input||proof.region!==region)return 'unavailable';
 if(operation==='dispatch'||operation==='dispatch_approved_button'){
  if(proof.button!==button||!!button!==(operation==='dispatch_approved_button')||proof.sent||input.value!==''||proof.headline!==headline||proof.label!==label||echoed.includes(wanted)||
   labeled&&(region.getAttribute('aria-busy')==='true'||proof.payload!==resultPayload()))return 'unavailable';
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
  if(!set)return 'unavailable';
  proof.sent=true;
  set.call(input,query);
  // Do not also send input or Enter to a button-based site: either can fire
  // an independent search. DOM setter + exactly one native activation.
  if(button)HTMLElement.prototype.click.call(button);
  else input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  return 'dispatched';
 }
 if(!proof.sent||input.value!==query)return 'unavailable';
 if(proof.label!==null){
  const payload=labeled?resultPayload():null;
  const inconsistent=(message:string)=>payload==='empty'?
   /^[1-9]\d* (?:search )?results for\b/i.test(message):
   /^(?:no|0) (?:search )?results for\b/i.test(message);
  if(!labeled||region.getAttribute('aria-busy')==='true'||queryEcho(label)!==wanted||inconsistent(label)||
   echoed.some(value=>value!==wanted)||headings.some(inconsistent)||payload==null||payload===proof.payload){
   proof.lastCandidate=null;
   return 'pending';
  }
  if(proof.lastCandidate!==payload){
   proof.lastCandidate=payload;
   return 'pending';
  }
 }else if(labeled||headline===proof.headline||!echoed.length||echoed.some(value=>value!==wanted))return 'pending';
 delete state.__browserAssistantScriptedSearch;
 return 'verified';
}
