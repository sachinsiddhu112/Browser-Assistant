import {afterEach,expect,it,vi} from 'vitest';
import {scriptedSiteSuggestions} from './scripted-site-suggestions';

const url='https://example.org/search',nonce='12345678-1234-1234-1234-123456789012',query='C++ & React';
const run=(operation:Parameters<typeof scriptedSiteSuggestions>[3])=>scriptedSiteSuggestions(url,query,nonce,operation);
function fixture(){
 const dispatch=vi.fn(),visible={checkVisibility:()=>true,getBoundingClientRect:()=>({width:80,height:20})};
 class Input {
  id='q';name='q';type='search';maxLength=-1;disabled=false;readOnly=false;form=null;attributes=[];expanded='false';
  #value='';
  get value(){return this.#value}
  set value(value:string){this.#value=value}
  checkVisibility=visible.checkVisibility;getBoundingClientRect=visible.getBoundingClientRect;
  getAttribute=(name:string)=>name==='aria-controls'?'results':name==='aria-expanded'?this.expanded:null;
  closest=(selector:string)=>selector==='search,[role="search"]'?{}:null;
  matches=(selector:string)=>selector.includes('combobox');
  dispatchEvent=dispatch;
 }
 const options={rendered:false,label:'Search suggestions'};
 const result={...visible,checkVisibility:()=>options.rendered,closest:(selector:string)=>selector==='main,[role="main"]'?{}:null,
  contains:()=>false,matches:()=>true,getAttribute:(name:string)=>name==='aria-label'?options.label:null,
  querySelectorAll:()=>[{...visible,innerText:'Introduction',closest:()=>null,getAttribute:()=>null,checkVisibility:()=>options.rendered}]};
 const input={node:new Input()};
 vi.stubGlobal('location',new URL(url));
 vi.stubGlobal('HTMLInputElement',Input);
 vi.stubGlobal('document',{visibilityState:'visible',querySelector:()=>null,
  querySelectorAll:(selector:string)=>selector.startsWith('input')?[input.node]:[result]});
 return {dispatch,options,input,Input};
}
afterEach(()=>{
 delete (globalThis as {__browserAssistantSiteSuggestions?:unknown}).__browserAssistantSiteSuggestions;
 vi.unstubAllGlobals();
});
it('opens suggestions once and requires the bound widget to echo the exact query',()=>{
 const {input,options,dispatch}=fixture();
 expect(run('capture')).toBe('ready');
 expect(run('dispatch')).toBe('dispatched');
 expect(run('dispatch')).toBe('unavailable');
 expect(dispatch).toHaveBeenCalledTimes(1);
 expect(dispatch.mock.calls[0][0]).toMatchObject({type:'input'});
 expect(run('verify')).toBe('pending');
 options.rendered=true;input.node.expanded='true';options.label='Search suggestions for different terms';
 expect(run('verify')).toBe('pending');
 options.label='Search suggestions for C++ & React';
 expect(run('verify')).toBe('verified');
 expect(run('verify')).toBe('unavailable');
});
it.each(['replaced','disabled','opened','stale','edited'] as const)('blocks %s without dispatching',mode=>{
 const {input,options,dispatch,Input}=fixture();
 expect(run('capture')).toBe('ready');
 if(mode==='replaced')input.node=new Input();
 if(mode==='disabled')input.node.disabled=true;
 if(mode==='opened')input.node.expanded='true';
 if(mode==='stale')options.label='Search suggestions for C++ & React';
 if(mode==='edited')input.node.value='user typing';
 expect(run('dispatch')).toBe('unavailable');
 expect(dispatch).not.toHaveBeenCalled();
});
