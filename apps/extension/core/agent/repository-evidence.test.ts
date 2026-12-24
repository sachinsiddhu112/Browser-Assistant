import {afterEach,describe,expect,it,vi} from 'vitest';
import {captureRepositoryEvidence} from './repository-evidence';

const query='NestJS is:public';
const expected='https://github.com/search?type=repositories&q=NestJS+is%3Apublic';
type Card={path:string;count:string;description?:string;title?:string;aria?:string;private?:boolean;collapsed?:boolean;starsHidden?:boolean};
const repository=(path:string,count:string,overrides:Partial<Card>={}):Card=>({path,count,description:'Description for '+path,...overrides});
function mock(rows:Card[],href=expected,modern=false,unknownSibling=false){
 const node=(innerText='',attrs:Record<string,string|undefined>={},hidden=false)=>({
  innerText,getAttribute:(name:string)=>attrs[name]??null,closest:()=>null,
  parentElement:{closest:()=>null},checkVisibility:()=>!hidden,getBoundingClientRect:()=>({width:30,height:20}),
  querySelector:()=>null,querySelectorAll:()=>[] as unknown[],
 });
 const cards=rows.map(row=>{
  const anchor={...node(row.path.slice(1).replace('/',' / ')),closest:(selector:string)=>modern&&selector==='h3'?{}:null,href:'https://github.com'+row.path};
  const stars={...node(row.count,{title:row.title,'aria-label':row.aria},row.starsHidden),href:'https://github.com'+row.path+'/stargazers'};
  return {...node('',{'aria-expanded':row.collapsed?'false':undefined}),
   querySelectorAll:(selector:string)=>selector==='a[href]'?[anchor,stars]:selector.includes('repository-visibility')?
    row.private?[node('Private')]:[]:row.description?[node(row.description)]:[]};
 });
 const root={...node(),children:unknownSibling?[...cards,node()]:cards,querySelectorAll:(selector:string)=>selector.includes(':scope')?(modern?cards:[]):modern?[]:cards};
 vi.stubGlobal('document',{querySelectorAll:()=>[root]});
 vi.stubGlobal('getComputedStyle',()=>({display:'block',visibility:'visible',opacity:'1'}));
 vi.stubGlobal('location',{href});
}
afterEach(()=>vi.unstubAllGlobals());

describe('authorized rendered public repository evidence',()=>{
 it('ranks observed cards by exact count rather than DOM order',()=>{
  mock([repository('/nestjs/three','1,000'),repository('/nestjs/four','995'),
   repository('/nestjs/nest','75k',{title:'75,123 stars'}),repository('/nestjs/two','2,001')]);
  const result=captureRepositoryEvidence(expected,query);
  expect(result).toMatchObject({status:'verified',observedCount:4,winner:{path:'/nestjs/nest',stars:75123,url:'https://github.com/nestjs/nest'}});
  if(result.status==='verified')expect(result.top.map(r=>[r.name,r.description,r.stars])).toEqual([
   ['nestjs/nest','Description for /nestjs/nest',75123],
   ['nestjs/two','Description for /nestjs/two',2001],
   ['nestjs/three','Description for /nestjs/three',1000],
  ]);
 });
 it('supports current GitHub CSS-module result cards with exact accessible counts',()=>{
  mock([repository('/example/one','1.2k',{aria:'1234 stars'}),repository('/example/two','2.4k',{aria:'2401 stars'}),repository('/example/three','900')],expected,true);
  expect(captureRepositoryEvidence(expected,query)).toMatchObject({status:'verified',observedCount:3,winner:{path:'/example/two',stars:2401}});
 });
 it('does not omit an unknown visible sibling in the current results root',()=>{
  mock([repository('/example/one','900'),repository('/example/two','800'),repository('/example/three','700')],expected,true,true);
  expect(captureRepositoryEvidence(expected,query)).toEqual({status:'unavailable'});
 });
 it('refuses rounded, missing or contradictory counts even outside the top three',()=>{
  const first=[repository('/nestjs/one','900'),repository('/nestjs/two','875'),repository('/nestjs/three','700')];
  for(const bad of [repository('/nestjs/four','1k'),repository('/nestjs/four','3',{title:'5 stars'}),
   repository('/nestjs/four','1',{starsHidden:true})]){
   mock([...first,bad]);expect(captureRepositoryEvidence(expected,query)).toEqual({status:'inexact_count'});
  }
 });
 it('refuses ties that affect the winner or top-three boundary',()=>{
  mock([repository('/nestjs/one','900'),repository('/nestjs/two','900'),repository('/nestjs/three','800')]);
  expect(captureRepositoryEvidence(expected,query)).toEqual({status:'ambiguous'});
  mock([repository('/nestjs/one','900'),repository('/nestjs/two','850'),repository('/nestjs/three','800'),repository('/nestjs/four','800')]);
  expect(captureRepositoryEvidence(expected,query)).toEqual({status:'ambiguous'});
 });
 it('refuses incomplete descriptions, private records and collapsed cards',()=>{
  const first=[repository('/nestjs/one','900'),repository('/nestjs/two','875')];
  for(const [bad,status] of [
   [repository('/nestjs/three','800',{private:true}),'unavailable'],
   [repository('/nestjs/three','800',{collapsed:true}),'unavailable'],
   [repository('/nestjs/three','800',{description:''}),'missing_description'],
  ] as const){
   mock([...first,bad]);expect(captureRepositoryEvidence(expected,query)).toEqual({status});
  }
  mock(first);expect(captureRepositoryEvidence(expected,query)).toEqual({status:'insufficient'});
 });
 it('binds exact document, repository mode and unambiguous public query',()=>{
  mock([]);
  expect(captureRepositoryEvidence(expected+'#x',query)).toEqual({status:'unavailable'});
  expect(captureRepositoryEvidence(expected,'Other is:public')).toEqual({status:'unavailable'});
  for(const unsafe of ['NestJS','NestJS OR is:public','NestJS is:public is:private','NestJS "is:public"']){
   const href='https://github.com/search?type=repositories&q='+encodeURIComponent(unsafe);
   mock([],href);expect(captureRepositoryEvidence(href,unsafe)).toEqual({status:'unavailable'});
  }
 });
});
