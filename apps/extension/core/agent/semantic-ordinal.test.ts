import {describe,expect,it} from 'vitest';
import {contextualOrdinal} from './item-catalog';
import {bindSemanticOrdinal,semanticOrdinalAnchor} from './semantic-ordinal';
import {resolveStructuredTurnIntent} from '../context/context-manager';
import {freshChat} from '../working-chat';

const phrase='Could you open the link listed at position four from this tab?';
const anchor=semanticOrdinalAnchor(phrase)!;
const proposal={version:1,relationship:'new_task',scope:'current_page',quantity:1,placement:'current',
 capability:'open_link',reference:{kind:'ordinal',position:4},
 evidence:{action:'open',rank:'four',target:'link',scope:'from this tab'}};
const bind=(value:unknown)=>bindSemanticOrdinal(JSON.stringify(value),anchor);

describe('source-grounded semantic ordinal fallback',()=>{
 it('binds the current-document rank despite unseen phrasing, with no historical candidate lookup',()=>{
  expect(contextualOrdinal(phrase)).toBeUndefined();
  expect(bind(proposal)).toEqual({action:'open',scope:'current',position:4});
  expect(resolveStructuredTurnIntent(freshChat(),phrase)).toEqual({
   version:1,relationship:'new_task',reference:{scope:'current_page'},
  });
 });
 it('binds exact playback and accepts ordering variants with independently verified scope, singular noun and rank',()=>{
  const playback='In this page, please watch the clip numbered 4';
  const source=semanticOrdinalAnchor(playback)!;
  expect(bindSemanticOrdinal(JSON.stringify({...proposal,capability:'play_media',evidence:{
   action:'watch',rank:'4',target:'clip',scope:'In this page',
  }}),source)).toEqual({action:'play',scope:'current',position:4});
 });
 it.each([
  {...proposal,capability:'play_media'}, {...proposal,placement:'new'}, {...proposal,quantity:2},
  {...proposal,scope:'historical_collection'}, {...proposal,relationship:'continue_task'},
  {...proposal,reference:{kind:'ordinal',position:3}}, {...proposal,evidence:{...proposal.evidence,rank:'4'}},
  {...proposal,evidence:{...proposal.evidence,scope:'this tab'}},
  {...proposal,evidence:{...proposal.evidence,target:'video'}}, {...proposal,selector:'#four'},
  {...proposal,evidence:{...proposal.evidence,documentId:'replacement-document'}}, [proposal],
 ])('rejects hallucinated model authority or altered evidence: %j',value=>expect(bind(value)).toBeUndefined());
 it.each([
  'Could you open four links from this tab?',
  'Could you open four link from this tab?',
  'No, could you open the link listed at position four from this tab?',
  'Open the link listed at position four from this tab only if ready',
  'Open the link listed at position four from this tab and send it',
  'Open the link listed at position 4 from this tab in another tab',
  'Open the link listed at position 4 from the previous tab',
  'Open the link listed at position 4 from the list you showed',
  'Open the link listed at position 4 or 5 from this tab',
  'Open the link listed at position 4 from this tab from this page',
  'The link to open at position 4 from this tab',
  'Open the article listed at position 4 from this tab',
  'Open the link listed at position 4 from, this tab',
  'Open the link listed at position 4st from this tab',
 ])('refuses unsupported or ambiguous wording: %s',goal=>expect(semanticOrdinalAnchor(goal)).toBeUndefined());
});

it.each([
 ['Could you open the 4th link from the current document?','open_link','open','4th','link','from the current document',4],
 ['Please watch the 12th clip on the current document','play_media','watch','12th','clip','on the current document',12],
 ['From the current tab, could you view the item at position 3rd?','open_link','view','3rd','item','From the current tab',3],
] as const)('binds explicit ordinal suffixes and document scope: %s',(goal,capability,action,rank,target,scope,position)=>{
 const anchor=semanticOrdinalAnchor(goal)!;
 expect(anchor).toBeDefined();
 expect(bindSemanticOrdinal(JSON.stringify({...proposal,capability,reference:{kind:'ordinal',position},
  evidence:{action,rank,target,scope}}),anchor)).toEqual({action:capability==='play_media'?'play':'open',scope:'current',position});
});
it.each(['Open the 4 link from the current document','Open four links from the current document',
 'Open the 4st link from the current document','Open the 13th link from the current document',
 'Open the 4th link from the previous document','Open the 4th link from the current document and send it'])
 ('does not infer missing or conflicting ordinal authority: %s',goal=>expect(semanticOrdinalAnchor(goal)).toBeUndefined());
