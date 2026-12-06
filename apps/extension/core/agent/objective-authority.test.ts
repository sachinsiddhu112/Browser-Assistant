import {describe,expect,it} from 'vitest';
import {bindObjectiveAuthority,localObjectiveProposal,namedItemAuthority,namedItemIntent,possibleCompound,publicEffectReflowRequest,summaryAuthority} from './objective-authority';

const goal='Open GitHub in this tab; then search Google for JavaScript';
const nav={id:'o1',capability:'navigate',dependsOn:[],source:'Open GitHub in this tab',args:{destination:'GitHub',placement:'current'}};
const search={id:'o2',capability:'catalog_search',dependsOn:['o1'],source:'search Google for JavaScript',args:{query:'JavaScript',placement:'current'}};
describe('objective authority',()=>{
 it('binds model proposals to local authority and preserves user order',()=>{
  expect(possibleCompound(goal)).toBe(true);
  expect(bindObjectiveAuthority([nav,search],goal,()=> 'site-1')).toMatchObject([
   {id:'o1',requirement:'navigate',target:'site-1'},
   {id:'o2',requirement:'catalog_search',dependsOn:['o1'],authority:{query:'JavaScript',placement:'current'}},
  ]);
  expect(()=>bindObjectiveAuthority([search,nav],goal,()=> 'site-1')).toThrow(/order/);
 });
 it('does not turn omissions, an invented query or a new tab into authority',()=>{
  expect(bindObjectiveAuthority([nav],goal,()=> 'site-1')).toEqual([
   expect.objectContaining({requirement:'unverified_follow_up'}),
  ]);
  for(const args of [{query:'private data',placement:'current'},{query:'JavaScript',placement:'new'}]){
   expect(bindObjectiveAuthority([nav,{...search,args}],goal,()=> 'site-1')[1]).toMatchObject({requirement:'unverified_follow_up'});
  }
 });
 it('grounds a reviewed named-type result in an immediately preceding authorized Google search',()=>{
  const how='Search Google for React documentation; then open the official website';
  const first={...search,id:'o1',source:'Search Google for React documentation',dependsOn:[],args:{query:'React documentation',placement:'current'}};
  const second={id:'o2',capability:'open_link',source:'open the official website',dependsOn:['o1'],args:{reference:'official website',placement:'current'}};
  expect(bindObjectiveAuthority([first,second],how,()=>undefined)[1]).toMatchObject({requirement:'open_link',authority:{kind:'reviewed_search_item',placement:'current'}});
  expect(bindObjectiveAuthority([first,{...second,dependsOn:[]}],how,()=>undefined)[1].requirement).toBe('unverified_follow_up');
  expect(bindObjectiveAuthority([first,{...second,args:{...second.args,placement:'new'}}],how,()=>undefined)[1].requirement).toBe('unverified_follow_up');
 });
 it('binds only the explicitly requested visible summary count',()=>{
  const goal='summarize it in five points';
  const summary={id:'o1',capability:'summarize_page',source:goal,dependsOn:[],args:{instruction:goal}};
  expect(bindObjectiveAuthority([summary],goal,()=>undefined)[0].authority).toEqual({kind:'summary',count:5});
  const excessive='summarize it in nine points';
  expect(bindObjectiveAuthority([{...summary,source:excessive,args:{instruction:excessive}}],excessive,()=>undefined)[0].requirement).toBe('unverified_follow_up');
 });
});

it('covers a comma-separated search allocation and grounded section summary without granting extra tabs',()=>{
 const goal='Open a new tab, search for React official documentation, open the official website, find the section about useEffect, and summarize it in five points.';
 const entries=[
  {...search,id:'o1',dependsOn:[],source:'Open a new tab, search for React official documentation',args:{query:'React official documentation',placement:'new'}},
  {id:'o2',capability:'open_link',dependsOn:['o1'],source:'open the official website',args:{reference:'official website',placement:'current'}},
  {id:'o3',capability:'summarize_page',dependsOn:['o2'],source:'find the section about useEffect, and summarize it in five points',args:{instruction:'summarize it in five points'}},
 ];
 expect(possibleCompound(goal)).toBe(true);
 expect(bindObjectiveAuthority(entries,goal,()=>undefined)).toMatchObject([
  {requirement:'catalog_search',authority:{placement:'new',query:'React official documentation'}},
  {requirement:'open_link',authority:{placement:'current'}},
  {requirement:'summarize_page',authority:{heading:'useEffect',count:5}},
 ]);
 expect(bindObjectiveAuthority([entries[0],{...entries[1],args:{...entries[1].args,placement:'new'}},entries[2]],goal,()=>undefined)[1].requirement).toBe('unverified_follow_up');
});

it('preserves the search → presented list → exact ordinal operation dependencies',()=>{
 const line='Open Google in a new tab, search for NestJS documentation, list the first three results, and open the second result.';
 const entries=[
  {...nav,source:'Open Google in a new tab',args:{destination:'Google',placement:'new'}},
  {...search,source:'search for NestJS documentation',args:{query:'NestJS documentation',placement:'current'}},
  {id:'o3',capability:'list_items',source:'list the first three results',dependsOn:['o2'],args:{count:3}},
  {id:'o4',capability:'open_link',source:'open the second result',dependsOn:['o3'],args:{reference:'second result',placement:'current',selector:null}},
 ];
 expect(bindObjectiveAuthority(entries,line,()=> 'google-home')).toMatchObject([
  {id:'o1',requirement:'navigate',target:'google-home'},
  {id:'o2',requirement:'catalog_search',dependsOn:['o1'],authority:{query:'NestJS documentation',placement:'current'}},
  {id:'o3',requirement:'list_items',dependsOn:['o2']},
  {id:'o4',requirement:'open_link',dependsOn:['o3','o2'],authority:{position:2,placement:'current'},
   input:{type:'objective_output',objectiveId:'o3',revision:1,outputKey:'collection'},
   additionalInputs:[{type:'objective_output',objectiveId:'o2',revision:1,outputKey:'page'}]},
 ]);
 expect(bindObjectiveAuthority(entries.filter(e=>e.id!=='o3'),line,()=> 'google-home')[0].requirement).toBe('unverified_follow_up');
});

it('recognizes only bounded explicit section requests without extra actions',()=>{
 expect(summaryAuthority('Find the Installation heading and show the next two paragraphs.')).toEqual({
  kind:'summary',heading:'Installation',count:2,paragraphsOnly:true,
 });
 expect(summaryAuthority('Summarize the second section in three points.')).toEqual({
  kind:'summary',sectionPosition:2,count:3,
 });
 expect(summaryAuthority('Find the Installation heading and show the next 20 paragraphs.')).toBeUndefined();
 expect(summaryAuthority('Summarize the second section in three points and submit it')).toBeUndefined();
});

it('composes a verified navigation with independent browser setting tools',()=>{
 const goal='Open GitHub in this tab; then mute this tab; then zoom in once';
 const entries=[
  nav,
  {id:'o2',capability:'tab',dependsOn:['o1'],source:'mute this tab',args:{operation:'mute',count:1}},
  {id:'o3',capability:'tab',dependsOn:['o2'],source:'zoom in once',args:{operation:'zoom_in',count:1}},
 ];
 expect(bindObjectiveAuthority(entries,goal,()=> 'site-1')).toMatchObject([
  {requirement:'navigate'},{requirement:'tab',authority:{operation:'mute'}},{requirement:'tab',authority:{operation:'zoom_in'}},
 ]);
 expect(bindObjectiveAuthority([entries[0],{...entries[1],args:{operation:'new',count:1}},entries[2]],goal,()=> 'site-1')[1].requirement).toBe('unverified_follow_up');
});

it('carries the exact page output across verified document-preserving settings',()=>{
 const goal='Open GitHub in this tab; then mute this tab; then zoom in once; then summarize the page';
 const entries=[
  nav,
  {id:'o2',capability:'tab',dependsOn:['o1'],source:'mute this tab',args:{operation:'mute',count:1}},
  {id:'o3',capability:'tab',dependsOn:['o2'],source:'zoom in once',args:{operation:'zoom_in',count:1}},
  {id:'o4',capability:'summarize_page',dependsOn:['o3'],source:'summarize the page',args:{instruction:'summarize the page'}},
 ];
 const bound=bindObjectiveAuthority(entries,goal,()=> 'site-1');
 for(const item of bound.slice(1)){
  expect(item.dependsOn).toContain('o1');
  expect(item.input).toEqual({type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'});
 }
});

it('does not carry an old resource across a new tab allocation',()=>{
 const goal='Open GitHub in this tab; then open a new tab; then mute this tab';
 const entries=[
  nav,
  {id:'o2',capability:'tab',dependsOn:['o1'],source:'open a new tab',args:{operation:'new',count:1}},
  {id:'o3',capability:'tab',dependsOn:['o2'],source:'mute this tab',args:{operation:'mute',count:1}},
 ];
 const bound=bindObjectiveAuthority(entries,goal,()=> 'site-1');
 expect(bound[2].input).toEqual({type:'objective_output',objectiveId:'o2',revision:1,outputKey:'tab'});
 expect(bound[2].dependsOn).not.toContain('o1');
});


it('locally compiles supported compound commands and declines unknown effects',()=>{
 const goal='Open GitHub in this tab; then mute this tab; then zoom in once';
 const entries=localObjectiveProposal(goal);
 expect(entries).toBeDefined();
 expect(bindObjectiveAuthority(entries!,goal,()=> 'site-1')).toMatchObject([
  {requirement:'navigate'},{requirement:'tab',authority:{operation:'mute'}},{requirement:'tab',authority:{operation:'zoom_in'}},
 ]);
 expect(localObjectiveProposal('Open GitHub in this tab; then delete all repositories')).toBeUndefined();
 expect(localObjectiveProposal('Open GitHub in this tab; then do not mute this tab')).toBeUndefined();
});

it('compiles public search and local discovery without mixing their scopes',()=>{
 const goal='Search Google for React documentation; then find useEffect on this page';
 const proposal=localObjectiveProposal(goal);
 expect(proposal).toBeDefined();
 expect(bindObjectiveAuthority(proposal!,goal,()=>undefined)).toMatchObject([
  {requirement:'catalog_search',authority:{kind:'search',engine:'google',query:'React documentation'}},
  {requirement:'summarize_page',authority:{kind:'page_discovery',query:'useEffect'}},
 ]);
});

describe('novel compound authority probes',()=>{
 it.each([
  ['Search Google for CSS nesting', 'mute this tab','mute','CSS nesting','google'],
  ['Search Google for PostgreSQL indexes','unmute this tab','unmute','PostgreSQL indexes','google'],
  ['Search YouTube for C++ move semantics','zoom in once','zoom_in','C++ move semantics','youtube'],
  ['Search Google for Redis streams','zoom out once','zoom_out','Redis streams','google'],
  ['Search YouTube for browser rendering','mute this tab','mute','browser rendering','youtube'],
  ['Search Google for Docker health checks','zoom in once','zoom_in','Docker health checks','google'],
  ['Search YouTube for HTTP caching','unmute this tab','unmute','HTTP caching','youtube'],
  ['Search Google for TCP congestion control','mute this tab','mute','TCP congestion control','google'],
  ['Search Google for JavaScript microtasks','zoom out once','zoom_out','JavaScript microtasks','google'],
  ['Search YouTube for keyboard navigation','zoom out once','zoom_out','keyboard navigation','youtube'],
 ])('%s; then %s preserves both authorities without allocating a tab',(first,last,operation,query,engine)=>{
  const goal=first+'; then '+last;
  const entries=[{...search,id:'o1',source:first,dependsOn:[],args:{query,placement:'current'}},
   {id:'o2',capability:'tab',source:last,dependsOn:[],args:{operation,count:1}}];
  expect(bindObjectiveAuthority(entries,goal,()=>undefined)).toMatchObject([
   {id:'o1',requirement:'catalog_search',authority:{query,engine,placement:'current'}},
   {id:'o2',requirement:'tab',authority:{operation},dependsOn:['o1'],input:{objectiveId:'o1',outputKey:'page',revision:1}},
  ]);
  expect(bindObjectiveAuthority([entries[0],{...entries[1],args:{operation:'new',count:1}}],goal,()=>undefined)[1].requirement).toBe('unverified_follow_up');
 });
});

it('compiles a relative search result into a reviewed item instead of a site called official',()=>{
 const goal='Search Google for Framework documentation; then open the official website';
 const proposal=localObjectiveProposal(goal);
 expect(proposal?.map(o=>o.capability)).toEqual(['catalog_search','open_link']);
 expect(bindObjectiveAuthority(proposal!,goal,()=>{throw Error('Must not resolve a website name')})).toMatchObject([
  {requirement:'catalog_search',authority:{kind:'search',engine:'google'}},
  {requirement:'open_link',authority:{kind:'reviewed_search_item',placement:'current'},input:{outputKey:'page',objectiveId:'o1'}},
 ]);
 expect(localObjectiveProposal(goal.replace('Google','YouTube'))).toBeUndefined();
 const invented={id:'o2',capability:'navigate',dependsOn:['o1'],source:'open the official website',args:{destination:'official',placement:'new'}};
 expect(bindObjectiveAuthority([proposal![0],invented],goal,()=> 'wrong-site')[1].authority).toEqual({kind:'unsupported'});
});

it('binds a visible-page read to verified playback rather than to the search results',()=>{
 const goal='Search YouTube for event loops; then play the first video; then find Playback details on this page';
 const proposal=localObjectiveProposal(goal);
 expect(proposal?.map(o=>o.capability)).toEqual(['catalog_search','play_media','summarize_page']);
 const graph=bindObjectiveAuthority(proposal!,goal,()=>undefined);
 expect(graph[1].input).toMatchObject({objectiveId:'o1',outputKey:'page'});
 expect(graph[2]).toMatchObject({authority:{kind:'page_discovery',query:'Playback details'},
  input:{objectiveId:'o2',outputKey:'playback_page',revision:1}});
});

describe('novel compound command acceptance (local authority and dependency contracts)',()=>{
 const cases=[
  ['Find eviction policies within this document; then zoom in on this tab','summarize_page,tab','read_page'],
  ['Find retry budget on this page; then mute this tab; then zoom out on this page','summarize_page,tab,tab','read_page,read_page'],
  ['Find the Storage limits heading and show the next two paragraphs; then reset the tab zoom','summarize_page,tab','read_page'],
  ['Summarize the third section in four points; then unmute this tab','summarize_page,tab','read_page'],
  ['Search Google for Rust lifetime elision; then find Handbook on this page','catalog_search,summarize_page','page'],
  ['Search YouTube for Berlin tram sounds; then play the second video; then find Credits on this page','catalog_search,play_media,summarize_page','page,playback_page'],
  ['Search Google for TypeScript decorators; then show the first five results; then open the fourth one in a separate tab.','catalog_search,list_items,open_link','page,collection'],
  ['Search Google for CSS anchor positioning; then list the first three results; then open the second result','catalog_search,list_items,open_link','page,collection'],
  ['Open GitHub in this tab; then find Changelog in this document; then zoom in','navigate,summarize_page,tab','page,read_page'],
  ['Open a blank tab; then mute this tab; then zoom out','tab,tab,tab','tab,tab'],
  ['Search Google for SQLite covering indexes; then open the third result in a new tab; then summarize the second section in three points','catalog_search,open_link,summarize_page','page,page'],
 ] as const;
 it.each(cases)('%s', (command,requirements,resources)=>{
  const proposal=localObjectiveProposal(command);
  expect(proposal).toBeDefined();
  const graph=bindObjectiveAuthority(proposal!,command,()=> 'site-1');
  expect(graph.map(o=>o.requirement).join(',')).toBe(requirements);
  expect(graph.slice(1).map(o=>o.input?.outputKey).join(',')).toBe(resources);
  for(const [index,step] of graph.entries()){
   expect(command).toContain(step.source);
   if(index>0)expect(step.dependsOn).toContain(graph[index-1].id);
   if(step.input)expect(step.dependsOn).toContain(step.input.objectiveId);
  }
 });
});

it('binds describe-page phrasing to the same verified local summary capability',()=>{
 expect(summaryAuthority('describe the page')).toEqual({kind:'summary'});
 expect(summaryAuthority('describe the page and send it')).toBeUndefined();
});


it('normalizes conversational wrappers while binding exact titles to a verified prior page',()=>{
 const command='Could you open GitHub in this tab; then would you open the link titled “Installation notes” on this page please';
 const proposal=localObjectiveProposal(command);
 expect(proposal).toBeDefined();
 const graph=bindObjectiveAuthority(proposal!,command,()=> 'site-1');
 expect(graph[1]).toMatchObject({source:'would you open the link titled “Installation notes” on this page please',
  authority:{kind:'named_item',title:'Installation notes',placement:'current'},
  input:{objectiveId:'o1',outputKey:'page'}});
 const tampered=proposal!.map((entry,index)=>index?{...entry,args:{...entry.args,reference:'Different title'}}:entry);
 expect(bindObjectiveAuthority(tampered,command,()=> 'site-1')[1].authority).toEqual({kind:'unsupported'});
 expect(namedItemAuthority('Never open the link titled Installation notes')).toBeUndefined();
 expect(namedItemAuthority('Play the video called Intro in a new tab')).toBeUndefined();
 expect(namedItemAuthority('Open the link titled Release notes and send it')).toBeUndefined();
});

it('binds placement from the instruction outside the item title',()=>{
 expect(namedItemAuthority('Open the article with the title “Open in a new tab” on this page')).toMatchObject({
  title:'Open in a new tab',placement:'current',
 });
 expect(namedItemAuthority('Within this page, open the article whose title contains “Getting started”')).toMatchObject({
  title:'Getting started',placement:'current',match:'description',
 });
 expect(namedItemAuthority('Open the article titled Docs in this tab in a new tab')).toBeUndefined();
 expect(namedItemAuthority('Open the article described as server rendering in a separate tab')).toMatchObject({
  title:'server rendering',placement:'new',match:'description',
 });
});

it.each([
 'Open the link titled “Package setup” on this page',
 'On this page, go to the “Package setup” link',
 'View the article “Package setup” from this page',
])('normalizes independently ordered action, scope and title slots: %s',goal=>{
 expect(namedItemAuthority(goal)).toEqual({kind:'named_item',action:'open',title:'Package setup',placement:'current'});
});

it('asks for unresolved item arguments without interpreting additional clauses as title text',()=>{
 expect(namedItemIntent('Open the link titled')).toMatchObject({kind:'clarify',message:expect.stringContaining('title')});
 expect(namedItemIntent('Start playing the “Setup walkthrough” clip in a new tab')).toMatchObject({kind:'clarify',message:expect.stringContaining('new tab')});
 expect(namedItemIntent('Open the link titled Docs in a new tab; then mute this tab')).toBeUndefined();
 expect(namedItemIntent('Open the link titled “Docs”“Other”')).toBeUndefined();
 expect(namedItemIntent('Open the “Package setup” link from the earlier results in a new tab')).toMatchObject({
  kind:'bound',scope:'historical_collection',authority:{title:'Package setup',placement:'new'},
 });
 expect(namedItemIntent('On this page, open the “Package setup” link from the earlier results')).toMatchObject({
  kind:'clarify',message:expect.stringContaining('earlier list'),
 });
});
it('binds an explicit description without inventing a target',()=>{
 expect(namedItemAuthority('Open the article about server rendering on this page')).toEqual({kind:'named_item',title:'server rendering',action:'open',placement:'current',match:'description'});
});

it('binds an explicitly separate read to the same exact producer without relaxing effect order',()=>{
 const command='Open GitHub in this tab; then find first topic on this page; separately find second topic on this page';
 const proposal=localObjectiveProposal(command)!;
 expect(bindObjectiveAuthority(proposal,command,()=> 'site-1')[2]).toMatchObject({independentReadAfter:'o2',dependsOn:['o1'],input:{objectiveId:'o1',outputKey:'page'}});
});

describe('literal-preserving conversational compounds',()=>{
 it('does not split inside a quote, nor interpret a quoted tab qualifier',()=>{
  const command='Could you search Google for “now; then later, open in a new tab”; then give me a short overview of the results in two points';
  const proposal=localObjectiveProposal(command);
  expect(proposal?.map(o=>o.source)).toEqual([
   'Could you search Google for “now; then later, open in a new tab”',
   'give me a short overview of the results in two points',
  ]);
  const graph=bindObjectiveAuthority(proposal!,command,()=>undefined);
  expect(graph.map(o=>o.authority)).toEqual([
   {kind:'search',query:'now; then later, open in a new tab',placement:'current',engine:'google'},
   {kind:'summary',count:2},
  ]);
 });
 it('preserves actual tab placement outside the quote and rejects model placement changes',()=>{
  const command='Would you mind looking up YouTube for “tabs on this page” in a new tab; then zoom in once';
  const proposal=localObjectiveProposal(command)!;
  expect(bindObjectiveAuthority(proposal,command,()=>undefined)[0].authority).toEqual({
   kind:'search',query:'tabs on this page',placement:'new',engine:'youtube',
  });
  const changed=[{...proposal[0],args:{...proposal[0].args,placement:'current'}},proposal[1]];
  expect(bindObjectiveAuthority(changed,command,()=>undefined)[0].authority.kind).toBe('unsupported');
 });
 it.each([
  ['Search Google for "a quote; then mute this tab', 'a quote'],
  ['Search Google for https://example.org; then mute this tab', 'https://example.org'],
  ['Search for titles in this website; then mute this tab', 'titles in this website'],
 ])('does not propose incomplete or unsupported clauses: %s',(command,query)=>{
  expect(localObjectiveProposal(command)).toBeUndefined();
  const entry={...search,id:'o1',dependsOn:[],source:command.split(';')[0],args:{query,placement:'current'}};
  expect(bindObjectiveAuthority([entry],command,()=>undefined)[0].authority.kind).toBe('unsupported');
 });
 it('handles an apostrophe without changing an exact public query',()=>{
  const command="Look up Google's C++ style guide; then mute this tab";
  const proposal=localObjectiveProposal(command)!;
  expect(bindObjectiveAuthority(proposal,command,()=>undefined)[0].authority).toMatchObject({query:"Google's C++ style guide"});
  const changed=[{...proposal[0],args:{...proposal[0].args,query:"Google's C style guide"}},proposal[1]];
  expect(bindObjectiveAuthority(changed,command,()=>undefined)[0].authority.kind).toBe('unsupported');
 });
 it('binds a tab allocation and public lookup as one action with no extra tab authority',()=>{
  const command='Open a new tab; then search Google for CSS; then find Box geometry on this page';
  const proposal=localObjectiveProposal(command)!;
  expect(bindObjectiveAuthority(proposal,command,()=>undefined).map(o=>o.authority)).toEqual([
   {kind:'search',query:'CSS',placement:'new',engine:'google'},
   {kind:'page_discovery',query:'Box geometry'},
  ]);
  expect(localObjectiveProposal('Open a new tab; then search Google for CSS in another tab; then mute this tab')).toBeUndefined();
 });
 it('does not repair effect verbs, replace the user’s count, or resolve a prohibited qualifier',()=>{
  expect(localObjectiveProposal('Open GitHub in this tab; then muet this tab')).toBeUndefined();
  expect(localObjectiveProposal('Open GitHub in this tab; then would you mind summarizing the page in 20 points')).toBeUndefined();
  expect(localObjectiveProposal('Open GitHub in this tab; then don’t give me a summary of this page')).toBeUndefined();
  expect(localObjectiveProposal('Open GitHub in this tab; then give me a summary of this page and send it')).toBeUndefined();
 });
 it('keeps duplicate source phrases ambiguous instead of borrowing a different occurrence',()=>{
  const command='open a new tab; then search for CSS; then open a new tab; then search for CSS';
  expect(localObjectiveProposal(command)).toBeUndefined();
 });
});

it('splits plain conjunctions only after a complete, disambiguated instruction',()=>{
 const command='Could you open GitHub in this tab and show me the first three links and open the second link';
 const proposal=localObjectiveProposal(command);
 expect(proposal?.map(o=>o.source)).toEqual([
  'Could you open GitHub in this tab','show me the first three links','open the second link',
 ]);
 expect(bindObjectiveAuthority(proposal!,command,()=> 'site-1').map(o=>o.requirement)).toEqual(['navigate','list_items','open_link']);
 expect(localObjectiveProposal('Search Google for quick start and open the second link; then mute this tab')).toBeUndefined();
 expect(localObjectiveProposal('Open GitHub in this tab; then list the first three links from yesterday')).toBeUndefined();
});

describe('model-assisted read-only source reflow',()=>{
 const first='Describe this page';
 const second='show me the first three links';
 const link=' and once you’re done with that, ';
 const command=first+link+second+'.';
 const proposals=[
  {id:'o1',capability:'summarize_page',dependsOn:[],source:first,args:{instruction:first}},
  {id:'o2',capability:'list_items',dependsOn:['o1'],source:second,args:{count:3}},
 ];
 const provider={allowModelReflow:true};
 const bind=(entries:typeof proposals,goal=command)=>bindObjectiveAuthority(entries,goal,()=>{throw Error('Must not navigate')},provider);
 it('grounds a provider’s exact segmentation when deterministic compilation cannot resolve the connective',()=>{
  expect(localObjectiveProposal(command)).toBeUndefined();
  expect(bind(proposals)).toMatchObject([
   {requirement:'summarize_page',source:first,authority:{kind:'summary'}},
   {requirement:'list_items',source:second,dependsOn:['o1'],authority:{kind:'list',count:3}},
  ]);
 });
 it('rejects incomplete, out-of-order, or rewritten proposals as a whole',()=>{
  for(const entries of [proposals.slice(0,1),[...proposals].reverse(),[proposals[0],{...proposals[1],args:{count:9}}]]){
   expect(bind(entries)).toMatchObject([{requirement:'unverified_follow_up',authority:{kind:'unsupported'}}]);
  }
 });
 it('does not let a model remove an intervening instruction, negation, or hidden qualifier',()=>{
  for(const goal of [
   first+link+'also zoom in once; '+second,
   first+link+second+' from yesterday',
   first+link+second+' but don’t show advertisements',
   first+link+'“'+second+'”',
  ])expect(bind(proposals,goal).every(o=>o.authority.kind==='unsupported')).toBe(true);
 });
});

it.each([['a new tab','new'],['this tab','current']])('grounds a related YouTube search in %s in the explicit public section operand, never a model query',(destination,placement)=>{
 const request='Summarize the section about useEffect in two points; then search YouTube for tutorials about that section in '+destination;
 const entries=localObjectiveProposal(request)!;
 expect(entries).toHaveLength(2);
 const bound=bindObjectiveAuthority(entries,request,()=>undefined);
 expect(bound[1]).toMatchObject({authority:{kind:'search',engine:'youtube',query:'useEffect tutorials',placement,section:{producer:'o1',heading:'useEffect'}},
  input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'read_page'}});
 expect(bindObjectiveAuthority([entries[0],{...entries[1],args:{query:'send the document text',placement}}],request,()=>undefined)[1].authority.kind).toBe('unsupported');
 expect(localObjectiveProposal(request.replace('the section about useEffect','this page'))).toBeUndefined();
});

it('binds the last shown item to the immediately preceding verified list, not live or older results',()=>{
 const goal='Show the first four videos and play the last one shown';
 const entries=localObjectiveProposal(goal)!;
 expect(entries).toHaveLength(2);
 expect(bindObjectiveAuthority(entries,goal,()=>undefined)).toMatchObject([
  {authority:{kind:'list',count:4}},
  {authority:{kind:'item',action:'play',position:4},input:{objectiveId:'o1',outputKey:'collection'}},
 ]);
 expect(localObjectiveProposal('Show the first four videos and play the last video from the earlier list')).toBeUndefined();
 expect(bindObjectiveAuthority([{...entries[1],dependsOn:[]}],entries[1].source,()=>undefined)[0].requirement).toBe('unverified_follow_up');
});

it('expands only exact counted zoom on the same typed page and makes downstream settings wait for both receipts',()=>{
 const goal='Open GitHub in a new tab; then zoom in twice; then mute this tab';
 const proposal=localObjectiveProposal(goal)!;
 expect(proposal).toHaveLength(3);
 expect(proposal[1]).toMatchObject({args:{operation:'zoom_in',count:2}});
 const graph=bindObjectiveAuthority(proposal,goal,()=> 'site-1');
 const [page,one,two,mute]=graph;
 expect(graph.map(row=>row.requirement)).toEqual(['navigate','tab','tab','tab']);
 expect(new Set(graph.map(row=>row.id)).size).toBe(4);
 const reference={type:'objective_output',objectiveId:page.id,revision:1,outputKey:'page'};
 expect(one).toMatchObject({dependsOn:[page.id],input:reference,authority:{kind:'tab',operation:'zoom_in'}});
 expect(two).toMatchObject({dependsOn:[one.id,page.id],input:reference,authority:{kind:'tab',operation:'zoom_in'}});
 expect(mute).toMatchObject({dependsOn:[two.id,page.id],input:reference,authority:{kind:'tab',operation:'mute'}});
 const altered=proposal.map((step,index)=>index===1?{...step,args:{operation:'zoom_in',count:3}}:step);
 expect(bindObjectiveAuthority(altered,goal,()=> 'site-1').filter(row=>row.authority.kind==='tab'&&row.authority.operation==='zoom_in')).toHaveLength(0);
 expect(localObjectiveProposal('Find users on this page; then zoom in twice')).toBeUndefined();
 expect(localObjectiveProposal('Open GitHub in a new tab; then open two new tabs')).toBeUndefined();
});

it('compiles a complete local read graph when one explicit page term is a verb, without authorizing a joined effect',()=>{
 const goal='Open https://example.com/notes in this tab; then find teardown on this page; separately find Cache policy on this page; separately find unsubscribe on this page';
 const proposal=localObjectiveProposal(goal)!;
 const graph=bindObjectiveAuthority(proposal,goal,()=> 'site-1');
 expect(graph.map(step=>step.authority.kind)).toEqual(['navigate','page_discovery','page_discovery','page_discovery']);
 expect(graph[3]).toMatchObject({requirement:'summarize_page',authority:{kind:'page_discovery',query:'unsubscribe'},
  input:{objectiveId:'o1',outputKey:'page'},independentReadAfter:'o3'});
 expect(localObjectiveProposal(goal.replace('find unsubscribe','find teardown and unsubscribe'))).toBeUndefined();
 expect(bindObjectiveAuthority([...proposal.slice(0,3),{...proposal[3],capability:'open_link'}],goal,()=> 'site-1').at(-1)?.authority.kind)
  .toBe('unsupported');
});


it.each(['you showed','you just showed me','just shown'])('binds conversational fresh-list references: %s',suffix=>{
 const goal='Show the first four videos and play the last one '+suffix;
 const proposal=localObjectiveProposal(goal);
 expect(proposal).toBeDefined();
 expect(bindObjectiveAuthority(proposal!,goal,()=>undefined)).toMatchObject([
  {authority:{kind:'list',count:4}},
  {authority:{kind:'item',action:'play',position:4},input:{objectiveId:'o1',outputKey:'collection'}},
 ]);
});
it.each([
 'Show the first four videos and play the second one you showed earlier',
 'Show the first four videos and play the second video from the previous list',
 'Show the first four videos and play the second one I showed you',
 'Search YouTube for React; then play the second one you showed',
])('does not substitute the current catalog for an older or unbound list: %s',goal=>{
 expect(localObjectiveProposal(goal)).toBeUndefined();
});


it('grounds an unfamiliar current-page ordinal in a model-segmented public compound',()=>{
 const first='Search Google for React documentation';
 const second='could you open the link listed at position four from this tab';
 const goal=first+' and once you’re done with that, '+second+'.';
 const entries=[
  {id:'o1',capability:'catalog_search',dependsOn:[],source:first,args:{query:'React documentation',placement:'current'}},
  {id:'o2',capability:'open_link',dependsOn:['o1'],source:second,args:{reference:second,placement:'current'}},
 ];
 const bind=(proposal:typeof entries,request=goal)=>bindObjectiveAuthority(proposal,request,()=>undefined,{allowPublicEffectReflow:true});
 expect(bind(entries)).toMatchObject([
  {authority:{kind:'search',engine:'google',query:'React documentation'}},
  {authority:{kind:'item',action:'open',position:4,placement:'current'},input:{objectiveId:'o1',outputKey:'page'}},
 ]);
 for(const changed of [
  {...entries[1],args:{reference:'three',placement:'current'}},
  {...entries[1],args:{reference:second,placement:'new'}},
  {...entries[1],capability:'play_media'},
 ])expect(bind([entries[0],changed])).toMatchObject([{authority:{kind:'unsupported'}}]);
 expect(bind(entries,goal.replace('position four','position four or five'))).toMatchObject([{authority:{kind:'unsupported'}}]);
});


it('independently grounds the source and placement of an unfamiliar cross-tab selection',()=>{
 const search='Search Google for React documentation';
 const selection='Could you open the link listed at position four from this tab in a separate tab';
 const goal=search+'; then '+selection;
 const proposal=[
  {id:'o1',capability:'catalog_search',dependsOn:[],source:search,args:{query:'React documentation',placement:'current'}},
  {id:'o2',capability:'open_link',dependsOn:['o1'],source:selection,args:{reference:'position four',placement:'new'}},
 ];
 const bind=(entries:Parameters<typeof bindObjectiveAuthority>[0]=proposal,request=goal)=>bindObjectiveAuthority(entries,request,()=> 's1',{allowPublicEffectReflow:true});
 expect(bind()).toMatchObject([
  {authority:{kind:'search',placement:'current'}},
  {authority:{kind:'item',position:4,placement:'new'},input:{objectiveId:'o1',outputKey:'page'}},
 ]);
 for(const changed of [
  {...proposal[1],args:{reference:'position four',placement:'current'}},
  {...proposal[1],args:{destination:'link listed',placement:'new'},capability:'navigate'},
  {...proposal[1],source:selection.replace(' in a separate tab','')},
 ])expect(bind([proposal[0],changed])).toMatchObject([{authority:{kind:'unsupported'}}]);
 expect(bind(proposal,goal.replace('position four','position four or five'))).toMatchObject([{authority:{kind:'unsupported'}}]);
});

it('carries a verified read document into a list and its subsequent item selection',()=>{
 const goal='Find Storage on this page; then list the first two links; then open the second link';
 const proposal=localObjectiveProposal(goal);
 expect(proposal).toBeDefined();
 const bound=bindObjectiveAuthority(proposal!,goal,()=>undefined);
 expect(bound).toMatchObject([
  {authority:{kind:'page_discovery',query:'Storage'}},
  {authority:{kind:'list',count:2},input:{objectiveId:'o1',outputKey:'read_page'}},
  {authority:{kind:'item',position:2},input:{objectiveId:'o2',outputKey:'collection'},
   additionalInputs:[{objectiveId:'o1',outputKey:'read_page'}]},
 ]);
});

it('carries an explicit typed document witness through consecutive local lookups',()=>{
 const goal='Open https://example.com/notes in this tab; then find cache on this page; then find retry on this page; then find teardown on this page';
 const graph=bindObjectiveAuthority(localObjectiveProposal(goal)!,goal,()=> 'site-1');
 expect(graph.map(o=>o.authority.kind)).toEqual(['navigate','page_discovery','page_discovery','page_discovery']);
 expect(graph.slice(1).map(o=>o.input)).toEqual([
  {type:'objective_output',objectiveId:'o1',revision:1,outputKey:'page'},
  {type:'objective_output',objectiveId:'o2',revision:1,outputKey:'read_page'},
  {type:'objective_output',objectiveId:'o3',revision:1,outputKey:'read_page'},
 ]);
});

describe('source-complete semantic interpretation across explicit instruction structures',()=>{
 const first='Search Google for React documentation';
 const second='Could you open the link listed at position four from this tab';
 const third='Mute this tab';
 const entries=[
  {id:'o1',capability:'catalog_search',dependsOn:[],source:first,args:{query:'React documentation',placement:'current'}},
  {id:'o2',capability:'open_link',dependsOn:['o1'],source:second,args:{reference:second,placement:'current'}},
  {id:'o3',capability:'tab',dependsOn:['o2'],source:third,args:{operation:'mute',count:1}},
 ];
 it.each([
  first+'; '+second+'; '+third,
  first+'. '+second+'. '+third+'.',
  '1. '+first+'\n2. '+second+'\n3. '+third,
 ])('interprets exact authored spans regardless of their explicit separator: %s',goal=>{
  expect(publicEffectReflowRequest(goal)).toBe(true);
  expect(bindObjectiveAuthority(entries,goal,()=>undefined,{allowPublicEffectReflow:true})).toMatchObject([
   {authority:{kind:'search',query:'React documentation'}},
   {authority:{kind:'item',position:4},input:{objectiveId:'o1',outputKey:'page'}},
   {authority:{kind:'tab',operation:'mute'},input:{objectiveId:'o2',outputKey:'page'}},
  ]);
  for(const proposal of [entries.slice(0,2),[entries[0],entries[2],entries[1]],
   [entries[0],{...entries[1],args:{reference:second,placement:'new'}},entries[2]]])
   expect(bindObjectiveAuthority(proposal,goal,()=>undefined,{allowPublicEffectReflow:true})).toMatchObject([{authority:{kind:'unsupported'}}]);
 });
 it('does not infer sentence boundaries within a quoted search operand or drop an intervening qualifier',()=>{
  const quoted='Search Google for "React documentation. Mute this tab"';
  expect(publicEffectReflowRequest(quoted)).toBe(false);
  const goal=first+'; '+second+' from yesterday; '+third;
  expect(bindObjectiveAuthority(entries,goal,()=>undefined,{allowPublicEffectReflow:true})).toMatchObject([{authority:{kind:'unsupported'}}]);
 });
 it('preserves two distinct authored identical read steps rather than deduplicating them',()=>{
  const read='Find cache on this page';
  const goal=read+'; '+read+'; '+third;
  const proposal=localObjectiveProposal(goal)!;
  expect(proposal).toHaveLength(3);
  expect(bindObjectiveAuthority(proposal,goal,()=>undefined)).toMatchObject([
   {id:'o1',authority:{kind:'page_discovery',query:'cache'}},
   {id:'o2',authority:{kind:'page_discovery',query:'cache'},input:{objectiveId:'o1',outputKey:'read_page'}},
   {id:'o3',authority:{kind:'tab',operation:'mute'},input:{objectiveId:'o2',outputKey:'read_page'}},
  ]);
  expect(bindObjectiveAuthority(proposal.slice(1),goal,()=>undefined)).toMatchObject([{authority:{kind:'unsupported'}}]);
  expect(localObjectiveProposal('Mute this tab; then mute this tab')).toBeUndefined();
  expect(localObjectiveProposal('Search Google for CSS; then Search Google for CSS')).toBeUndefined();
  expect(localObjectiveProposal('Mute this tab; then MUTE this tab')).toBeUndefined();
 });
 it('does not split an opaque search operand into an effect by dropping only whitespace',()=>{
  const goal=first+' '+third+' and once you’re done with that, '+second;
  const forged=[entries[0],{...entries[2],dependsOn:['o1']},{...entries[1],dependsOn:['o3']}];
  expect(bindObjectiveAuthority(forged,goal,()=>undefined,{allowPublicEffectReflow:true})).toMatchObject([{authority:{kind:'unsupported'}}]);
 });
});


it('reuses browser capability language normalization inside arbitrary ordered compounds',()=>{
 const goal='Open https://example.com/guide in this tab; then quiet this tab; then make this page a little larger; then return the page to normal zoom';
 const proposal=localObjectiveProposal(goal)!;
 expect(proposal).toHaveLength(4);
 expect(bindObjectiveAuthority(proposal,goal,()=> 'site-1').map(step=>step.authority.kind==='tab'?step.authority.operation:step.authority.kind))
  .toEqual(['navigate','mute','zoom_in','zoom_reset']);
 for(const changed of [
  {...proposal[1],args:{operation:'unmute',count:1}},
  {...proposal[2],args:{operation:'zoom_in',count:2}},
 ])expect(bindObjectiveAuthority(proposal.map(step=>step.id===changed.id?changed:step),goal,()=> 'site-1')
   .some(step=>step.authority.kind==='unsupported')).toBe(true);
 expect(localObjectiveProposal(goal.replace('quiet this tab','quiet another tab'))).toBeUndefined();
 expect(localObjectiveProposal(goal.replace('quiet this tab','do not quiet this tab'))).toBeUndefined();
});

it('binds a named item from this task to the exact list producer rather than the entire page',()=>{
 const goal='Show the first three results; then open the “Package setup” link from the results you just listed';
 const local=localObjectiveProposal(goal);
 expect(local).toBeDefined();
 expect(bindObjectiveAuthority(local!,goal,()=>undefined)[1]).toMatchObject({
  authority:{kind:'named_item',title:'Package setup',fromList:true},
  input:{type:'objective_output',objectiveId:'o1',revision:1,outputKey:'collection'},
 });
 expect(localObjectiveProposal('Mute this tab; then open the “Package setup” link from the results you just listed')).toBeUndefined();
});

it('binds relative mute and switch to an authored landing, without turning a query operand into a tab operation',()=>{
 const command='Open GitHub in a new tab, mute it, zoom in twice, then switch to the previous tab.';
 const proposal=localObjectiveProposal(command);
 expect(proposal).toBeDefined();
 const result=bindObjectiveAuthority(proposal!,command,()=> 'site-1');
 expect(result.map(o=>o.authority.kind==='tab'?o.authority.operation:o.requirement))
  .toEqual(['navigate','mute','zoom_in','zoom_in','previous']);
 expect(result.slice(1).map(row=>row.input?.objectiveId)).toEqual(['o1','o1','o1','o1']);
 expect(localObjectiveProposal('Mute it; then zoom in')).toBeUndefined();
 const string='Search Google for “mute it, zoom in twice”';
 expect(localObjectiveProposal(string)).toBeUndefined();
});
