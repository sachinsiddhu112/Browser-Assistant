import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {isChallengePage} from './live-site-classifier.mjs';
test('public technical documentation discussing CAPTCHA is not an interstitial',()=>{
 assert.equal(isChallengePage({url:'https://github.com/example/example',title:'GitHub - Example repository',body:'Libraries for CAPTCHA, authentication and access denied errors. '+ 'Documentation. '.repeat(2000)}),false);
 assert.equal(isChallengePage({url:'https://react.dev/reference/react/useEffect',title:'useEffect',body:'Example CAPTCHA integration.'}),false);
});
test('visible challenge markup, login routes and explicit interstitial titles still block',()=>{
 for(const row of [
  {url:'https://github.com/login',title:'Sign in'},
  {url:'https://www.google.com/sorry/index',title:'Google'},
  {url:'https://example.com',title:'Just a moment...'},
  {url:'https://example.com',title:'Example',body:'Please verify that you are human before continuing.'},
  {url:'https://example.com',title:'Example',challengeForm:true},
 ])assert.equal(isChallengePage(row),true);
});
