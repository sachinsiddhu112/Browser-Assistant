import {describe,expect,it} from 'vitest';
import {gmailApplicationDateQuery} from './gmail-native-narrowing';
import {verifiedApplicationReviewTargets} from './private-mail';

describe('local Gmail search criteria and thread scope',()=>{
 it('pads Gmail’s Pacific-time date window without adopting its result date',()=>{
  expect(gmailApplicationDateQuery('2026-01-01')).toBe('after:2025/12/31 before:2026/01/03');
  expect(gmailApplicationDateQuery('2028-02-29')).toBe('after:2028/02/28 before:2028/03/02');
  expect(gmailApplicationDateQuery('2026-01-01','inbox')).toBe('in:inbox after:2025/12/31 before:2026/01/03');
  expect(gmailApplicationDateQuery('2026-02-29')).toBeUndefined();
  expect(gmailApplicationDateQuery('2026-12-04 subject:secret')).toBeUndefined();
 });
 it('recognizes only exact bound date-query rows for later local body approval',()=>{
  const date='2026-12-04',query=gmailApplicationDateQuery(date)!;
  const list=(account:number,q:string)=>'https://mail.google.com/mail/u/'+account+'/#search/'+encodeURIComponent(q);
  const url=list(0,query),fingerprint='test';
  const review={url:url+'/gmailThread1',subject:'Application received',binding:'fixture-ephemeral'};
  const page={url,fingerprint,reviews:[review]};
  expect(verifiedApplicationReviewTargets([page],{url,fingerprint,date})).toEqual([{pageUrl:url,review}]);
  expect(verifiedApplicationReviewTargets([page],{url,fingerprint})).toEqual([]);
  expect(verifiedApplicationReviewTargets([page],{url,fingerprint,date:'2026-12-05'})).toEqual([]);
  expect(verifiedApplicationReviewTargets([page],{url:list(1,query),fingerprint,date})).toEqual([]);
  expect(verifiedApplicationReviewTargets([{...page,reviews:[{...review,url:list(0,'subject:other')+'/gmailThread1'}]}],
   {url,fingerprint,date})).toEqual([]);
 });
});
