import {afterEach,describe,expect,it,vi} from 'vitest';
import {captureSectionEvidence,captureSectionLink} from './section-evidence';

const url='https://example.org/article';
type Node={tagName:string;innerText:string;private?:boolean;interactive?:boolean;inside?:boolean;onscreen?:boolean;hidden?:boolean;level?:number};
const heading=(innerText:string,more:Partial<Node>={}):Node=>({tagName:'H2',innerText,...more});
const para=(innerText:string,more:Partial<Node>={}):Node=>({tagName:'P',innerText,...more});
function mock(items:Node[],href=url){
 const root={querySelectorAll:()=>nodes};
 const nested={};
 const nodes=items.map(item=>({
  ...item,closest:(selector:string)=>selector==='main,article,[role="main"]'?(item.inside===false?nested:root):item.private?{}:null,
  querySelector:()=>item.interactive?{}:null,
  getAttribute:(name:string)=>name==='aria-level'&&item.level?String(item.level):null,
  checkVisibility:()=>!item.hidden,
  getBoundingClientRect:()=>({width:80,height:20,top:item.onscreen===false?800:1,bottom:item.onscreen===false?820:21,left:1,right:81}),
 }));
 vi.stubGlobal('location',{href});vi.stubGlobal('innerHeight',600);vi.stubGlobal('innerWidth',800);
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible',display:'block',opacity:'1'}));
 vi.stubGlobal('document',{querySelectorAll:()=>nodes.filter(node=>/^H[1-6]$/.test(node.tagName)||node.level)});
}
afterEach(()=>vi.unstubAllGlobals());

describe('rendered named section evidence',()=>{
 it('matches normalized exact heading and stops at a rendered peer',()=>{
  mock([para('before'),heading('  ARM   support: '),para('  runs  locally '),heading('Subsection',{tagName:'H3'}),
   para('one extra detail'),heading('Peer'),para('not part of the same section')]);
  expect(captureSectionEvidence(url,'arm support')).toEqual({status:'verified',heading:'ARM support:',excerpts:['runs locally','one extra detail']});
  expect(captureSectionEvidence(url,'port')).toEqual({status:'missing'});
 });
 it('refuses duplicate rendered headings including off-screen matches',()=>{
  mock([heading('Overview'),para('data'),heading('Overview',{onscreen:false})]);
  expect(captureSectionEvidence(url,'overview')).toEqual({status:'ambiguous'});
 });
 it('rejects private, interactive, nested and hidden content',()=>{
  mock([heading('Overview'),heading('Overview',{hidden:true}),para('secret',{private:true}),
   para('form or nested editing control',{interactive:true}),para('separate article',{inside:false}),
   para('hidden',{hidden:true}),para('visible fact')]);
  expect(captureSectionEvidence(url,'overview')).toEqual({status:'verified',heading:'Overview',excerpts:['visible fact']});
 });
 it('reads rendered DOM headings and prose below the viewport without scrolling',()=>{
  mock([heading('Background'),para('earlier page copy'),
   heading('Installation & Setup',{onscreen:false,tagName:'DIV',level:2}),
   para('Install with the package manager.',{onscreen:false}),
   heading('Examples',{onscreen:false,tagName:'DIV',level:2}),para('not from setup',{onscreen:false})]);
  expect(captureSectionEvidence(url,'installation and setup')).toEqual({
   status:'verified',heading:'Installation & Setup',excerpts:['Install with the package manager.']});
 });
 it('requires a unique descriptive heading; a literal exact heading takes precedence',()=>{
  mock([heading('GitHub Installation Guide'),para('first'),heading('Local Installation Guide'),para('second')]);
  expect(captureSectionEvidence(url,'installation guide')).toEqual({status:'ambiguous'});
  expect(captureSectionEvidence(url,'github installation')).toMatchObject({status:'verified',excerpts:['first']});
  mock([heading('Installation'),para('exact'),heading('Local Installation Guide'),para('not exact')]);
  expect(captureSectionEvidence(url,'installation')).toMatchObject({status:'verified',excerpts:['exact']});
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

describe('ordinal section and direct paragraph scope',()=>{
 it('chooses the second peer section rather than the title, hidden heading or nested subsection',()=>{
  mock([heading('Docs',{tagName:'H1'}),heading('First'),para('First only'),
   heading('First subsection',{tagName:'H3'}),para('Nested first content'),
   heading('Hidden',{hidden:true}),heading('Second'),para('Second only'),heading('Third'),para('Third only')]);
  expect(captureSectionEvidence(url,2)).toEqual({status:'verified',heading:'Second',excerpts:['Second only']});
  expect(captureSectionEvidence(url,4)).toEqual({status:'missing'});
 });
 it('does not assign ordinals across independent content roots',()=>{
  mock([heading('One'),para('First'),heading('Other article',{inside:false})]);
  expect(captureSectionEvidence(url,2)).toEqual({status:'ambiguous'});
 });
 it('only extracts paragraphs under the anchor and does not cross a subsection or admit controls',()=>{
  mock([heading('Installation'),{tagName:'LI',innerText:'Not a paragraph'},para('First step'),
   para('Unavailable',{private:true}),para('Second step'),heading('Advanced',{tagName:'H3'}),para('Not a setup step')]);
  expect(captureSectionEvidence(url,'Installation',true)).toEqual({
   status:'verified',heading:'Installation',excerpts:['First step','Second step'],
  });
 });
});


describe('same-origin section link discovery',()=>{
 function links(rows:{label:string;href:string;hidden?:boolean;download?:boolean}[]){
  vi.stubGlobal('location',{href:url,origin:'https://example.org',protocol:'https:'});
  vi.stubGlobal('getComputedStyle',()=>({visibility:'visible',display:'block',opacity:'1'}));
  vi.stubGlobal('document',{querySelectorAll:()=>rows.map(row=>({
   href:row.href,innerText:row.label,closest:()=>row.hidden?{}:null,querySelector:()=>null,
   hasAttribute:(name:string)=>name==='download'&&!!row.download,
   getBoundingClientRect:()=>({width:80,height:20}),
  }))});
 }
 it('prefers exact labels, accepts one descriptive destination, and rejects competing destinations',()=>{
  links([{label:'Understanding useEffect',href:'https://example.org/guide'}]);
  expect(captureSectionLink(url,'useEffect')).toBe('https://example.org/guide');
  links([{label:'Understanding useEffect',href:'https://example.org/guide'},{label:'useEffect reference',href:'https://example.org/reference'}]);
  expect(captureSectionLink(url,'useEffect')).toBeNull();
  links([{label:'Understanding useEffect',href:'https://example.org/guide'},{label:'useEffect',href:'https://example.org/reference'}]);
  expect(captureSectionLink(url,'useEffect')).toBe('https://example.org/reference');
 });
 it('rejects cross-origin, hidden, download, filtered and fragment links',()=>{
  links([
   {label:'useEffect',href:'https://other.example.org/guide'},
   {label:'useEffect',href:'https://example.org/hidden',hidden:true},
   {label:'useEffect',href:'https://example.org/download',download:true},
   {label:'useEffect',href:'https://example.org/guide?q=secret'},
   {label:'useEffect',href:'https://example.org/guide#section'},
  ]);
  expect(captureSectionLink(url,'useEffect')).toBeNull();
  expect(captureSectionLink(url+'/different','useEffect')).toBeNull();
 });
});
