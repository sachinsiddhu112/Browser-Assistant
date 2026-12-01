import {describe,expect,it} from 'vitest';
import {parseAgentDecision} from '@browser-assistant/shared';
import {checkedSite,groundedDestination,rememberSite,verifiedNamedLanding,verifiedSiteRecords} from './site-resolver';

const candidate={name:'Excalidraw',userReference:'excaldraw',suggestedUrl:'https://excalidraw.com/',placement:'current' as const};

describe('dynamic destination boundary',()=>{
 it('grounds a misspelling in the navigation clause and keeps the compound follow-up and requested tab',()=>{
  expect(groundedDestination('Open excaldraw in a new tab and ask it to sketch a flowchart',candidate)).toEqual({
   reference:'excaldraw',literal:undefined,tab:'new',follow:'ask it to sketch a flowchart',key:'excaldraw',
  });
  expect(groundedDestination('Open a new tab for Excalidraw',{...candidate,userReference:'Excalidraw'})).toMatchObject({reference:'Excalidraw',tab:'new'});
 });
 it('does not treat prompt content, a negative request, or an ambiguous choice as authorization to choose a website',()=>{
  expect(groundedDestination('Open ChatGPT and ask about excaldraw',candidate)).toBeNull();
  expect(groundedDestination('Write a sentence saying open excaldraw',candidate)).toBeNull();
  expect(groundedDestination('Do not open excaldraw',candidate)).toBeNull();
  expect(groundedDestination('Open excaldraw or ChatGPT',candidate)).toBeNull();
 });
 it('prefers the user URL without accepting a model URL in its place',()=>{
  expect(groundedDestination('Open https://docs.nestjs.com/controllers in this tab then summarize the first section',candidate))
   .toMatchObject({literal:'https://docs.nestjs.com/controllers',tab:'current',follow:'summarize the first section'});
  expect(groundedDestination('Open ChatGPT and ask about https://excalidraw.com/',candidate)).toBeNull();
 });
 it('requires a public HTTPS candidate and does not accept unrelated or sensitive landing URLs',()=>{
  for(const url of ['http://example.com/','https://127.0.0.1/','https://[::1]/','https://api.home.arpa/','https://a.local/','https://a.internal/',
    'https://example.com@other.com/','https://example.com:8443/','https://example.com/admin','https://example.com/%61dmin',
    'https://example.com/document.pdf','https://example.com/?callback=other','https://example.com/#login'])
   expect(checkedSite(url,'new'),url).toBeNull();
  expect(checkedSite('https://docs.nestjs.com/controllers','new')?.origin).toBe('https://docs.nestjs.com');
  expect(verifiedNamedLanding('https://example.com/guide','https://www.example.com/guide/')).toBe(true);
  expect(verifiedNamedLanding('https://example.com/guide','https://example.com/login')).toBe(false);
  expect(verifiedNamedLanding('https://example.com/guide','https://example.org/guide')).toBe(false);
 });
 it('keeps only bounded, current approved records and permits a deliberate replacement',()=>{
  const now=2000000000000;
  const stored=rememberSite([{key:'excaldraw',url:'https://old.com/',at:now},{key:'unsafe',url:'http://example.org/',at:now},
   {key:'expired',url:'https://old.com/',at:0}],'excaldraw','https://excalidraw.com/',now);
  expect(stored).toEqual([{key:'excaldraw',url:'https://excalidraw.com/',at:now}]);
  expect(verifiedSiteRecords(stored,now+31*24*60*60*1000)).toEqual([]);
 });
 it('only accepts the exact typed resolver shape and allows a null model URL',()=>{
  const decision={kind:'resolve_site',...candidate,suggestedUrl:null};
  expect(parseAgentDecision({decision})).toEqual(decision);
  for(const invalid of [{...decision,userReference:''},{...decision,suggestedUrl:123},{...decision,script:'anything'},{...decision,suggestedUrl:'a'.repeat(451)}])
   expect(()=>parseAgentDecision({decision:invalid})).toThrow(/Invalid/);
 });
});
