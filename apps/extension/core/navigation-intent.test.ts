import {describe,expect,it} from 'vitest';
import {clearNavigationReference,explicitNextGoal,requestedTab,verifiedNavigationDestination} from './navigation-intent';
describe('one-bound-item navigation',()=>{
 const items=[{label:'Visible search result 1: Agents Kart',kind:'search_result'},{label:'One more guide'}];
 it('validates an exact title or position against both the request and current catalog',()=>{
  expect(clearNavigationReference('Open the first result in a new tab','first result',0,items)).toBe(true);
  expect(clearNavigationReference('Open Agents Kart','Agents Kart',0,items)).toBe(true);
  expect(clearNavigationReference('Open the first result','first',1,items)).toBe(false);
  expect(clearNavigationReference('Never open Agents Kart','Agents Kart',0,items)).toBe(false);
  expect(clearNavigationReference('Open Agents Kart','Agents Kart',0,[items[0],items[0]])).toBe(false);
  expect(clearNavigationReference('Open the first or second result','first',0,items)).toBe(false);
 });
 it('keeps tab preference and continuation explicit',()=>{
  expect(requestedTab('Open the result in another tab','current')).toBe('new');
  expect(requestedTab('Open it in the same tab','new')).toBe('current');
  expect(explicitNextGoal('Open the first result','first result')).toBe(false);
  expect(explicitNextGoal('Open it, then read the guide','read the guide')).toBe(true);
 });
});

it('verifies the exact destination and only explicit canonical redirects',()=>{
 const target='https://example.com/beta';
 expect(verifiedNavigationDestination(target,target)).toBe(true);
 expect(verifiedNavigationDestination(target,target+'/')).toBe(true);
 expect(verifiedNavigationDestination(target,'https://example.com/alpha')).toBe(false);
 expect(verifiedNavigationDestination(target,'https://example.com/login')).toBe(false);
 expect(verifiedNavigationDestination(target,'https://example.com/beta?next=/login')).toBe(false);
 expect(verifiedNavigationDestination(target,'https://example.org/beta')).toBe(false);
 expect(verifiedNavigationDestination('https://youtube.com/','https://www.youtube.com/')).toBe(true);
 expect(verifiedNavigationDestination('https://youtube.com/','https://www.youtube.com/feed')).toBe(false);
});
