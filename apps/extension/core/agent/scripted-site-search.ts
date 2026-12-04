export type ScriptedSearchOperation='capture'|'dispatch'|'dispatch_approved_button'|'dispatch_approved_keyboard'|'verify';
export type ScriptedSearchStatus='ready'|'review_button'|'review_keyboard'|'dispatched'|'verified'|'pending'|'unavailable';

/** Self-contained isolated-world entry point. Only a unique native search box
 * connected to its own rendered status region is supported. Result evidence
 * must show a fresh list or explicit empty result, not just an updated label.
 * A narrowly bound native Search button or explicitly search-hinted keyboard
 * control requires separate review. No form submit, arbitrary selector, page
 * code, navigation, or follow-up attempt after possible dispatch. */
export function scriptedSiteSearch(expectedUrl:string,query:string,nonce:string,operation:ScriptedSearchOperation):ScriptedSearchStatus{
 if((operation!=='verify'&&location.href!==expectedUrl)||location.protocol!=='https:'||document.visibilityState!=='visible'||
  !query.trim()||query.length>120||/[@<>;\u0000-\u001f]|https?:/i.test(query)||!/^[a-f\d-]{36}$/i.test(nonce))return 'unavailable';
 const privateOrInteractive='form,[contenteditable],dialog,[role="dialog"],[aria-modal="true"],[role="log"],[data-private],[data-sensitive],[hidden],[inert],[aria-hidden="true"]';
 if(document.querySelector('dialog[open],[aria-modal="true"]'))return 'unavailable';
 const visible=(element:HTMLElement)=>element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  !element.closest(privateOrInteractive)&&element.getBoundingClientRect().width>0&&element.getBoundingClientRect().height>0;
 const all=document.querySelectorAll<HTMLInputElement>('input[type="search"],input[type="text"][role="searchbox"],input:not([type])[role="searchbox"]');
 if(all.length>30)return 'unavailable';
 // Unrelated forms count as competing controls if visible, even though this
 // lane cannot operate them. Do not let their presence choose a different UI.
 const rendered=Array.from(all).filter(input=>input.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  !input.closest('[hidden],[inert],[aria-hidden="true"]'));
 if(rendered.length!==1)return 'unavailable';
 const input=rendered[0];
 const regionId=input.getAttribute('aria-controls')??'';
 const landmark=input.closest('search,[role="search"]');
 if(!visible(input)||input.matches('[role="combobox"]')||input.hasAttribute('aria-autocomplete')||
  !['search','text'].includes(input.type)||input.type==='text'&&input.getAttribute('role')!=='searchbox'||
  input.form||input.disabled||input.readOnly||input.matches(':disabled')||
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
 const enterHint=input.getAttribute('enterkeyhint');
 const keyboard=enterHint?.toLowerCase()==='search';
 if(keyboard&&!labeled)return 'unavailable';
 if(operation!=='verify'){
  const controls=landmark.querySelectorAll<HTMLElement>('button,[role="button"],input[type="button"],input[type="submit"]');
  if(controls.length>24)return 'unavailable';
  const candidates=Array.from(controls).filter(node=>visible(node)&&
   (node.getAttribute('aria-controls')===regionId||/^(?:search|find)$/i.test(
    (node.getAttribute('aria-label')??node.innerText??'').trim())));
  const bound=candidates.filter(node=>node.getAttribute('aria-controls')===regionId);
  if(candidates.length&&!bound.length||keyboard&&candidates.length)return 'unavailable';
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
  const explicitEmpty=/^(?:no (?:search )?results(?: found)?|0 (?:search )?results)[.!]?$/i;
  const keyedEmpty=/^(?:no|0) (?:search )?results for\b/i;
  const empty=Array.from(messages).filter(node=>visible(node)&&!node.querySelector(privateOrInteractive)&&
   (explicitEmpty.test(node.innerText.trim())||keyedEmpty.test(node.innerText.trim())&&queryEcho(node.innerText.trim())===wanted));
  const headingEmpty=headings.some(heading=>keyedEmpty.test(heading)&&queryEcho(heading)===wanted);
  if(shownLists.length>1||empty.length>1||shownLists.length&&(empty.length||headingEmpty))return undefined;
  if(!shownLists.length)return empty.length||headingEmpty?'empty':null;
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
 const controlKey=JSON.stringify([input.id,input.name,input.type,input.getAttribute('role'),regionId]);
 type Proof={nonce:string;query:string;input:HTMLInputElement;region:HTMLElement;landmark:Element;button:HTMLButtonElement|null;enterHint:string|null;controlKey:string;headline:string;label:string|null;
  payload:string|null;lastCandidate:string|null;sent:boolean;resultRoute?:string;sourceUrl:string};
 const state=globalThis as typeof globalThis&{__browserAssistantScriptedSearch?:Proof};
 if(operation==='capture'){
  if(input.value!==''||echoed.includes(wanted)||region.getAttribute('aria-busy')==='true'||labeled&&queryEcho(label)===wanted)return 'unavailable';
  const payload=resultPayload();
  if(payload===undefined)return 'unavailable';
  const source=new URL(expectedUrl);
  let resultRoute:string|undefined;
  if((button||keyboard)&&!source.search&&!source.hash){
   source.searchParams.set(input.name,query);
   resultRoute=source.href;
  }
  state.__browserAssistantScriptedSearch={nonce,query,input,region,landmark,button,enterHint,controlKey,headline,label,payload,
   lastCandidate:null,sent:false,sourceUrl:expectedUrl,resultRoute};
  return button?'review_button':keyboard?'review_keyboard':'ready';
 }
 const proof=state.__browserAssistantScriptedSearch;
 if(!proof||proof.nonce!==nonce||proof.query!==query||proof.input!==input||proof.region!==region||proof.landmark!==landmark||proof.controlKey!==controlKey)return 'unavailable';
 if(operation!=='verify'){
  const expected=button?'dispatch_approved_button':keyboard?'dispatch_approved_keyboard':'dispatch';
  if(operation!==expected||proof.button!==button||proof.enterHint!==enterHint||proof.sent||input.value!==''||
   proof.headline!==headline||proof.label!==label||echoed.includes(wanted)||region.getAttribute('aria-busy')==='true'||
   proof.payload!==resultPayload())return 'unavailable';
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
  if(!set)return 'unavailable';
  proof.sent=true;
  set.call(input,query);
  // Exactly one event on the bound control. In particular, do not also
  // send input, keyup, or submit. Sites requiring a trusted event report
  // unverified and do not receive a second interaction.
  if(button)HTMLElement.prototype.click.call(button);
  else if(keyboard)input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,composed:true,cancelable:true}));
  else input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  return 'dispatched';
 }
 if(!proof.sent||proof.sourceUrl!==expectedUrl||input.value!==query)return 'unavailable';
 if(location.href!==expectedUrl){
  // Compare decoded parameter values, not URL encoding details. Use the exact
  // original input parameter name, origin, path, and single authorized value.
  if(!proof.resultRoute)return 'unavailable';
  const intended=new URL(proof.resultRoute),actual=new URL(location.href);
  if(actual.origin!==intended.origin||actual.pathname!==intended.pathname||actual.username||actual.password||
     actual.hash||actual.searchParams.size!==1||actual.searchParams.get(proof.input.name)!==query||
     intended.searchParams.get(proof.input.name)!==query)return 'unavailable';
 }
 const payload=resultPayload();
 const inconsistent=(message:string)=>payload==='empty'?
  /^[1-9]\d* (?:search )?results for\b/i.test(message):
  /^(?:no|0) (?:search )?results for\b/i.test(message);
 const queryAssociated=proof.label!==null?labeled&&queryEcho(label)===wanted&&!inconsistent(label):
  !labeled&&headline!==proof.headline&&echoed.length>0;
 // Explicit result counts are comparable only within this one result
 // region. A total may exceed the rendered list (pagination), but two
 // contradictory totals or a total below the visible list are not proof.
 const totals=[...headings,...(label===null?[]:[label])].flatMap(message=>{
  const count=/^(\d+) (?:search )?results for\b/i.exec(message);
  return count?[Number(count[1])]:[];
 });
 const visibleCount=payload&&payload!=='empty'?(JSON.parse(payload) as string[]).length:0;
 if(!queryAssociated||region.getAttribute('aria-busy')==='true'||echoed.some(value=>value!==wanted)||
  headings.some(inconsistent)||totals.some(n=>!Number.isSafeInteger(n)||n<visibleCount)||
  new Set(totals).size>1||payload==null||payload===proof.payload){
  proof.lastCandidate=null;
  return 'pending';
 }
 // The result association must settle as well as the list. A changing
 // query heading or status label cannot provide two matching observations.
 const candidate=JSON.stringify([location.href,payload,headline,label]);
 if(proof.lastCandidate!==candidate){
  proof.lastCandidate=candidate;
  return 'pending';
 }
 delete state.__browserAssistantScriptedSearch;
 return 'verified';
}
