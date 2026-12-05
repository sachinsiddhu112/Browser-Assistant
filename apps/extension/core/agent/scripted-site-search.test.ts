import {afterEach,expect,it,vi} from 'vitest';
import {scriptedSiteSearch} from './scripted-site-search';

const url='https://example.org/search',nonce='12345678-1234-1234-1234-123456789012',query='C++ & React';
function fixtures(){
 const dispatch=vi.fn();
 const landmark={querySelectorAll:(_selector:string)=>[] as unknown[]};
 const visible={checkVisibility:()=>true,getBoundingClientRect:()=>({width:80,height:20})};
 class Input {
  id='live-search';name='q';type='search';maxLength=-1;disabled=false;readOnly=false;form=null;attributes=[];
  #value='';
  get value(){return this.#value}
  set value(value:string){this.#value=value}
  checkVisibility=visible.checkVisibility;getBoundingClientRect=visible.getBoundingClientRect;
  getAttribute=(name:string):string|null=>name==='aria-controls'?'results':null;
  hasAttribute=(name:string)=>this.getAttribute(name)!==null;
  closest=(selector:string)=>selector==='search,[role="search"]'?landmark:null;
  matches=()=>false;
  dispatchEvent=dispatch;
 }
 const heading={...visible,innerText:'Search documentation',closest:()=>null,querySelector:()=>null};
 const region={...visible,getAttribute:(_name:string)=>null as string|null,closest:(selector:string)=>selector==='main,[role="main"]'?{}:null,
  contains:()=>false,matches:()=>true,querySelectorAll:(selector:string)=>selector.startsWith('h1,')?[heading]:[]};
 const nodes={inputs:[new Input()],regions:[region]};
 vi.stubGlobal('location',new URL(url));
 vi.stubGlobal('HTMLInputElement',Input);
 vi.stubGlobal('document',{visibilityState:'visible',querySelector:()=>null,
  querySelectorAll:(selector:string)=>selector.startsWith('input[type="search"]')?nodes.inputs:nodes.regions});
 return {dispatch,heading,nodes,Input,landmark};
}
afterEach(()=>{
 delete (globalThis as {__browserAssistantScriptedSearch?:unknown}).__browserAssistantScriptedSearch;
 vi.unstubAllGlobals();
});
const probe=(operation:Parameters<typeof scriptedSiteSearch>[3])=>scriptedSiteSearch(url,query,nonce,operation);
it('binds identities, emits exactly one input event and verifies freshly echoed exact results',()=>{
 const {dispatch,heading,nodes,attributes,item}=labeledFixtures();
 delete attributes['aria-label'];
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
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('pending');
 item.innerText='Fresh source';
 expect(probe('verify')).toBe('pending');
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
 const {dispatch,heading,nodes,landmark}=fixtures();
 heading.innerText='Search results for C++ & React';
 expect(probe('capture')).toBe('unavailable');
 heading.innerText='Search documentation';
 const original=nodes.inputs[0].closest;
 nodes.inputs[0].closest=(selector:string)=>selector.includes('[data-private]')?landmark:original(selector);
 expect(probe('capture')).toBe('unavailable');
 expect(dispatch).not.toHaveBeenCalled();
});

function labeledFixtures(){
 const {dispatch,nodes,heading,landmark}=fixtures();
 const attributes:Record<string,string>={'aria-label':'Search results'};
 class Element{
  constructor(public innerText:string,public children:Element[]=[]){}
  matches=(selector:string)=>selector==='li,[role="listitem"]';
  checkVisibility=()=>true;
  getBoundingClientRect=()=>({width:80,height:20});
  closest=(_selector:string):object|null=>null;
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
  selector==='p,[role="status"]'?messages:selector.startsWith('h1,')?[heading]:[]) as typeof region.querySelectorAll;
 return {attributes,item,dispatch,landmark,Element,nodes,heading,setLists:(count:number)=>{visibleLists=count===1?[list]:count===0?[]:[list,list]},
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

function buttonFixtures(){
 const f=labeledFixtures();
 const clicked=vi.fn();
 Object.assign(f.Element.prototype,{click(){clicked()}});
 class Button extends f.Element{
  constructor(){super('Search')}
  attrs:Record<string,string>={type:'button','aria-controls':'results'};
  form=null;
  get attributes(){return Object.keys(this.attrs).map(name=>({name}))}
  getAttribute=(name:string)=>this.attrs[name]??null;
  hasAttribute=(name:string)=>name in this.attrs;
  closest=(selector:string)=>selector==='search,[role="search"]'?f.landmark:null;
 }
 vi.stubGlobal('HTMLButtonElement',Button);
 const button=new Button();
 f.landmark.querySelectorAll=()=>[button];
 return {...f,Button,button,clicked};
}

it('binds an explicitly approved exact query and activates its native Search button only once',()=>{
 const {clicked,dispatch,button,attributes,item}=buttonFixtures();
 expect(probe('capture')).toBe('review_button');
 expect(probe('dispatch')).toBe('unavailable');
 expect(scriptedSiteSearch(url,'Other query',nonce,'dispatch_approved_button')).toBe('unavailable');
 expect(clicked).not.toHaveBeenCalled();
 expect(probe('dispatch_approved_button')).toBe('dispatched');
 expect(probe('dispatch_approved_button')).toBe('unavailable');
 expect(clicked).toHaveBeenCalledOnce();
 expect(dispatch).not.toHaveBeenCalled();
 attributes['aria-label']='Search results for '+query;
 expect(probe('verify')).toBe('pending');
 item.innerText='React documentation';
 // After dispatch a site may disable the button while results refresh.
 button.attrs['aria-disabled']='true';
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('verified');
});

it.each(['replaced button','changed type','competing control','different label','command attribute'] as const)
 ('does not activate a %s after review',mode=>{
  const {clicked,dispatch,button,Button,landmark}=buttonFixtures();
  expect(probe('capture')).toBe('review_button');
  if(mode==='replaced button')landmark.querySelectorAll=()=>[new Button()];
  if(mode==='changed type')button.attrs.type='submit';
  if(mode==='competing control')landmark.querySelectorAll=()=>[button,new Button()];
  if(mode==='different label')button.attrs['aria-label']='Upload';
  if(mode==='command attribute')button.attrs.command='show-modal';
  expect(probe('dispatch_approved_button')).toBe('unavailable');
  expect(clicked).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
 });

function keyboardFixture(){
 const f=labeledFixtures();
 const input=f.nodes.inputs[0];
 const readAttribute=input.getAttribute;
 let hint='search';
 input.getAttribute=name=>name==='enterkeyhint'?hint:readAttribute(name);
 class Key {
  constructor(public type:string,public init:KeyboardEventInit){}
 }
 vi.stubGlobal('KeyboardEvent',Key);
 return {...f,changeHint:()=>{hint='go'}};
}

it('requires one-time review for the exact search-hinted Enter key and verifies settled results',()=>{
 const {dispatch,attributes,item}=keyboardFixture();
 expect(probe('capture')).toBe('review_keyboard');
 expect(probe('dispatch')).toBe('unavailable');
 expect(probe('dispatch_approved_button')).toBe('unavailable');
 expect(dispatch).not.toHaveBeenCalled();
 expect(probe('dispatch_approved_keyboard')).toBe('dispatched');
 expect(probe('dispatch_approved_keyboard')).toBe('unavailable');
 expect(dispatch).toHaveBeenCalledOnce();
 expect(dispatch.mock.calls[0][0]).toMatchObject({type:'keydown',init:{key:'Enter'}});
 attributes['aria-label']='Search results for '+query;
 expect(probe('verify')).toBe('pending');
 item.innerText='Current result';
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('verified');
});

it('does not dispatch if a search key hint changes while waiting for review',()=>{
 const {dispatch,changeHint}=keyboardFixture();
 expect(probe('capture')).toBe('review_keyboard');
 changeHint();
 expect(probe('dispatch_approved_keyboard')).toBe('unavailable');
 expect(dispatch).not.toHaveBeenCalled();
});


it('accepts an explicitly labeled text searchbox but not an autocomplete or ordinary textbox',()=>{
 const {nodes,dispatch,heading}=labeledFixtures();
 const box=nodes.inputs[0],attribute=box.getAttribute;
 box.type='text';
 expect(probe('capture')).toBe('unavailable');
 box.getAttribute=name=>name==='role'?'searchbox':attribute(name);
 expect(probe('capture')).toBe('ready');
 expect(probe('dispatch')).toBe('dispatched');
 expect(dispatch).toHaveBeenCalledOnce();
 expect(probe('dispatch')).toBe('unavailable');
 box.getAttribute=name=>name==='aria-autocomplete'?'list':name==='role'?'searchbox':attribute(name);
 expect(probe('capture')).toBe('unavailable');
});
it.each(['name','id','type'] as const)('rejects changed %s on the same native control before reviewed dispatch',field=>{
 const {nodes,dispatch}=keyboardFixture();
 expect(probe('capture')).toBe('review_keyboard');
 nodes.inputs[0][field]=field==='name'?'keyword':field==='id'?'replacement':'text';
 expect(probe('dispatch_approved_keyboard')).toBe('unavailable');
 expect(dispatch).not.toHaveBeenCalled();
});


it('waits for the query association and visible payload to stabilize together',()=>{
 const {attributes,item,heading,dispatch}=labeledFixtures();
 expect(probe('capture')).toBe('ready');
 expect(probe('dispatch')).toBe('dispatched');
 item.innerText='Fresh result';
 attributes['aria-label']='2 results for '+query;
 expect(probe('verify')).toBe('pending');
 attributes['aria-label']='3 results for '+query;
 expect(probe('verify')).toBe('pending');
 heading.innerText='2 results for '+query;
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('pending');
 heading.innerText='3 results for '+query;
 expect(probe('verify')).toBe('pending');
 expect(probe('verify')).toBe('verified');
 expect(dispatch).toHaveBeenCalledOnce();
});
