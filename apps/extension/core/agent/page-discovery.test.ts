import {describe,expect,it} from 'vitest';
import {pageDiscoveryAuthority} from './page-discovery';
import {publicSearchAuthority} from './search-authority';
describe('current-document search scope',()=>{
 it.each(['On current page search for useEffect react hook','Find useEffect on this page','Search for React within the current document','Search for React in this tab','Find YouTube in this tab'])('routes %s to local discovery only',goal=>{
  expect(pageDiscoveryAuthority(goal)?.query).toMatch(/useEffect|React|YouTube/);
  expect(publicSearchAuthority(goal,undefined,true)).toBeUndefined();
 });
 it('does not grant additional browser effects or reinterpret public search',()=>{
  for(const goal of ['Search Google for React','Find React on this page and open the first link','Do not find React on this page','Find API key on this page'])
   expect(pageDiscoveryAuthority(goal)).toBeUndefined();
  expect(publicSearchAuthority('Search Google for React',undefined,true)?.query).toBe('React');
  expect(pageDiscoveryAuthority('Search YouTube for React in this tab')).toBeUndefined();
  expect(publicSearchAuthority('Search YouTube for React in this tab',undefined,true)).toMatchObject({
   query:'React',engine:'youtube',placement:'current'});
 });
});
