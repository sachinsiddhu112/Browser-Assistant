import {afterEach,describe,expect,it,vi} from 'vitest';
import {assertOriginAllowed,assertTabOriginAllowed,BLOCKED_ORIGINS_KEY,originFromInput,readBlockedOrigins,matchesBlockedRule} from './blocked-origins';
import {pageTarget} from './page-access';

const origin='https://example.com';
afterEach(()=>vi.unstubAllGlobals());
describe('blocked websites policy',()=>{
 it('normalizes exact origins without confusing similar domains or schemes',()=>{
  expect(originFromInput('EXAMPLE.com./some/path')).toBe(origin+'/some/path');
  expect(originFromInput('HTTPS://EXAMPLE.com:443/secret?token=discard')).toBe(origin+'/secret?token=discard');
  expect(originFromInput('example.com:8080/')).toBe('https://example.com:8080');
  for(const input of ['','https://user:pass@example.com','chrome://extensions','ftp://example.com','*.example.com','http:\\example.com','example .com']){
   expect(originFromInput(input)).toBeNull();
  }
 });
 it('rejects blocked reads and pending destinations even with host permission',async()=>{
  const get=vi.fn().mockResolvedValue({[BLOCKED_ORIGINS_KEY]:[origin]});
  const executeScript=vi.fn();
  vi.stubGlobal('browser',{storage:{local:{get}},tabs:{get:async()=>({url:origin+'/secret'})},scripting:{executeScript}});
  await expect(pageTarget({tabId:1})).rejects.toThrow(/website is blocked/);
  expect(executeScript).not.toHaveBeenCalled();
  await expect(assertTabOriginAllowed({url:'https://safe.example',pendingUrl:origin})).rejects.toThrow(/website is blocked/);
  await expect(assertOriginAllowed('https://www.example.com','http://example.com','https://example.com:8080')).resolves.toBeUndefined();
  await expect(assertOriginAllowed('https://example.com./path')).rejects.toThrow(/website is blocked/);
  await expect(assertTabOriginAllowed({},true)).rejects.toThrow(/can’t verify/);
  get.mockResolvedValue({[BLOCKED_ORIGINS_KEY]:['bad origin']});
  await expect(readBlockedOrigins()).rejects.toThrow(/Could not verify/);
 });
});

it('blocks only a selected path and its descendants, not its siblings',()=>{
 expect(matchesBlockedRule('https://example.com/chats','https://example.com/chats/one')).toBe(true);
 expect(matchesBlockedRule('https://example.com/chats','https://example.com/chats2')).toBe(false);
 expect(matchesBlockedRule('https://example.com/chats','https://example.com/home')).toBe(false);
 expect(matchesBlockedRule('https://example.com/chats','https://example.com/%63hats/one')).toBe(true);
});
