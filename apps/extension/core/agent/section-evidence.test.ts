import {afterEach,describe,expect,it,vi} from 'vitest';
import {captureSectionEvidence,captureSectionLink} from './section-evidence';

const url='https://example.org/article';
type Node={tagName:string;innerText:string;private?:boolean;interactive?:boolean;inside?:boolean;onscreen?:boolean;hidden?:boolean;level?:number;id?:string;region?:string;label?:string;labelledBy?:string};
const heading=(innerText:string,more:Partial<Node>={}):Node=>({tagName:'H2',innerText,...more});
const para=(innerText:string,more:Partial<Node>={}):Node=>({tagName:'P',innerText,...more});
function mock(items:Node[],href=url,state?:{busy?:boolean;loading?:boolean;hasRoot?:boolean}){
 const root={querySelectorAll:()=>nodes,closest:()=>null,matches:()=>!!state?.busy,querySelector:()=>null,
  getBoundingClientRect:()=>({width:80,height:20})};
 const nested={};
 const nodes=items.map(item=>({
  ...item,closest:(selector:string):unknown=>selector==='main,article,[role="main"]'?(item.inside===false?nested:root)
   :selector.startsWith('section:is')?(item.label!==undefined||item.labelledBy!==undefined?nodes.find(node=>node.id===item.id):
     nodes.find(node=>item.region&&node.id===item.region)):item.private?{}:null,
  querySelectorAll:():unknown[]=>nodes.filter(node=>node.region===item.id),
  contains:(candidate:Node)=>candidate.region===item.id,
  querySelector:()=>item.interactive?{}:null,
  getAttribute:(name:string)=>name==='aria-level'&&item.level?String(item.level):name==='aria-label'?item.label??null:
   name==='aria-labelledby'?item.labelledBy??null:null,
  checkVisibility:()=>!item.hidden,
  getBoundingClientRect:()=>({width:80,height:20,top:item.onscreen===false?800:1,bottom:item.onscreen===false?820:21,left:1,right:81}),
 }));
 vi.stubGlobal('location',{href});vi.stubGlobal('innerHeight',600);vi.stubGlobal('innerWidth',800);
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible',display:'block',opacity:'1'}));
 vi.stubGlobal('document',{readyState:state?.loading?'loading':'complete',visibilityState:'visible',querySelector:()=>null,
  querySelectorAll:(selector:string)=>selector==='main,article,[role="main"]'?(state?.hasRoot===false?[]:[root]):selector.startsWith('section:is')?
  nodes.filter(node=>node.label!==undefined||node.labelledBy!==undefined):
  nodes.filter(node=>/^H[1-6]$/.test(node.tagName)||node.level),getElementById:(id:string)=>nodes.find(node=>node.id===id)??null});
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

describe('rendered semantic section landmarks',()=>{
 it('isolates a uniquely named region without requiring a heading',()=>{
  mock([heading('Other Message Lifecycle Guide'),para('not an exact match'),
   {tagName:'SECTION',innerText:'unfiltered',id:'lifecycle',label:'Message lifecycle'},
   para('Open a connection',{region:'lifecycle'}),para('Private',{region:'lifecycle',private:true}),
   para('Close the connection',{region:'lifecycle'}),para('not in the region')]);
  expect(captureSectionEvidence(url,'message lifecycle')).toEqual({
   status:'verified',heading:'Message lifecycle',excerpts:['Open a connection','Close the connection']});
 });
 it('does not double count the landmark and its referenced heading, or accept a separately matching region',()=>{
  const items=[
   {tagName:'DIV',innerText:'unfiltered',id:'lifecycle',labelledBy:'title'},
   heading('Message lifecycle',{id:'title',region:'lifecycle'}),para('Open a connection',{region:'lifecycle'}),
   para('not in the region'),
  ];
  mock(items);
  expect(captureSectionEvidence(url,'message lifecycle')).toMatchObject({status:'verified',excerpts:['Open a connection']});
  mock([...items,{tagName:'SECTION',id:'other',label:'Message lifecycle',innerText:'other'}]);
  expect(captureSectionEvidence(url,'message lifecycle')).toEqual({status:'ambiguous'});
 });
 it('rejects inaccessible or out-of-region label references',()=>{
  mock([{tagName:'DIV',innerText:'unfiltered',id:'lifecycle',labelledBy:'outside hidden'},
   {tagName:'SPAN',innerText:'Message',id:'outside'},
   {tagName:'SPAN',innerText:'lifecycle',id:'hidden',region:'lifecycle',hidden:true},para('Do not reveal',{region:'lifecycle'})]);
  expect(captureSectionEvidence(url,'message lifecycle')).toEqual({status:'missing'});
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


describe('exact current-document predicate captures',()=>{
 it('never substitutes a descriptive match, hidden heading, or named landmark for an exact rendered heading',()=>{
  mock([heading('Installation guide'),para('never'),heading('Installation',{hidden:true}),
   {tagName:'SECTION',innerText:'not a heading',id:'label',label:'Installation'},para('never',{region:'label'})]);
  expect(captureSectionEvidence(url,'Installation',true,true,2)).toEqual({status:'missing'});
 });
 it('keeps ambiguity and incomplete rendered evidence distinct from a complete miss',()=>{
  mock([heading('Install'),heading('Install')]);
  expect(captureSectionEvidence(url,'Install',true,true,2)).toEqual({status:'ambiguous'});
  for(const state of [{busy:true},{loading:true},{hasRoot:false}]){
   mock([],url,state);
   expect(captureSectionEvidence(url,'Install',true,true,2)).toEqual({status:'unavailable'});
  }
 });
 it('can establish presence with insufficient or exact paragraphs but never silently cuts one short',()=>{
  mock([heading('Install'),para('first'),heading('Peer'),para('other')]);
  expect(captureSectionEvidence(url,'install',true,true,2)).toMatchObject({status:'verified',excerpts:['first']});
  mock([heading('Install'),para('first'),para('a'.repeat(421))]);
  expect(captureSectionEvidence(url,'Install',true,true,1)).toMatchObject({status:'verified',excerpts:['first']});
  expect(captureSectionEvidence(url,'Install',true,true,2)).toEqual({status:'unavailable'});
 });
});

it('issues a stable exact heading witness without reading paragraphs, but never transfers it to a same-label node',()=>{
 vi.stubGlobal('baHeadingWitness',new WeakMap());
 mock([heading('Install'),para('First authored paragraph.'),para('Second authored paragraph.'),para('Do not include a third.')]);
 const a=captureSectionEvidence(url,'Install',true,true,0,true);
 expect(a).toMatchObject({status:'verified',heading:'Install',excerpts:[]});
 if(a.status!=='verified'||!a.headingWitness)throw Error('Missing heading witness');
 expect(captureSectionEvidence(url,'Install',true,true,2,true)).toEqual({
  status:'verified',heading:'Install',excerpts:['First authored paragraph.','Second authored paragraph.'],headingWitness:a.headingWitness,
 });
 mock([heading('Install'),para('Replacement content.'),para('More replacement content.')]);
 const replacement=captureSectionEvidence(url,'Install',true,true,2,true);
 expect(replacement).toMatchObject({status:'verified',heading:'Install'});
 expect(replacement).not.toMatchObject({headingWitness:a.headingWitness});
});
