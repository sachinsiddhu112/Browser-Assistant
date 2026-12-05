import {describe,expect,it} from 'vitest';
import type {AgentContext} from '@browser-assistant/shared';
import {boundResultItems,collectBoundResults,contextualOrdinal,itemIdentity,rankedSearchResultItems,reconcilePresented,referenceKey,type BoundItem} from './item-catalog';
import {PresentedCollection} from '../working-chat';
import {groundedTextReference,resolveObservedTarget,type TargetRequest} from './target-resolution';

const id='fresh-observation';
const live={tabId:4,documentId:'doc'};
const request:TargetRequest={expected:{...live,observationId:id},live,action:'open'};
const item=(n:number,title:string,position=n,groupId='g1',other:Partial<BoundItem>={}):BoundItem=>({id:'e'+n,observationId:id,
 title,position,groupId,kind:'search_result',collection:'content',url:'https://example.org/'+n,...other});
const alpha=item(1,'Alpha guide'),beta=item(2,'Beta guide');
const obs=(items:BoundItem[]):AgentContext['observation']=>({id,items,elements:items.map(x=>({id:x.id,kind:'link'}))});

describe('semantic target binding from local evidence',()=>{
 it('accepts an observed proposal only with subsequent review and exact document/snapshot',async()=>{
  expect(await resolveObservedTarget(obs([alpha]),[alpha],{...request,proposedId:alpha.id}))
   .toEqual({status:'resolved',item:alpha,requiresReview:true});
  expect(await resolveObservedTarget(obs([alpha]),[alpha],{...request,proposedId:alpha.id,live:{...live,documentId:'reloaded'}}))
   .toEqual({status:'unavailable',code:'REFERENCE_CONTEXT_UNAVAILABLE'});
  expect(await resolveObservedTarget(obs([alpha]),[alpha],{...request,proposedId:alpha.id,expected:{...live,observationId:'old'}}))
   .toEqual({status:'unavailable',code:'OBSERVATION_MISMATCH'});
 });
 it('rejects a model proposal conflicting with an explicit ordinal and never resolves ambiguity by model selection',async()=>{
  const reference={type:'ordinal',position:1} as const;
  expect(await resolveObservedTarget(obs([alpha,beta]),[alpha,beta],{...request,reference,proposedId:beta.id}))
   .toEqual({status:'unavailable',code:'REFERENCE_NOT_GROUNDED'});
  expect(await resolveObservedTarget(obs([alpha,beta]),[alpha,beta],{...request,reference,proposedId:alpha.id}))
   .toEqual({status:'resolved',item:alpha,requiresReview:false});
  const another=item(3,'Third guide',1,'other');
  expect(await resolveObservedTarget(obs([alpha,beta,another]),[alpha,beta,another],{...request,reference,proposedId:alpha.id}))
   .toEqual({status:'ambiguous',choices:[alpha,another]});
 });
 it('supports strict titles, phrases, whole domains, presented identities, and relative positions',async()=>{
  const observed=obs([alpha,beta]);
  const options={...request,reference:groundedTextReference('Open Beta guide','title','Beta guide')};
  expect(await resolveObservedTarget(observed,[alpha,beta],options)).toMatchObject({status:'resolved',item:beta,requiresReview:false});
  expect(groundedTextReference('Do not open Beta guide','title','Beta guide')).toBeUndefined();
  expect(groundedTextReference('Search Beta guide','title','Beta guide')).toBeUndefined();
  expect(await resolveObservedTarget(observed,[alpha,beta],{...request,reference:{type:'description',description:'Beta'}}))
   .toMatchObject({status:'resolved',item:beta,requiresReview:true});
  expect(await resolveObservedTarget(observed,[alpha,beta],{...request,reference:{type:'domain',domain:'example.org'}}))
   .toMatchObject({status:'ambiguous',choices:[alpha,beta]});
  expect(await resolveObservedTarget(observed,[alpha,beta],{...request,reference:{type:'domain',domain:'ample.org'}}))
   .toMatchObject({status:'unavailable'});
  expect(await resolveObservedTarget(observed,[alpha,beta],{...request,reference:{type:'presented_item',identity:await itemIdentity(beta)}}))
   .toMatchObject({status:'resolved',item:beta,requiresReview:false});
  expect(await resolveObservedTarget(observed,[alpha,beta],{...request,reference:{type:'relative',relation:'next',anchorIdentity:await itemIdentity(alpha)}}))
   .toMatchObject({status:'resolved',item:beta,requiresReview:true});
 });
 it('keeps tab/document binding and media compatibility when switching action kinds',async()=>{
  const video=item(3,'Public video',1,'gvid',{kind:'video',url:'https://www.youtube.com/watch?v=abcdefghijk'});
  expect(await resolveObservedTarget(obs([video]),[video],{...request,proposedId:video.id}))
   .toMatchObject({status:'unavailable'});
  expect(await resolveObservedTarget(obs([video]),[video],{...request,action:'play',reference:{type:'ordinal',position:1,kind:'video'}}))
   .toEqual({status:'resolved',item:video,requiresReview:false});
  expect(await resolveObservedTarget(obs([alpha]),[alpha],{...request,action:'play',proposedId:alpha.id}))
   .toMatchObject({status:'unavailable'});
 });
 it('recognizes explicit live vs previously presented ordinal qualifiers without conflating them',()=>{
  expect(contextualOrdinal('Open first one item from current page')).toEqual({action:'open',position:1,scope:'current'});
  expect(contextualOrdinal('Open the second result you showed')).toEqual({action:'open',position:2,scope:'presented'});
  expect(contextualOrdinal('Open the first result I showed you earlier.')).toEqual({action:'open',position:1,scope:'user_presented'});
  expect(contextualOrdinal('Open the first result you showed me earlier.')).toEqual({action:'open',position:1,scope:'presented'});
  expect(contextualOrdinal('Okay now open first one item from current page.')).toEqual({action:'open',position:1,scope:'current'});
  expect(contextualOrdinal('Play the first video')).toEqual({action:'play',position:1});
  expect(contextualOrdinal('Open result four from this page')).toEqual({action:'open',position:4,scope:'current'});
  expect(contextualOrdinal('Open result five from this page')).toEqual({action:'open',position:5,scope:'current'});
  expect(contextualOrdinal('Do not open first one item from current page')).toBeUndefined();
 });
});

describe('observed result collection',()=>{
 it('excludes stale, spoofed and unexposed IDs',()=>{
  const forged=item(3,'Unexposed',3),stale=item(4,'Old',4,'g1',{observationId:'old'});
  const observed=obs([alpha,beta,stale]);
  expect(boundResultItems(observed,[alpha,{...beta,title:'Altered title'},forged,stale])).toEqual([alpha]);
  expect(boundResultItems({...observed,elements:[{id:alpha.id,kind:'editable'}]},[alpha])).toEqual([]);
  expect(boundResultItems(obs([alpha]),[alpha,{...alpha,url:'https://example.org/duplicate'}])).toEqual([]);
 });
 it('preserves unsafe/duplicate organic slots and reports partial rather than substituting',async()=>{
  const results=rankedSearchResultItems([{title:'One',url:'https://example.org/one'},{title:'Private',url:'https://mail.google.com/mail/u/0/'},
   {title:'One again',url:'https://example.org/one'},{title:'Four',url:'https://example.org/four'}],id);
  expect(results.map(i=>i.position)).toEqual([1,4]);
  expect(collectBoundResults(obs(results),results,3)).toEqual({status:'partial',items:[results[0]],missingPositions:[2,3]});
  expect(await resolveObservedTarget(obs(results),results,{...request,reference:{type:'ordinal',position:2}}))
   .toEqual({status:'unavailable',code:'REFERENCE_ITEM_MISSING'});
 });
 it('states ambiguity instead of concatenating unrelated groups',()=>{
  const another=item(3,'Different collection',1,'other');
  expect(collectBoundResults(obs([alpha,beta,another]),[alpha,beta,another],2)).toMatchObject({status:'ambiguous',items:[]});
  expect(collectBoundResults(obs([alpha,beta]),[alpha,beta],2)).toMatchObject({status:'complete',items:[alpha,beta]});
 });
});


it('resolves saved partial lists by exact displayed rank, with a dense fallback for legacy collections',async()=>{
 const source={tabId:live.tabId,documentId:live.documentId,url:'https://www.google.com/search?q=guides'};
 const fourth=item(4,'Fourth guide');
 const stored=await Promise.all([alpha,fourth].map(async item=>({id:crypto.randomUUID(),identity:await itemIdentity(item),position:item.position})));
 const collection=PresentedCollection.parse({id:crypto.randomUUID(),kind:'search_results',tabId:source.tabId,documentId:source.documentId,
  sourceKey:await referenceKey(source.url),createdAt:Date.now(),items:stored});
 const changed=[{...fourth,position:1},{...alpha,position:2}];
 expect(await reconcilePresented(collection,2,source,changed)).toEqual({error:'REFERENCE_ITEM_MISSING'});
 expect(await reconcilePresented(collection,4,source,changed)).toMatchObject({item:{id:fourth.id}});
 expect(await reconcilePresented(collection,'last',source,changed)).toMatchObject({item:{id:fourth.id}});
 const legacy=PresentedCollection.parse({...collection,items:stored.map(({position,...entry})=>entry)});
 expect(await reconcilePresented(legacy,2,source,changed)).toMatchObject({item:{id:fourth.id}});
 expect(PresentedCollection.safeParse({...collection,items:[stored[0],{...stored[1],position:undefined}]}).success).toBe(false);
 expect(PresentedCollection.safeParse({...collection,items:[stored[0],{...stored[1],position:1}]}).success).toBe(false);
 expect(PresentedCollection.safeParse({...collection,items:stored.toReversed()}).success).toBe(false);
});
