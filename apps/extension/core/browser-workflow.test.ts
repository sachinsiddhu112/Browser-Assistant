import {describe,it,expect} from 'vitest';
import {parseNamedSite,parseSiteIntent,siteCommand,siteLandingAllowed} from './site-intent';
import {parseFormIntent} from './form-intent';
import {parseGuidedDecision} from './guided-contract';
import {cloudPayload} from './cloud-client';

describe('explicit user destinations',()=>{
 it('opens HTTPS and separates the remaining instruction',()=>{
  expect(parseSiteIntent('Open docs.nestjs.com in a new tab, then find the Guards guide')).toEqual({
   url:'https://docs.nestjs.com/',origin:'https://docs.nestjs.com',goal:'find the Guards guide',
  });
 });
 it('resolves named services and preserves explicit tab placement regardless of phrasing',()=>{
  const named=parseNamedSite('Could you pull up Google Mail in a new tab?');
  expect(named?.known?.url).toBe('https://mail.google.com/');
  expect(siteCommand(named!.known!)).toBe('Open https://mail.google.com/ in a new tab');
  const same=parseNamedSite('Take me to GitHub in the current tab');
  expect(same?.known).toMatchObject({url:'https://github.com/',tab:'current'});
  expect(parseSiteIntent(siteCommand(same!.known!))).toMatchObject({tab:'current'});
  expect(parseNamedSite('Open the Forgeworks website in the same tab')).toEqual({name:'Forgeworks',tab:'current',known:undefined});
  expect(siteLandingAllowed(named!.known!,'https://accounts.google.com/v3/signin/identifier')).toBe(true);
  expect(siteLandingAllowed(named!.known!,'https://mail.google.com.example.org/')).toBe(false);
 });
 it('does not turn negations, page references or multiple operations into website openings',()=>{
  for(const goal of ['Don’t open Gmail in a new tab','Open Gmail and read the inbox','Open the second result in a new tab',
   'Open this page in a new tab','Open Gmail or GitHub in a new tab','Open FAQ','Open https://example.org in a new tab']){
   expect(parseNamedSite(goal)).toBeNull();
  }
 });
 it.each(['Open javascript:alert(1)','Open http://example.com','Open https://trusted.com@other.com','Open https://example.com:8080','Open https://example.com/logout','Open https://x.local','Open 127.0.0.1','Open https://example.com/?q=one'])('refuses %s',command=>{
  expect(parseSiteIntent(command)).toBeNull();
 });
});
describe('review contracts',()=>{
 it('prepares explicit form values without a model',()=>{
  expect(parseFormIntent('Fill "Full name" with "Sachin"; "Message" with "Hello"')).toEqual([{label:'Full name',value:'Sachin'},{label:'Message',value:'Hello'}]);
  expect(parseFormIntent('Fill "Full name" with "Sachin" and submit')).toBeNull();
  expect(parseFormIntent('Fill "Name" with "S"; "name" with "P"')).toBeNull();
 });
 it('allows only an index for native disclosure and never sends its label or fields to the cloud',()=>{
  expect(parseGuidedDecision('{"type":"expand","disclosure":0}')).toEqual({type:'expand',disclosure:0});
  expect(()=>parseGuidedDecision('{"type":"expand","disclosure":0,"selector":"button"}')).toThrow();
  expect(cloudPayload('Read this page',{text:[],fields:['Private field'],disclosures:['Local disclosure'],canScrollUp:false,canScrollDown:false},[]))
   .toEqual({goal:'Read this page',text:[],canScrollUp:false,canScrollDown:false,previousDirections:[]});
 });
});
