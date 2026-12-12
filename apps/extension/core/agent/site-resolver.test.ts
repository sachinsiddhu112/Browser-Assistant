import {describe,expect,it} from 'vitest';
import {parseAgentDecision} from '@browser-assistant/shared';
import {checkedSite,groundedDestination,trustedDestination,rememberSite,verifiedNamedLanding,verifiedMailboxLanding,verifiedSiteRecords} from './site-resolver';

const candidate={name:'Excalidraw',userReference:'excaldraw',suggestedUrl:'https://excalidraw.com/',placement:'current' as const};

describe('dynamic destination boundary',()=>{
 it('grounds a misspelling in the navigation clause and keeps the compound follow-up and requested tab',()=>{
  expect(groundedDestination('Open excaldraw in a new tab and ask it to sketch a flowchart',candidate)).toEqual({
   reference:'excaldraw',literal:undefined,tab:'new',follow:'ask it to sketch a flowchart',key:'excaldraw',explicitSite:true,
  });
  expect(groundedDestination('Open a new tab for Excalidraw',{...candidate,userReference:'Excalidraw'})).toMatchObject({reference:'Excalidraw',tab:'new'});
 });
 it('accepts a parenthesized user reference without assigning a website alias',()=>{
  const request={name:'X',userReference:'x(tweeter)',suggestedUrl:'https://x.com/',placement:'new' as const};
  const goal='Open x(tweeter) in new tab and go to notifications';
  expect(groundedDestination(goal,request)).toMatchObject({
   reference:'x(tweeter)',tab:'new',follow:'go to notifications',
  });
  expect(groundedDestination(goal,{...request,userReference:'notifications'})).toBeNull();
  expect(groundedDestination('Open x(tweeter) in a background tab and go to notifications',
   {...request,placement:'background'})).toMatchObject({background:true,tab:'new',follow:'go to notifications'});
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
 it('consumes an explicit transition after navigation punctuation and preserves the follow-up',()=>{
  for(const separator of [', then ','; and then ', ', after that ']){
   expect(groundedDestination('Open https://example.org/docs/start in this tab'+separator+'search this site for C++ & React'))
    .toMatchObject({literal:'https://example.org/docs/start',tab:'current',follow:'search this site for C++ & React'});
  }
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

describe('model-independent resolution',()=>{
 it('resolves known compound navigation even when the provider has no URL',()=>{
  const chat=groundedDestination('Open ChatGPT in new tab and ask for writing a morning post for X')!;
  expect(trustedDestination(chat,[],[])).toMatchObject({source:'known_origin',site:{url:'https://chatgpt.com/',tab:'new',goal:'ask for writing a morning post for X'}});
  const gmail=groundedDestination('Open Gmail in new tab')!;
  expect(trustedDestination(gmail,[],[])).toMatchObject({source:'known_origin',site:{url:'https://mail.google.com/',tab:'new'}});
 });
 it('recognizes a punctuated current-tab command without changing a literal URL path',()=>{
  const github=groundedDestination('Open GitHub in the current tab.')!;
  expect(trustedDestination(github,[],[])).toMatchObject({source:'known_origin',site:{url:'https://github.com/',tab:'current'}});
  expect(groundedDestination('Open https://example.org/path.')).toMatchObject({literal:'https://example.org/path.'});
 });
 it('prefers a deliberate local mapping over context, but never replaces a literal',()=>{
  const request=groundedDestination('Open ChatGPT in a new tab')!;
  const at=Date.now();
  const saved=[{key:'chatgpt',url:'https://example.org/',at}],chat=[{key:'chatgpt',url:'https://example.com/',at}];
  expect(trustedDestination(request,saved,chat)).toMatchObject({source:'saved',site:{url:'https://example.org/'}});
  const explicit=groundedDestination('Open https://chatgpt.com/ in a new tab')!;
  expect(trustedDestination(explicit,saved,chat)).toMatchObject({source:'explicit',site:{url:'https://chatgpt.com/'}});
 });
});

it('keeps deliberately saved aliases without expiring conversation evidence',()=>{
 const now=Date.now(),at=now-45*86400_000;
 const raw=[{key:'team docs',name:'Team Docs',url:'https://example.org/',at,aliases:['Handbook']}];
 expect(verifiedSiteRecords(raw,now)).toEqual([]);
 const destination=trustedDestination(groundedDestination('Open Handbook in a new tab')!,verifiedSiteRecords(raw,now,true),[]);
 expect(destination).toMatchObject({source:'saved',site:{url:'https://example.org/'}});
});
it('accepts a Gmail home redirect to the account inbox but not a thread or an unrelated site',()=>{
 expect(verifiedMailboxLanding('https://mail.google.com/','https://mail.google.com/mail/u/0/#inbox')).toBe(true);
 expect(verifiedMailboxLanding('https://mail.google.com/','https://mail.google.com/mail/u/0/#inbox/opaque-thread')).toBe(false);
 expect(verifiedMailboxLanding('https://mail.google.com/','https://accounts.google.com/')).toBe(false);
});

it('binds an explicitly saved alias to the local mapping and never substitutes a known site or old visit',()=>{
 const now=Date.now();
 const request=groundedDestination('Open my saved Docs website in this tab.')!;
 const stored={key:'team docs',aliases:['docs'],url:'https://example.org/guide',at:now};
 expect(request).toMatchObject({key:'docs',savedOnly:true,tab:'current'});
 expect(trustedDestination(request,[stored],[])).toMatchObject({source:'saved',site:{url:'https://example.org/guide',tab:'current'}});
 expect(trustedDestination(request,[],[stored])).toBeUndefined();
 expect(trustedDestination(request,[stored,{...stored,key:'other docs'}],[])).toBeUndefined();
 expect(trustedDestination(groundedDestination('Open my saved GitHub website in this tab.')!,[],[])).toBeUndefined();
});

it('uses the exact official origin for a named official documentation request',()=>{
 const wanted=groundedDestination('Open the official React documentation.')!;
 const spoof={key:wanted.key,url:'https://react.dev.example.org/',at:Date.now()};
 expect(trustedDestination(wanted,[spoof],[spoof])).toMatchObject({
  source:'known_origin',site:{url:'https://react.dev/',tab:'new'},
 });
});
