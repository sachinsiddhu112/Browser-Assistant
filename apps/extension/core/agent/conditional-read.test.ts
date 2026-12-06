import {describe,expect,it} from 'vitest';
import {conditionalReadIntent,confirmConditionalRead} from './conditional-read';

describe('bounded structured conditional read',()=>{
 it.each([
  'If the heading “Install, version 2” is visible on this page, show me the next two paragraphs.',
  'If this page has a rendered heading titled “Install, version 2”, quote the next 2 paragraphs.',
  'Show the next two paragraphs under the heading “Install, version 2” only if that heading is rendered on the current page.',
 ])('converts explicit predicate/action slots without interpreting quoted punctuation: %s',goal=>{
  expect(conditionalReadIntent(goal)).toEqual({kind:'conditional_read',
   predicate:{kind:'exact_rendered_heading',scope:'current_main_document',heading:'Install, version 2'},
   consequent:{kind:'quote_section_paragraphs',count:2}});
 });
 it.each([
  'If the heading “Install” is visible on this page, open GitHub.',
  'If the heading “Install” is visible on this page, quote the next two paragraphs or navigate.',
  'If the heading “Install” is visible on this page, show the next five paragraphs.',
  'If the heading “Install” is visible on another page, show the next two paragraphs.',
  'If the heading “Install” is visible on this page, show the next two paragraphs else summarize the page.',
  'If the heading "Install" "Other" is visible on this page, show the next two paragraphs.',
  'Open GitHub; if the heading “Install” is present then close this tab.',
  'Close this tab only if it is muted.',
 ])('rejects unsupported conditions or alternate effects: %s',goal=>{
  expect(conditionalReadIntent(goal)).toEqual({kind:'unsupported'});
 });
 it.each(['mute','unmute'] as const)('binds only the explicitly requested same-tab setting: %s',operation=>{
  const predicate={kind:'exact_rendered_heading',scope:'current_main_document',heading:'Install, version 2'};
  expect(conditionalReadIntent('If this page has a rendered heading titled “Install, version 2”, '+operation+' this tab.')).toEqual(
   {kind:'conditional_setting',predicate,consequent:{kind:'tab_settings',operations:[operation]}});
 });
 it.each([
  'Mute this tab only if the heading “Install” is visible on this page.',
  'If the heading “Install” is visible on this page then quiet this tab.',
  'If the heading “Install” is rendered on the current page, then mute this tab.',
 ])('normalizes condition and consequent independently: %s',goal=>{
  expect(conditionalReadIntent(goal)).toMatchObject({kind:'conditional_setting',
   predicate:{heading:'Install'},consequent:{operations:['mute']},
  });
 });
 it('uses the ordinary settings normalizer without inventing another effect',()=>{
  expect(conditionalReadIntent('If this page has a rendered heading titled “Install”, make this page a little larger and quiet this tab.')).toMatchObject({
   kind:'conditional_setting',consequent:{kind:'tab_settings',operations:['zoom_in','mute']},
  });
 });
 it('preserves an explicit two-step zoom count and the next authored operation',()=>{
  expect(conditionalReadIntent('If the heading “Install” is visible on this page, zoom in twice and unmute this tab.')).toMatchObject({
   kind:'conditional_setting',consequent:{kind:'tab_settings',operations:['zoom_in','zoom_in','unmute']},
  });
 });
 it.each([
  'If the heading “Install” is visible on this page, zoom in twice and zoom in.',
  'If the heading “Install” is visible on this page, mute the other tab.',
  'If the heading “Install” is visible on this page, mute this tab and open a tab.',
  'If the heading “Install” is visible on another page, mute this tab.',
  'When the heading is visible, mute this tab.',
 ])('rejects wider settings or unverified branches: %s',goal=>{
  expect(conditionalReadIntent(goal)).toEqual({kind:'unsupported'});
 });
 it.each([
  ['mute this tab and unmute this tab','should I mute or unmute'],
  ['zoom in and reset page zoom','should I zoom in, zoom out, or reset zoom'],
 ])('clarifies conflicting conditional settings: %s',(action,question)=>{
  expect(conditionalReadIntent('If the heading “Install” is visible on this page, '+action+'.')).toMatchObject({
   kind:'clarify',message:expect.stringContaining(question),
  });
 });
 it('does not classify quoted prose or ordinary questions as conditional work',()=>{
  expect(conditionalReadIntent('Search Google for “only if written”')).toBeUndefined();
  expect(conditionalReadIntent('When was this page published?')).toBeUndefined();
 });
});

describe('verification truth table',()=>{
 const missing={status:'missing' as const};
 const found={status:'verified' as const,heading:'Install',excerpts:['first','second']};
 it('only quotes after two equal captures and meets the full count',()=>{
  expect(confirmConditionalRead(found,found,2)).toEqual({status:'matched',heading:'Install',paragraphs:['first','second']});
  expect(confirmConditionalRead(found,found,3)).toEqual({status:'matched_insufficient'});
  expect(confirmConditionalRead(found,{...found,excerpts:['first','changed']},2)).toEqual({status:'unknown'});
 });
 it('reports a bounded negative only on two complete misses, not absence of proof',()=>{
  expect(confirmConditionalRead(missing,missing,2)).toEqual({status:'not_matched'});
  for(const unverified of [undefined,found,{status:'ambiguous' as const},{status:'unavailable' as const}])
   expect(confirmConditionalRead(missing,unverified,2)).toEqual({status:'unknown'});
 });
});
