import type {ScriptedSearchOperation,ScriptedSearchStatus} from './scripted-site-search';

/** Fixed isolated-world adapter for an explicit request to display site
 * suggestions. It opens only the verified widget's native input path.
 * For explicit selection it can bind one exact rendered suggestion link.
 * Navigation is reviewed and dispatched independently by the caller. */
export function scriptedSiteSuggestions(expectedUrl:string,query:string,nonce:string,operation:ScriptedSearchOperation|'inspect_option'|'recheck_option',selection?:string|null):ScriptedSearchStatus|{url:string}{
 if(location.href!==expectedUrl||location.protocol!=='https:'||document.visibilityState!=='visible'||
    !query||query.length>120||/[@<>;\u0000-\u001f]|https?:/i.test(query)||!/^[a-f\d-]{36}$/i.test(nonce))return 'unavailable';
 const unsafe='form,[contenteditable],dialog,[role="dialog"],[aria-modal="true"],[role="log"],[data-private],[data-sensitive]';
 const hidden='[hidden],[inert],[aria-hidden="true"]';
 if(document.querySelector('dialog[open],[aria-modal="true"]'))return 'unavailable';
 const visible=(element:HTMLElement)=>!element.closest(hidden)&&element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&
  element.getBoundingClientRect().width>0&&element.getBoundingClientRect().height>0;
 const controls=document.querySelectorAll<HTMLInputElement>('input:is([role="combobox"],[type="search"])');
 if(controls.length>30)return 'unavailable';
 const rendered=Array.from(controls).filter(visible);
 if(rendered.length!==1)return 'unavailable';
 const input=rendered[0],regionId=input.getAttribute('aria-controls')??'';
 if(!input.matches('[role="combobox"][aria-autocomplete="list"],[role="combobox"][aria-autocomplete="both"]')||
    !['text','search'].includes(input.type)||!input.closest('search,[role="search"]')||input.closest(unsafe)||input.form||
    input.disabled||input.readOnly||input.matches(':disabled')||!['q','query','search','keyword','term'].includes(input.name)||
    !input.id||!/^[A-Za-z][\w-]{0,63}$/.test(regionId)||!Array.from(input.attributes).every(({name})=>!name.startsWith('on'))||
    (input.maxLength>=0&&query.length>input.maxLength))return 'unavailable';
 const regions=document.querySelectorAll<HTMLElement>('#'+regionId);
 const region=regions[0];
 if(regions.length!==1||!region.matches('[role="listbox"]')||!region.closest('main,[role="main"]')||
    region.closest(unsafe)||region.contains(input))return 'unavailable';
 const choices=region.querySelectorAll<HTMLElement>('[role="option"]');
 if(choices.length>30)return 'unavailable';
 const renderedChoices=Array.from(choices).filter(choice=>visible(choice)&&!choice.closest(unsafe)&&
    choice.getAttribute('aria-disabled')!=='true'&&!!choice.innerText.trim());
 const isOpen=input.getAttribute('aria-expanded')==='true';
 // Both halves of the visible control must agree that results are new.
 const normalize=(text:string)=>text.normalize('NFKC').trim().replace(/\s+/gu,' ');
 const label=normalize(region.getAttribute('aria-label')??'');
 const echo=/^(?:search suggestions|suggestions|autocomplete suggestions) for (.+)$/i.exec(label)?.[1]
   .replace(/^(?:"(.+)"|“(.+)”|'(.+)')$/,(_all,a,b,c)=>a??b??c);
 const wanted=normalize(query);
 type Proof={nonce:string;input:HTMLInputElement;region:HTMLElement;sent:boolean;verified?:boolean;option?:HTMLElement;link?:HTMLAnchorElement;url?:string};
 const state=globalThis as typeof globalThis&{__browserAssistantSiteSuggestions?:Proof};
 if(operation==='capture'){
  if(input.value!==''||input.getAttribute('aria-expanded')!=='false'||renderedChoices.length||echo===wanted)return 'unavailable';
  state.__browserAssistantSiteSuggestions={nonce,input,region,sent:false};
  return 'ready';
 }
 const proof=state.__browserAssistantSiteSuggestions;
 if(!proof||proof.nonce!==nonce||proof.input!==input||proof.region!==region)return 'unavailable';
 if(operation==='dispatch'){
  if(proof.sent||input.value!==''||input.getAttribute('aria-expanded')!=='false'||renderedChoices.length||echo===wanted)return 'unavailable';
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
  if(!set)return 'unavailable';
  proof.sent=true;
  set.call(input,query);
  input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  return 'dispatched';
 }
 if(!proof.sent||input.value!==query)return 'unavailable';
 if(!isOpen||!visible(region)||!renderedChoices.length||echo!==wanted)return 'pending';
 if(operation==='inspect_option'||operation==='recheck_option'){
  if(!proof.verified||!selection)return 'unavailable';
  const matches=renderedChoices.filter(choice=>choice.closest('[role="listbox"]')===region&&
   normalize(choice.innerText)===normalize(selection));
  if(matches.length!==1)return 'unavailable';
  const option=matches[0],links=option.matches('a[href]')?[option as HTMLAnchorElement]:Array.from(option.querySelectorAll<HTMLAnchorElement>('a[href]'));
  if(links.length!==1||!visible(links[0]))return 'unavailable';
  const link=links[0];
  if(link.hasAttribute('download')||link.target&&link.target!=='_self')return 'unavailable';
  const url=new URL(link.href);
  if(url.origin!==location.origin||url.href===location.href||url.search||url.hash||url.username||url.password)return 'unavailable';
  if(operation==='inspect_option'){proof.option=option;proof.link=link;proof.url=url.href}
  if(proof.option!==option||proof.link!==link||proof.url!==url.href)return 'unavailable';
  return {url:url.href};
 }
 if(operation!=='verify')return 'unavailable';
 proof.verified=true;
 if(!selection)delete state.__browserAssistantSiteSuggestions;
 return 'verified';
}
