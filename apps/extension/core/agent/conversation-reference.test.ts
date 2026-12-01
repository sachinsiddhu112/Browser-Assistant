import {describe,expect,it} from 'vitest';
import {contextualOrdinal,itemIdentity,ordinal,presentedCount,reconcilePresented,referenceKey,type BoundItem} from './item-catalog';
import {addChatNote,beginChatTurn,freshChat,lastPresentedCollection,relevantCollections,cloudConversation,modelContext,type PresentedCollection} from '../working-chat';

const first={id:'e1',kind:'search_result',position:1,observationId:'fresh',groupId:'g1',collection:'content',
 title:'Agents Kart',url:'https://example.org/agents'} as const satisfies BoundItem;
const next={...first,id:'e2',position:2,title:'Another result',url:'https://example.org/another'} as const;
const source={tabId:4,url:'https://www.google.com/search?q=agents-kart',documentId:'document'};
const presentation=async():Promise<PresentedCollection>=>({id:crypto.randomUUID(),kind:'search_results',tabId:source.tabId,
 sourceKey:await referenceKey(source.url),documentId:'document',createdAt:Date.now(),
 items:await Promise.all([first,next].map(async i=>({id:crypto.randomUUID(),identity:await itemIdentity(i)})))});

describe('presented result references',()=>{
 it('recognizes a user ordinal without trusting a literal model token',()=>{
  for(const phrase of ['Open very first item.','Open the first item','Open number one','Please open item 1 in a new tab'])
   expect(contextualOrdinal(phrase)).toEqual({action:'open',position:1});
  expect(ordinal('1')).toBe(1);
  expect(contextualOrdinal('Play the last video')).toEqual({action:'play',position:'last'});
  for(const phrase of ['Do not open number one','Open 1','Open the first or second item','Should I open the first one?'])
   expect(contextualOrdinal(phrase)).toBeUndefined();
 });
 it('preserves displayed identity across reordering and refuses changed or ambiguous items',async()=>{
  const stored=await presentation();
  expect(await reconcilePresented(stored,1,source,[{...next,position:1},{...first,position:2,id:'e9'}])).toHaveProperty('item.id','e9');
  expect(await reconcilePresented(stored,'last',source,[first,next])).toHaveProperty('item.id','e2');
  expect(await reconcilePresented(stored,3,source,[first,next])).toHaveProperty('error','REFERENCE_ITEM_MISSING');
  expect(await reconcilePresented(stored,1,source,[next])).toHaveProperty('error','REFERENCE_TARGET_CHANGED');
  expect(await reconcilePresented(stored,1,source,[first,{...first,id:'e3'}])).toHaveProperty('error','REFERENCE_AMBIGUOUS');
  expect(await reconcilePresented(stored,1,{...source,documentId:'replaced'},[first,next])).toHaveProperty('error','REFERENCE_CONTEXT_UNAVAILABLE');
 });
 it('keeps exact presented items in session chat, never in planner context',async()=>{
  const stored=await presentation(),{turn,chat}=beginChatTurn(freshChat(),'Search for Agents-Kart and tell me what are the first 3 items.');
  const saved=addChatNote(chat,turn.id,{kind:'result',result:'A list of 2 items was shown locally.',collection:stored});
  expect(lastPresentedCollection(saved)).toEqual(stored);
  expect(modelContext(saved)).not.toMatch(/example.org|Another result|document"/);
  const expired=addChatNote(chat,turn.id,{kind:'result',result:'List',collection:{...stored,createdAt:Date.now()-16*60_000}});
  expect(await reconcilePresented(lastPresentedCollection(expired)!,1,source,[first,next])).toHaveProperty('error','REFERENCE_COLLECTION_STALE');
 });
 it('can retain a proved list across multiple follow-ups, but an independent turn supersedes it',async()=>{
  const collection=await presentation();
  const initial=beginChatTurn(freshChat(),'Show the first two results');
  let recent=addChatNote(initial.chat,initial.turn.id,{kind:'result',result:'Presented two results',collection});
  for(const command of ['Open the first result in a new tab','Open the second result']){
   const follow=beginChatTurn(recent,command);
   expect(relevantCollections(follow.past)).toEqual([collection]);
   recent=addChatNote(follow.chat,follow.turn.id,{kind:'result',result:'Verified original result',collection});
  }
  expect(relevantCollections(recent)).toEqual([collection]);
  const structural=JSON.stringify(cloudConversation(recent,relevantCollections(recent)));
  expect(structural).toContain('"collection":"c1"');
  for(const value of [collection.id,collection.documentId+'"',collection.sourceKey,collection.items[0].identity])
   expect(structural).not.toContain(value);
  const independent=beginChatTurn(recent,'Scroll down');
  expect(relevantCollections(independent.chat)).toEqual([]);
  const updated=addChatNote(independent.chat,independent.turn.id,{kind:'result',result:'Scrolled'});
  expect(relevantCollections(updated)).toEqual([]);
 });
 it('bounds explicit list requests',()=>{
  expect(presentedCount('Open a new tab and search for Agents-Kart and tell me what are the first 3 items.')).toBe(3);
  expect(presentedCount('Show me the first three results.')).toBe(3);
  expect(presentedCount('Never list the first 3 items.')).toBeUndefined();
  expect(presentedCount('Show me the first 99 items.')).toBeUndefined();
 });
});
