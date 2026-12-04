import {afterEach,expect,it,vi} from 'vitest';
import {scriptedSiteSearch} from './scripted-site-search';

const url='https://example.org/search',nonce='12345678-1234-1234-1234-123456789012',query='C++ & React';
function fixtures(){
 const dispatch=vi.fn();
 const visible={checkVisibility:()=>true,getBoundingClientRect:()=>({width:80,height:20})};
 class Input {
  id='live-search';name='q';maxLength=-1;disabled=false;readOnly=false;form=null;attributes=[];
  #value='';
  get value(){return this.#value}
  set value(value:string){this.#value=value}
  checkVisibility=visible.checkVisibility;getBoundingClientRect=visible.getBoundingClientRect;
  getAttribute=(name:string)=>name==='aria-controls'?'results':null;
  closest=(selector:string)=>selector==='search,[role="search"]'?{}:null;
  matches=()=>false;
  dispatchEvent=dispatch;
 }
 const heading={...visible,innerText:'Search documentation',closest:()=>null,querySelector:()=>null};
 const region={...visible,closest:(selector:string)=>selector==='main,[role="main"]'?{}:null,
  contains:()=>false,matches:()=>true,querySelectorAll:()=>[heading]};
 const nodes={inputs:[new Input()],regions:[region]};
 vi.stubGlobal('location',new URL(url));
 vi.stubGlobal('HTMLInputElement',Input);
 vi.stubGlobal('document',{visibilityState:'visible',querySelector:()=>null,
  querySelectorAll:(selector:string)=>selector==='input[type="search"]'?nodes.inputs:nodes.regions});
 return {dispatch,heading,nodes,Input};
}
afterEach(()=>{
 delete (globalThis as {__browserAssistantScriptedSearch?:unknown}).__browserAssistantScriptedSearch;
 vi.unstubAllGlobals();
});
const probe=(operation:Parameters<typeof scriptedSiteSearch>[3])=>scriptedSiteSearch(url,query,nonce,operation);
it('binds identities, emits exactly one input event and verifies freshly echoed exact results',()=>{
 const {dispatch,heading,nodes}=fixtures();
 expect(probe('capture')).toBe('ready');
 expect(probe('dispatch')).toBe('dispatched');
 expect(probe('dispatch')).toBe('unavailable');
 expect(dispatch).toHaveBeenCalledOnce();
 expect(dispatch.mock.calls[0][0]).toMatchObject({type:'input'});
 expect(nodes.inputs[0].value).toBe(query);
 expect(probe('verify')).toBe('pending');
 heading.innerText='Search results for different query';
 expect(probe('verify')).toBe('pending');
 heading.innerText='Search results for “C++ & React”';
 expect(probe('verify')).toBe('verified');
 expect(probe('verify')).toBe('unavailable');
});
it.each(['replaced','disabled','readOnly','ambiguous','changed heading','user input'] as const)('fences %s before dispatch',mode=>{
 const {dispatch,heading,nodes,Input}=fixtures();
 expect(probe('capture')).toBe('ready');
 if(mode==='replaced')nodes.inputs=[new Input()];
 if(mode==='disabled'||mode==='readOnly')nodes.inputs[0][mode]=true;
 if(mode==='ambiguous')nodes.inputs.push(new Input());
 if(mode==='changed heading')heading.innerText='new baseline';
 if(mode==='user input')nodes.inputs[0].value='user edit';
 expect(probe('dispatch')).toBe('unavailable');
 expect(dispatch).not.toHaveBeenCalled();
});
it('refuses a pre-existing exact result or a protected input',()=>{
 const {dispatch,heading,nodes}=fixtures();
 heading.innerText='Search results for C++ & React';
 expect(probe('capture')).toBe('unavailable');
 heading.innerText='Search documentation';
 const original=nodes.inputs[0].closest;
 nodes.inputs[0].closest=(selector:string)=>selector.includes('[data-private]')?{}:original(selector);
 expect(probe('capture')).toBe('unavailable');
 expect(dispatch).not.toHaveBeenCalled();
});
