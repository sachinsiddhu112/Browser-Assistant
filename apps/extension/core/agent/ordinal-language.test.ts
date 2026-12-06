import {describe,expect,it} from 'vitest';
import {contextualOrdinal} from './item-catalog';
import {ordinalClarificationAnchor,repairOrdinalGrammar} from './ordinal-language';
describe('safe ordinal intent normalization',()=>{
 it.each(['Cjheck current thab and play 4 vidoe','Check currnet tab and play 4 video','Check current page and play 4 vidoe'])('preserves exact action, scope and rank: %s',goal=>{
  expect(contextualOrdinal(goal)).toEqual({action:'play',position:4,scope:'current'});
 });
 it.each(['Do not cjheck current thab and play 4 vidoe','Check current tab and play 4 vidoe and send it','Check earlier tab and play 4 vidoe','Check current tab and play 4 vidoe in a new tab','Check current tab and plqy 4 vidoe','Check current tab and play 4 or 5 vidoe'])('does not authorize ambiguous or additional effects: %s',goal=>{
  expect(contextualOrdinal(goal)).toBeUndefined();
 });
 it('keeps the literal action and number unchanged',()=>{
  expect(repairOrdinalGrammar('Cjheck current thab and play 4 vidoe')).toBe('check current tab and play 4 video');
 });
 it('refuses to guess among multiple numeric clarification candidates',()=>{
  expect(ordinalClarificationAnchor('In this page please play the clip numbered 4')).toEqual({action:'play',position:4});
  expect(ordinalClarificationAnchor('Play 4 or 5 on this page')).toBeUndefined();
 });
});

it('binds an explicit current-tab ordinal without overriding an explicit historical collection',()=>{
 expect(contextualOrdinal('Open the fourth item in this tab')).toEqual({action:'open',position:4,scope:'current'});
 expect(contextualOrdinal('Open the fourth item in the current tab')).toEqual({action:'open',position:4,scope:'current'});
 expect(contextualOrdinal('Open the fourth item you showed me in this tab')).toEqual({action:'open',position:4,scope:'presented'});
 expect(contextualOrdinal('Open the fourth item in the same tab')).toEqual({action:'open',position:4});
});
