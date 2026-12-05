import {describe,expect,it} from 'vitest';
import {tabObjective} from './browser-objectives';
describe('bounded tab requests',()=>{
 it.each(['Open new tab','Open a new tab','Create another tab','Please open one new tab','Open a blank tab.'])('%s authorizes a single new tab',goal=>{
  expect(tabObjective(goal)).toEqual({operation:'new',count:1});
 });
 it('handles explicit multiplicity and distinct tab operations',()=>{
  expect(tabObjective('Open three new tabs')).toEqual({operation:'new',count:3});
  expect(tabObjective('Switch to the next tab')).toEqual({operation:'next',count:1});
  expect(tabObjective('Zoom in once')).toEqual({operation:'zoom_in',count:1});
  expect(tabObjective('Zoom out twice.')).toEqual({operation:'zoom_out',count:2});
  expect(tabObjective('Go back to the previous page.')).toEqual({operation:'back',count:1});
  expect(tabObjective('Mute this tab')).toEqual({operation:'mute',count:1});
 });
 it('does not silently split a compound request or act on a negation',()=>{
  expect(tabObjective('Open a new tab and search for agents-kart')).toBeUndefined();
  expect(tabObjective('Do not open a new tab')).toBeUndefined();
 });
});

it('compiles one bounded sequence through comma, semicolon and conjunction boundaries',async()=>{
 const {authorizedTabPlan}=await import('./browser-objectives');
 expect(authorizedTabPlan('Open two new tabs, switch to the previous tab, and zoom in once.')).toEqual([
  {operation:'new',count:2},{operation:'previous',count:1},{operation:'zoom_in',count:1},
 ]);
 expect(authorizedTabPlan('Open two new tabs; then switch to the previous tab; then zoom in once')).toHaveLength(3);
 expect(authorizedTabPlan('Search Google for tabs, and zoom in once')).toEqual([]);
});
