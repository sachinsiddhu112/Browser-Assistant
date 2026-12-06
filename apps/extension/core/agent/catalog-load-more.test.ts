import {afterEach,expect,it,vi} from 'vitest';
import {catalogLoadMore,type CatalogLoadMorePhase} from './catalog-load-more';
const url='https://example.org/catalog';
const run=(phase:CatalogLoadMorePhase)=>catalogLoadMore(url,'Advanced', '12345678-1234-1234-1234-123456789012',phase);
function fixture(){
 const click=vi.fn();
 const visible={closest:()=>null,checkVisibility:()=>true,getBoundingClientRect:()=>({left:0,top:0,width:80,height:20})};
 const anchor=(name:string)=>({...visible,innerText:name,closest:(scope:string)=>scope.startsWith('li')?{}:null,
  href:'https://example.org/'+name.toLowerCase(),hasAttribute:()=>false,relList:{contains:()=>false}});
 const links=[anchor('Original')];
 class Button {
  innerText='Load more'; form=null;disabled=false;
  contains=()=>true;closest=(selector:string)=>selector.startsWith('main')?{contains:()=>true}:null;
  checkVisibility=visible.checkVisibility;getBoundingClientRect=visible.getBoundingClientRect;matches=()=>false;
  getAttribute=(name:string)=>({type:'button','aria-controls':'catalog'}[name]??null);
  hasAttribute=()=>false;
  click(){click()}
 }
 const buttons=[new Button()];
 const list={...visible,contains:(node:unknown)=>!buttons.includes(node as Button),matches:()=>true,querySelectorAll:()=>links};
 vi.stubGlobal('HTMLButtonElement',Button);
 vi.stubGlobal('location',new URL(url));
 vi.stubGlobal('document',{visibilityState:'visible',querySelector:()=>null,elementFromPoint:()=>buttons[0],
  querySelectorAll:(selector:string)=>selector==='button'?buttons:[list]});
 return {buttons,links,anchor,Button,click};
}
afterEach(()=>{
 delete (globalThis as {__browserAssistantCatalogLoadMore?:unknown}).__browserAssistantCatalogLoadMore;
 vi.unstubAllGlobals();
});
it('clicks once and verifies only an ordered append',()=>{
 const {click,links,anchor}=fixture();
 expect(run('capture')).toBe('ready');
 expect(run('dispatch')).toBe('dispatched');
 expect(run('dispatch')).toBe('not_dispatched');
 expect(run('verify')).toBe('pending');
 links.push(anchor('Advanced'));
 expect(run('verify')).toEqual({kind:'verified',url:'https://example.org/advanced'});
 expect(click).toHaveBeenCalledOnce();
});
it.each(['removed','reordered','substituted','disabled','ambiguous','already present'] as const)('does not click a %s catalog',mode=>{
 const {click,buttons,links,anchor,Button}=fixture();
 links.push(anchor('Another'));
 expect(run('capture')).toBe('ready');
 if(mode==='removed')links.shift();
 if(mode==='reordered')links.reverse();
 if(mode==='substituted')buttons[0]=new Button();
 if(mode==='disabled')buttons[0].disabled=true;
 if(mode==='ambiguous')buttons.push(new Button());
 if(mode==='already present')links.push(anchor('Advanced'));
 expect(run('dispatch')).toBe('not_dispatched');
 expect(click).not.toHaveBeenCalled();
});
