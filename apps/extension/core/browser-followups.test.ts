import {describe,expect,it} from 'vitest';
import {nextZoom,tabOperation} from './tab-operations';
import {sourceFollowup} from './source-followup';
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
describe('numbered source continuation',()=>{
 const sources=[{url:'https://example.com/a',title:'First'},{url:'https://example.org/b',title:'Second'}];
 it('finds the exact verified source and preserves a subsequent read goal',()=>{
  expect(sourceFollowup('Open the second result, then find its accessibility guide.',sources)).toMatchObject({
   type:'site',number:2,site:{url:sources[1].url,goal:'find its accessibility guide'},
  });
  expect(sourceFollowup('Open source two.',sources)).toMatchObject({type:'site',number:2});
 });
 it('neither invents a destination nor silently renumbers an unsupported link',()=>{
  const t=beginChatTurn(freshChat(),'Compare these pages');
  const chat=addChatNote(t.chat,t.turn.id,{kind:'result',result:'Comparison',sources:[{title:'Unicode',url:'https://example.com/caf%C3%A9'},...sources]});
  expect(sourceFollowup('Open the first source',chatSources(chat))).toEqual({type:'missing',number:1});
  expect(sourceFollowup('Open the second one',chatSources(chat))).toMatchObject({type:'site',site:{url:sources[0].url}});
  expect(sourceFollowup('Open the third source',sources)).toEqual({type:'missing',number:3});
  expect(sourceFollowup('Does the second source say to open something?',sources)).toBeNull();
 });
});
