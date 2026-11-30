import {describe,expect,it} from 'vitest';
import {nextZoom,tabOperation} from './tab-operations';
import {resolveIntent} from './command-intent';
import {searchLinkCandidates,googleResultsPage,itemLabels,pageCatalogKey,youtubeResultsQuery} from './page-links';
import {addChatNote,beginChatTurn,chatSources,freshChat} from './working-chat';

describe('explicit local browser operations',()=>{
 it('accepts recognized spoken phrases and punctuation',()=>{
  expect(tabOperation('Could you mute this tab?')).toEqual({type:'audio',muted:true});
  expect(tabOperation('Unmute the current tab please.')).toEqual({type:'audio',muted:false});
  expect(tabOperation('Zoom in on this page.')).toEqual({type:'zoom',direction:'in'});
  expect(tabOperation('Zoom out.')).toEqual({type:'zoom',direction:'out'});
  expect(tabOperation('Zoom back to 100 percent.')).toEqual({type:'zoom',direction:'reset'});
  expect(tabOperation('Open another blank tab.')).toEqual({type:'new-tab'});
 });
 it('does not run data, questions, negations or mixed tasks',()=>{
  for(const input of ['What does mute this tab mean?','Do not mute this tab','Mute this tab and submit the form','Open a new tab for a site','Zoom in; click Buy'])
   expect(tabOperation(input)).toBeNull();
 });
 it('uses bounded page zoom steps',()=>{
  expect(nextZoom(1,'in')).toBe(1.1);
  expect(nextZoom(1.1,'out')).toBe(1);
  expect(nextZoom(5,'in')).toBe(5);
  expect(nextZoom(2,'reset')).toBe(1);
 });
});
describe('model-driven page and source references',()=>{
 const sources=[{url:'https://example.com/a',title:'First'},{url:'https://example.org/b',title:'Second'}];
 it('keeps page references with the planner regardless of wording',()=>{
  for(const input of ['Open first one','Go with the top hit','Take me to that one'])
   expect(resolveIntent({intent:'guided'},input,[],sources.map(s=>({...s,origin:new URL(s.url).origin,goal:''})))).toEqual({type:'guided'});
 });
 it('bounds verified source indices without choosing from the phrase',()=>{
  const t=beginChatTurn(freshChat(),'Compare these pages');
  const chat=addChatNote(t.chat,t.turn.id,{kind:'result',result:'Comparison',sources});
  const sites=chatSources(chat).map(s=>({...s,origin:new URL(s.url).origin,goal:''}));
  expect(resolveIntent({intent:'context_source',target:1},'Bring back the other comparison source',[],sites)).toMatchObject({type:'site',site:{url:sources[1].url}});
  expect(()=>resolveIntent({intent:'context_source',target:2},'Open source three',[],sites)).toThrow(/usable browser intent/);
 });
 it('binds references to one document and keeps ordering significant',async()=>{
  const items=sources.map((source,i)=>({id:String(i),url:source.url,label:source.title}));
  expect(itemLabels(items)).toEqual(['Visible item 1: First','Visible item 2: Second']);
  const key=await pageCatalogKey('doc-a',items);
  expect(await pageCatalogKey('doc-b',items)).not.toBe(key);
  expect(await pageCatalogKey('doc-a',[...items].reverse())).not.toBe(key);
  expect(await pageCatalogKey('doc-a',items.map(x=>({...x,id:'new-id'})))).toBe(key);
  expect(youtubeResultsQuery('https://www.youtube.com/results?search_query=example')).toBe('example');
  expect(youtubeResultsQuery('https://www.youtube.com.example.org/results?search_query=example')).toBeNull();
 });
 it('offers only verified public candidates in the order shown',()=>{
  expect(googleResultsPage('https://www.google.com/search?q=example')).toBe(true);
  expect(googleResultsPage('https://www.google.com.example.org/search')).toBe(false);
  const links=searchLinkCandidates([sources[0],{title:'Bad',url:'https://stripe.com/pay'},sources[0],sources[1]]);
  expect(links).toEqual(sources.map((s,i)=>({label:'Visible search result '+(i+1)+': '+s.title,url:s.url})));
 });
});
