import {afterEach,expect,it,vi} from 'vitest';
import {captureNativeSearchResult,captureNativeSearchRoute,nativeSearchAuthority} from './native-search';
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

function fixtures(forms:{path?:string;method?:string;controls?:'extra'|'submit-override'}[],heading='Search results for C++ & React',page=url,fields:string[]=[]){
 class Input {
  type='search';name='q';disabled=false;readOnly=false;
  checkVisibility=()=>true;closest=()=>null;hasAttribute=()=>false;
 }
 class Button {
  type='submit';name='';
  constructor(private override=false){}
  hasAttribute=(name:string)=>this.override&&name==='formaction';
 }
 vi.stubGlobal('HTMLInputElement',Input);
 vi.stubGlobal('HTMLButtonElement',Button);
 vi.stubGlobal('location',new URL(page));
 vi.stubGlobal('document',{querySelectorAll:(selector:string)=>selector==='form'?forms.map(form=>({
  action:new URL(form.path??'/docs/search',url).href, method:form.method??'get',target:'',
  checkVisibility:()=>true,closest:()=>null,hasAttribute:(name:string)=>name==='action',
  elements:[new Input(),new Button(form.controls==='submit-override'),...(form.controls==='extra'?[{}]:[])],
 })): selector==='input[type="search"]'?fields.map(value=>({...new Input(),value})): [{innerText:heading,checkVisibility:()=>true,closest:()=>null}]});
}

it('reads one eligible same-origin route and encodes the exact query as a single value',()=>{
 fixtures([{}]);
 const route=captureNativeSearchRoute(url,'C++ & React')!;
 expect(new URL(route.url).pathname).toBe('/docs/search');
 expect([...new URL(route.url).searchParams]).toEqual([['q','C++ & React']]);
 expect(captureNativeSearchRoute('https://example.org/stale','React')).toBeUndefined();
});

it('rejects ambiguous, cross-origin, POST, mutation-shaped and form-dependent routes',()=>{
 for(const forms of [[{},{}],[{path:'https://example.com/search'}],[{method:'post'}],[{path:'/billing/search'}],
  [{path:'/delete'}],[{path:'/search?scope=private'}],[{controls:'extra' as const}],[{controls:'submit-override' as const}]]){
  fixtures(forms);expect(captureNativeSearchRoute(url,'React')).toBeUndefined();
 }
});

it('requires the exact reached query and rejects stale or ambiguous rendered evidence',()=>{
 const reached='https://example.org/search?q=C%2B%2B+%26+React';
 fixtures([],undefined,reached);expect(captureNativeSearchResult(reached)).toBe(true);
 expect(captureNativeSearchResult(url+'?q=React')).toBe(false);
 fixtures([],'Document details',reached);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'No results for “C++ & React”',reached);expect(captureNativeSearchResult(reached)).toBe(true);
 fixtures([],'Search results for React',reached,['C++ & React']);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'5 search results',reached,['C++ & React']);expect(captureNativeSearchResult(reached)).toBe(true);
 fixtures([],'5 search results',reached,['C++ & React','Unrelated']);expect(captureNativeSearchResult(reached)).toBe(false);
 fixtures([],'5 search results',reached);expect(captureNativeSearchResult(reached)).toBe(false);
});
