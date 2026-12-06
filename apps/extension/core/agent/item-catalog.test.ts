import {describe,expect,it} from 'vitest';
import {historicalCollectionQualifier,contextualItemPhrase,itemIdentity,referenceKey,reconcilePresentedPhrase,explicitItemOpen,goalContains,resolveItem,type BoundItem} from './item-catalog';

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

it('rechecks a named item only within the earlier presented identities and current document',async()=>{
 const source={tabId:4,documentId:'fixture-document',url:'https://example.org/results'};
 const collection={id:'test-fixture',kind:'visible_items' as const,tabId:source.tabId,documentId:source.documentId,
  sourceKey:await referenceKey(source.url),createdAt:Date.now(),items:[
   {id:'one',identity:await itemIdentity(alpha),position:1},
   {id:'two',identity:await itemIdentity(beta),position:2},
  ]};
 expect(contextualItemPhrase('Open Beta Guide from the earlier list.')).toEqual({action:'open',phrase:'beta guide'});
 expect(contextualItemPhrase('Open Beta Guide from the earlier list in a separate tab.')).toEqual({action:'open',phrase:'beta guide'});
 expect(historicalCollectionQualifier('Open the fourth one from the earlier results about CSS in a separate tab.'))
  .toEqual({topic:'CSS',itemCommand:'Open the fourth one',placement:' in a separate tab'});
 expect(contextualItemPhrase('Do not open Beta Guide from the earlier list.')).toBeUndefined();
 expect(await reconcilePresentedPhrase(collection,'beta guide',source,[beta,duplicate,alpha])).toEqual({item:beta});
 expect(await reconcilePresentedPhrase(collection,'beta',source,[duplicate,alpha])).toMatchObject({error:'REFERENCE_TARGET_CHANGED'});
 expect(await reconcilePresentedPhrase(collection,'guide',source,[beta,alpha])).toMatchObject({error:'REFERENCE_AMBIGUOUS'});
 expect(await reconcilePresentedPhrase(collection,'beta',{...source,documentId:'new-document'},[beta])).toMatchObject({error:'REFERENCE_CONTEXT_UNAVAILABLE'});
});
