import {describe,expect,it} from 'vitest';
import {explicitItemOpen,goalContains,resolveItem,type BoundItem} from './item-catalog';

const item=(id:string,title:string,position:number,groupId:string,collection:BoundItem['collection']='content'):BoundItem=>
 ({id,observationId:'observation',kind:'card',title,position,groupId,collection,url:'https://example.org/'+id});
const home=item('e1','Home',1,'g1','navigation');
const alpha=item('e2','Alpha guide',1,'g2');
const beta=item('e3','Beta guide',2,'g2');
const duplicate=item('e4','Beta guide',1,'g3');

describe('bound item resolution',()=>{
 it('resolves exact titles without requiring page text in the cloud',()=>{
  expect(resolveItem([home,alpha,beta],'title','Beta GUIDE')).toEqual([beta]);
  expect(resolveItem([home,alpha,beta],'description','Beta')).toEqual([beta]);
  expect(resolveItem([home,alpha,beta],'title','Hidden thing')).toEqual([]);
 });
 it('uses positions within visible content collections instead of the navigation bar',()=>{
  expect(resolveItem([home,alpha,beta],'position','first item')).toEqual([alpha]);
  expect(resolveItem([home,alpha,beta],'position','second')).toEqual([beta]);
  expect(resolveItem([home,alpha,beta,duplicate],'position','first')).toEqual([alpha,duplicate]);
  expect(resolveItem([home,alpha,beta,duplicate],'title','Beta guide')).toEqual([beta,duplicate]);
 });
 it('allows direct open only for clearly grounded titles or ordinals',()=>{
  expect(goalContains('Open the second result.','second')).toBe(true);
  expect(goalContains('Open the second result.','third')).toBe(false);
  expect(explicitItemOpen('Open the second result.',beta,[home,alpha,beta])).toBe(true);
  expect(explicitItemOpen('Open the first result.',beta,[home,alpha,beta])).toBe(false);
  expect(explicitItemOpen('Do not open Beta guide.',beta,[home,alpha,beta])).toBe(false);
  expect(explicitItemOpen('Open Beta guide.',beta,[home,alpha,beta,duplicate])).toBe(false);
 });
});
