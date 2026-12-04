export type ScriptedSearchOperation='capture'|'dispatch'|'verify';
export type ScriptedSearchStatus='ready'|'dispatched'|'verified'|'pending'|'unavailable';

/** Self-contained isolated-world entry point. Only a unique native search box
 * connected to its own rendered status region is supported. No form, click,
 * keyboard activation, arbitrary selector, page code, or navigation. */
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
 if(!visible(input)||input.matches('[role="combobox"]')||input.form||input.disabled||input.readOnly||input.matches(':disabled')||
  !input.closest('search,[role="search"]')||!['q','query','search','keyword','term'].includes(input.name)||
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
 const echoed=headings.flatMap(line=>{
  const match=/^(?:(?:search results|results|no (?:search )?results|[0-9]+ (?:search )?results) for)\s+(.+)$/i.exec(line);
  return match?[match[1].replace(/^(?:"(.+)"|“(.+)”|'(.+)')$/,(_all,a,b,c)=>a??b??c)]:[];
 });
 const wanted=query.normalize('NFKC').trim().replace(/\s+/gu,' ');
 const headline=JSON.stringify(headings);
 // The isolated-world binding stores native object identity rather than
 // accepting a site-controlled ID as proof that another node is the same.
 type Proof={nonce:string;input:HTMLInputElement;region:HTMLElement;headline:string;sent:boolean};
 const state=globalThis as typeof globalThis&{__browserAssistantScriptedSearch?:Proof};
 if(operation==='capture'){
  if(input.value!==''||echoed.includes(wanted))return 'unavailable';
  state.__browserAssistantScriptedSearch={nonce,input,region,headline,sent:false};
  return 'ready';
 }
 const proof=state.__browserAssistantScriptedSearch;
 if(!proof||proof.nonce!==nonce||proof.input!==input||proof.region!==region)return 'unavailable';
 if(operation==='dispatch'){
  if(proof.sent||input.value!==''||proof.headline!==headline||echoed.includes(wanted))return 'unavailable';
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
  if(!set)return 'unavailable';
  proof.sent=true;
  set.call(input,query);
  input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  return 'dispatched';
 }
 if(!proof.sent||input.value!==query)return 'unavailable';
 if(headline===proof.headline||!echoed.length||echoed.some(value=>value!==wanted))return 'pending';
 delete state.__browserAssistantScriptedSearch;
 return 'verified';
}
