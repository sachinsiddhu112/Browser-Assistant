import {afterEach,expect,it,vi} from 'vitest';
import {awaitNativeSearchObservation,captureNativeSearchResult,captureNativeSearchRoute,isScriptedSearchRoute,nativeSearchAuthority} from './native-search';
import {publicSearchAuthority} from './search-authority';

const url='https://example.org/docs';
afterEach(()=>vi.unstubAllGlobals());

it.each(['Search for useEffect on this website','Within the current site, search for useEffect','Search this site for useEffect'])(
 'binds a site query without granting public search: %s',goal=>{
  expect(nativeSearchAuthority(goal)).toEqual({query:'useEffect'});
  expect(publicSearchAuthority(goal,undefined,true)).toBeUndefined();
 });

it('refuses additional effects and leaves explicit document and public requests separate',()=>{
 for(const goal of ['Search this site for React; open result 2','Do not search this website for React','Search for my API key within this site',
  'Search Google for React','Search for React on the current page'])expect(nativeSearchAuthority(goal)).toBeUndefined();
 expect(publicSearchAuthority('Search for React on this website, then open the first result',undefined,true)).toBeUndefined();
 expect(publicSearchAuthority('Search Google for React',undefined,true)?.engine).toBe('google');
});

function fixtures(forms:{path?:string;method?:string;controls?:'extra'|'submit-override';landmark?:boolean;inputType?:string;onkeydown?:boolean}[],heading:string|string[]='Search results for C++ & React',page=url,fields:string[]=[],payload:readonly string[]=['/docs/result']){
 class Input {
  type:string;name='q';disabled=false;readOnly=false;
  constructor(type='search',private onkeydown=false){this.type=type;}
  checkVisibility=()=>true;closest=()=>null;hasAttribute=(name:string)=>this.onkeydown&&name==='onkeydown';
 }
 class Button {
  type='submit';name='';
  constructor(private override=false){}
  hasAttribute=(name:string)=>this.override&&name==='formaction';
 }
 vi.stubGlobal('HTMLInputElement',Input);
 vi.stubGlobal('HTMLButtonElement',Button);
 vi.stubGlobal('location',new URL(page));
 const root={id:'results',checkVisibility:()=>true,closest:()=>null,getAttribute:()=>null,
  querySelectorAll:()=>payload.map(href=>({href:new URL(href,page).href,innerText:'Rendered result',
   checkVisibility:()=>true,closest:()=>null,hasAttribute:()=>false}))};
 vi.stubGlobal('document',{querySelectorAll:(selector:string)=>selector==='form'?forms.map(form=>({
  action:new URL(form.path??'/docs/search',url).href, method:form.method??'get',target:'',
  checkVisibility:()=>true,closest:(selector:string)=>selector.startsWith('search')&&form.landmark?{}:null,hasAttribute:(name:string)=>name==='action',
  elements:[new Input(form.inputType,form.onkeydown),new Button(form.controls==='submit-override'),...(form.controls==='extra'?[{}]:[])],
 })): selector.startsWith('input[type="search"]')?fields.map(value=>({...new Input(),value})): (Array.isArray(heading)?heading:[heading]).map(innerText=>({innerText,checkVisibility:()=>true,querySelector:()=>null,
  closest:(selector:string)=>selector.startsWith('section,')?root:null}))});
}

it('reads one eligible same-origin route and encodes the exact query as a single value',()=>{
 fixtures([{}]);
 const route=captureNativeSearchRoute(url,'C++ & React');
 if(route.status!=='ready')throw Error('Search expected');
 expect(new URL(route.url).pathname).toBe('/docs/search');
 expect([...new URL(route.url).searchParams]).toEqual([['q','C++ & React']]);
 expect(captureNativeSearchRoute('https://example.org/stale','React')).toEqual({status:'unavailable'});
});

it('rejects ambiguous, cross-origin, POST, mutation-shaped and form-dependent routes',()=>{
 for(const forms of [[{path:'https://example.com/search'}],[{method:'post'}],[{path:'/billing/search'}],
  [{path:'/delete'}],[{path:'/search?scope=private'}],[{controls:'extra' as const}],[{controls:'submit-override' as const}]]){
  fixtures(forms);expect(captureNativeSearchRoute(url,'React')).toEqual({status:'pending'});
 }
});

it('allows a textbox only inside an explicit search landmark with a simple GET',()=>{
 fixtures([{inputType:'text'}]);expect(captureNativeSearchRoute(url,'React')).toEqual({status:'pending'});
 fixtures([{inputType:'text',landmark:true}]);expect(captureNativeSearchRoute(url,'React')).toEqual({
  status:'ready',url:'https://example.org/docs/search?q=React'});
 fixtures([{inputType:'text',landmark:true,onkeydown:true}]);expect(captureNativeSearchRoute(url,'React')).toEqual({status:'pending'});
 fixtures([{},{}]);expect(captureNativeSearchRoute(url,'React')).toEqual({status:'unavailable'});
});

it('polls readiness within a fixed budget and never resumes after unsafe ambiguity or cancellation',async()=>{
 const signal=new AbortController();
 const wait=vi.fn(async()=>{});
 const observe=vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValue('exact');
 expect(await awaitNativeSearchObservation(observe,signal.signal,wait)).toBe('exact');
 expect(observe).toHaveBeenCalledTimes(3);
 expect(wait).toHaveBeenCalledTimes(2);
 const unavailable=vi.fn().mockResolvedValueOnce(null).mockResolvedValue('unsafe');
 expect(await awaitNativeSearchObservation(unavailable,signal.signal,wait)).toBeUndefined();
 expect(unavailable).toHaveBeenCalledTimes(1);
 const missing=vi.fn().mockResolvedValue(undefined);
 expect(await awaitNativeSearchObservation(missing,signal.signal,wait)).toBeUndefined();
 expect(missing).toHaveBeenCalledTimes(10);
 const canceled=vi.fn().mockImplementation(async()=>{signal.abort();return 'late';});
 await expect(awaitNativeSearchObservation(canceled,signal.signal,wait)).rejects.toMatchObject({name:'AbortError'});
});

it('requires the exact reached query and rejects stale or ambiguous rendered evidence',()=>{
 const reached='https://example.org/search?q=C%2B%2B+%26+React';
 fixtures([],undefined,reached);expect(captureNativeSearchResult(reached)).toBe(true);
 expect(captureNativeSearchResult(url+'?q=React')).toBe(false);
 fixtures([],'Document details',reached);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'No results for “C++ & React”',reached,[],[]);expect(captureNativeSearchResult(reached)).toBe(true);
 fixtures([],'No results for “C++ & React”',reached);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],undefined,reached,[],[]);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],undefined,reached,[],['#fragment']);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'Search results for React',reached,['C++ & React']);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'5 search results',reached,['C++ & React']);expect(captureNativeSearchResult(reached)).toBe(true);
 fixtures([],'5 search results',reached,['C++ & React','Unrelated']);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'5 search results',reached);expect(captureNativeSearchResult(reached)).toBe(false);
});

it('grounds site suggestions without granting public search or selection',()=>{
 const goal='Show search suggestions for C++ & React on this site';
 expect(nativeSearchAuthority(goal)).toEqual({query:'C++ & React',suggestions:true});
 expect(publicSearchAuthority(goal,undefined,true)).toBeUndefined();
 expect(nativeSearchAuthority('Show suggestions for React and select the first on this site')).toBeUndefined();
 expect(nativeSearchAuthority('Search this site for C++ & React')).toEqual({query:'C++ & React'});
});

it('accepts only the single exact query on an otherwise unchanged public SPA route',()=>{
 expect(isScriptedSearchRoute(url,url+'?q=C%2B%2B%20%26%20React','C++ & React')).toBe(true);
 for(const candidate of [url+'?q=other',url+'?q=React&sort=top',url+'?q=React&q=React',
  url+'?q=React#fragment','https://example.org/other?q=React','https://example.com/docs?q=React','https://a@example.org/docs?q=React']){
  expect(isScriptedSearchRoute(url,candidate,'React')).toBe(false);
 }
});

it('rejects contradictory GET result totals and counts distinct rendered destinations',()=>{
 const reached='https://example.org/search?q=C%2B%2B+%26+React';
 const labels=['2 results for C++ & React','3 results for C++ & React'];
 fixtures([],labels,reached);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'1 results for C++ & React',reached,[],['/docs/one','/docs/two']);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'1 results for C++ & React',reached,[],['/docs/one','/docs/one#details']);expect(captureNativeSearchResult(reached)).toBe(true);
 fixtures([],'3 results for C++ & React',reached,[],['/docs/one','/docs/two']);expect(captureNativeSearchResult(reached)).toBe(true);
});
