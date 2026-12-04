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
 const region={...visible,getAttribute:(_name:string)=>null as string|null,closest:(selector:string)=>selector==='main,[role="main"]'?{}:null,
  contains:()=>false,matches:()=>true,querySelectorAll:(_selector:string)=>[heading]};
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

function labeledFixtures(){
 const {dispatch,nodes,heading}=fixtures();
 const attributes:Record<string,string>={'aria-label':'Search results'};
 class Element{
  constructor(public innerText:string,public children:Element[]=[]){}
  matches=(selector:string)=>selector==='li,[role="listitem"]';
  checkVisibility=()=>true;
  getBoundingClientRect=()=>({width:80,height:20});
  closest=()=>null;
  querySelector=()=>null;
 }
 vi.stubGlobal('HTMLElement',Element);
 const item=new Element('Old result');
 const list=new Element('',[item]);
 const region=nodes.regions[0];
 region.getAttribute=(name:string)=>attributes[name]??null;
 let visibleLists=[list],messages:typeof heading[]=[];
 // The script runs in the isolated browser world; cast only this fake DOM API.
 region.querySelectorAll=((selector:string)=>selector==='ul,ol,[role="list"]'?visibleLists:
  selector==='p,[role="status"]'?messages:[]) as typeof region.querySelectorAll;
 return {attributes,item,dispatch,setLists:(count:number)=>{visibleLists=count===1?[list]:count===0?[]:[list,list]},
  showEmpty:()=>{visibleLists=[];messages=[{...heading,innerText:'No results'}]}};
}
it('requires a stable changed rendered list, not a fresh aria-label alone',()=>{
 const {attributes,item,dispatch}=labeledFixtures();
 expect(probe('capture')).toBe('ready');
 expect(probe('dispatch')).toBe('dispatched');
 attributes['aria-label']='Search results for '+query;
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('pending');
 item.innerText='Fresh result';
 attributes['aria-busy']='true';
 expect(probe('verify')).toBe('pending');
 attributes['aria-busy']='false';
 expect(probe('verify')).toBe('pending');
 item.innerText='Old result';
 expect(probe('verify')).toBe('pending');
 item.innerText='Fresh result';
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('verified');
 expect(dispatch).toHaveBeenCalledOnce();
});
it('accepts a fresh explicit empty result but not an empty region',()=>{
 const {attributes,setLists,showEmpty}=labeledFixtures();
 expect(probe('capture')).toBe('ready');
 expect(probe('dispatch')).toBe('dispatched');
 attributes['aria-label']='No results for '+query;
 setLists(0);
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('pending');
 showEmpty();
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('verified');
});
it('refuses competing lists at capture and changed payload before dispatch',()=>{
 const {setLists,item,dispatch}=labeledFixtures();
 setLists(2);
 expect(probe('capture')).toBe('unavailable');
 setLists(1);
 expect(probe('capture')).toBe('ready');
 item.innerText='Changed before dispatch';
 expect(probe('dispatch')).toBe('unavailable');
 expect(dispatch).not.toHaveBeenCalled();
});
