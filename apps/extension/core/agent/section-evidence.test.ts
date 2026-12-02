import {afterEach,describe,expect,it,vi} from 'vitest';
import {captureSectionEvidence} from './section-evidence';

const url='https://example.org/article';
type Node={tagName:string;innerText:string;private?:boolean;interactive?:boolean;inside?:boolean;onscreen?:boolean;hidden?:boolean};
const heading=(innerText:string,more:Partial<Node>={}):Node=>({tagName:'H2',innerText,...more});
const para=(innerText:string,more:Partial<Node>={}):Node=>({tagName:'P',innerText,...more});
function mock(items:Node[],href=url){
 const root={querySelectorAll:()=>nodes};
 const nested={};
 const nodes=items.map(item=>({
  ...item,closest:(selector:string)=>selector==='main,article,[role="main"]'?(item.inside===false?nested:root):item.private?{}:null,
  querySelector:()=>item.interactive?{}:null,
  checkVisibility:()=>!item.hidden,
  getBoundingClientRect:()=>({width:80,height:20,top:item.onscreen===false?800:1,bottom:item.onscreen===false?820:21,left:1,right:81}),
 }));
 vi.stubGlobal('location',{href});vi.stubGlobal('innerHeight',600);vi.stubGlobal('innerWidth',800);
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible',display:'block',opacity:'1'}));
 vi.stubGlobal('document',{querySelectorAll:()=>nodes.filter(node=>/^H[1-6]$/.test(node.tagName))});
}
afterEach(()=>vi.unstubAllGlobals());

describe('rendered named section evidence',()=>{
 it('matches normalized exact heading and stops at a rendered peer',()=>{
  mock([para('before'),heading('  ARM   support: '),para('  runs  locally '),heading('Subsection',{tagName:'H3'}),
   para('one extra detail'),heading('Peer'),para('not part of the same section')]);
  expect(captureSectionEvidence(url,'arm support')).toEqual({status:'verified',heading:'ARM support:',excerpts:['runs locally','one extra detail']});
  expect(captureSectionEvidence(url,'support')).toEqual({status:'missing'});
 });
 it('refuses duplicate rendered headings including off-screen matches',()=>{
  mock([heading('Overview'),para('data'),heading('Overview',{onscreen:false})]);
  expect(captureSectionEvidence(url,'overview')).toEqual({status:'ambiguous'});
 });
 it('rejects private, interactive, nested, hidden and nonvisible content',()=>{
  mock([heading('Overview'),heading('Overview',{hidden:true}),para('secret',{private:true}),
   para('form or nested editing control',{interactive:true}),para('separate article',{inside:false}),
   para('below viewport',{onscreen:false}),para('hidden',{hidden:true}),para('visible fact')]);
  expect(captureSectionEvidence(url,'overview')).toEqual({status:'verified',heading:'Overview',excerpts:['visible fact']});
 });
 it('requires the exact HTTPS document and bounds excerpts',()=>{
  mock([heading('Overview'),...Array.from({length:10},(_,i)=>para(String(i).repeat(900)))]);
  const evidence=captureSectionEvidence(url,'overview');
  expect(evidence.status).toBe('verified');
  if(evidence.status==='verified'){
   expect(evidence.excerpts.every(line=>line.length<=420)).toBe(true);
   expect(evidence.excerpts.reduce((n,line)=>n+line.length,0)).toBeLessThanOrEqual(1800);
  }
  expect(captureSectionEvidence(url+'?different','overview')).toEqual({status:'unavailable'});
  mock([heading('Overview')],'http://example.org/article');
  expect(captureSectionEvidence('http://example.org/article','overview')).toEqual({status:'unavailable'});
 });
});
