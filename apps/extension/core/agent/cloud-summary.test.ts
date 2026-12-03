import {describe,expect,it} from 'vitest';
import {prepareCloudSummary,parseCloudSummary} from './cloud-summary';

const input={url:'https://react.dev/reference/react/useEffect',goal:'Summarize the useEffect section in two points',
 heading:'useEffect',excerpts:['Effects synchronize a component with an external system.','Dependencies determine when an effect runs.'],count:2};
describe('bounded read-only cloud summary',()=>{
 it('projects only reviewed text, not the user goal, source URL or browser references',()=>{
  const payload=prepareCloudSummary(input)!;
  expect(payload.text).toEqual([input.heading,...input.excerpts]);
  expect(payload).toMatchObject({canScrollUp:false,canScrollDown:false,previousDirections:[]});
  expect(JSON.stringify(payload)).not.toMatch(/https:\/\/|react\.dev|tabId|documentId/);
  expect(prepareCloudSummary({...input,excerpts:['word '.repeat(2000)]})?.text.every(t=>t.length<=160)).toBe(true);
 });
 it('rejects incognito, private surfaces, private intent, chat surfaces and secret-bearing excerpts',()=>{
  for(const change of [{incognito:true},{url:'https://mail.google.com/mail/u/0/'},{url:'https://chatgpt.com/c/abc'},
   {url:'https://react.dev/reference?account=private'},{goal:'Read my inbox'},{excerpts:['API key: abc']}])
   expect(prepareCloudSummary({...input,...change})).toBeUndefined();
 });
 it('accepts only exact read-only finish answers and requested numbered points',()=>{
  const response=JSON.stringify({type:'finish',answer:'1. Effects synchronize systems.\n2. Dependencies control execution.'});
  expect(JSON.parse(parseCloudSummary(response,2)!)).toEqual({points:['Effects synchronize systems.','Dependencies control execution.']});
  for(const invalid of [{type:'open_link',link:0},{type:'scroll',direction:'down'},{type:'finish',answer:'One point.'},
   {type:'finish',answer:'1. Same\n2. Same'},{type:'finish',answer:'1. A\n3. B'},{type:'finish',answer:'1. A\n2. B',url:'https://example.com'}])
   expect(parseCloudSummary(JSON.stringify(invalid),2)).toBeUndefined();
 });
});
