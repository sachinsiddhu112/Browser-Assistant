import {describe,expect,it} from 'vitest';
import {mailPreviewCount,privateMailbox} from './private-mail';
describe('local inbox preview',()=>{
 it('recognizes common count and preview requests without interpreting mutations',()=>{
  expect(mailPreviewCount('read first five mails')).toBe(5);
  expect(mailPreviewCount('Could you show me the latest 3 messages in my inbox?')).toBe(3);
  expect(mailPreviewCount('summarize 7 visible emails on this page')).toBe(7);
  for(const text of ['Read 11 emails','Delete first five mails','read five emails and reply','read five emails from Chrome'])expect(mailPreviewCount(text)).toBeNull();
 });
 it('matches mail documents by exact HTTPS origin',()=>{
  expect(privateMailbox('https://mail.google.com/mail/u/0/#inbox')).toBe(true);
  expect(privateMailbox('https://mail.google.com.example.org/')).toBe(false);
  expect(privateMailbox('https://accounts.google.com/')).toBe(false);
 });
});
