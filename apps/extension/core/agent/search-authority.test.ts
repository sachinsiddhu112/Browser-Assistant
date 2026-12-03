import {describe,expect,it} from 'vitest';
import {matchesPublicSearch,publicSearchAuthority} from './search-authority';

describe('scoped public search',()=>{
 it('uses the one declared tab and accepts only the authorized query',()=>{
  const scope=publicSearchAuthority('Open a new tab and search Google for Agents-Kart.')!;
  expect(scope).toEqual({engine:'google',placement:'new',query:'Agents-Kart',hasFollowUp:false});
  expect(matchesPublicSearch(scope,'google','agents kart')).toBe(true);
  expect(matchesPublicSearch(scope,'google','Agents-Kart jobs')).toBe(false);
  expect(matchesPublicSearch(scope,'youtube','Agents-Kart')).toBe(false);
 });
 it('scopes a follow-up search to the already opened site rather than the navigation allocation',()=>{
  const scope=publicSearchAuthority('Open YouTube in a new tab, search for JavaScript event loop, and play the first video.','https://www.youtube.com/');
  expect(scope).toEqual({engine:'youtube',query:'JavaScript event loop',placement:'current',hasFollowUp:true,result:{action:'play',position:1,placement:'current'}});
 });
 it('requires grounded authority before a leading search can use a tab',()=>{
  expect(publicSearchAuthority('Search YouTube for JavaScript closures.',undefined,true)).toEqual({
   engine:'youtube',query:'JavaScript closures',placement:'current',hasFollowUp:false,
  });
  expect(publicSearchAuthority('Search Google for agents-kart in a new tab.',undefined,true)?.placement).toBe('new');
  expect(publicSearchAuthority('Search Google for agents-kart, then list the first two results.',undefined,true)?.query).toBe('agents-kart');
  expect(publicSearchAuthority('Search Google for first; then search Google for second.',undefined,true)).toBeUndefined();
  expect(publicSearchAuthority('Please explain the word search.',undefined,true)).toBeUndefined();
 });
 it('does not reinterpret private or multiple searches or punctuation inside a simple query',()=>{
  expect(publicSearchAuthority('Open a new tab and search for my api key')).toBeUndefined();
  expect(publicSearchAuthority('Open a new tab and search for foo, then search for bar')).toBeUndefined();
  expect(publicSearchAuthority('Open a new tab and search for React, TypeScript and NestJS')?.query).toBe('React, TypeScript and NestJS');
 });
});
