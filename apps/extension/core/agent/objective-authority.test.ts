import {describe,expect,it} from 'vitest';
import {bindObjectiveAuthority,localObjectiveProposal,namedItemAuthority,possibleCompound,summaryAuthority} from './objective-authority';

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

it('binds an explicit description without inventing a target',()=>{
 expect(namedItemAuthority('Open the article about server rendering on this page')).toEqual({kind:'named_item',title:'server rendering',action:'open',placement:'current',match:'description'});
});

it('binds an explicitly separate read to the same exact producer without relaxing effect order',()=>{
 const command='Open GitHub in this tab; then find first topic on this page; separately find second topic on this page';
 const proposal=localObjectiveProposal(command)!;
 expect(bindObjectiveAuthority(proposal,command,()=> 'site-1')[2]).toMatchObject({independentReadAfter:'o2',dependsOn:['o1'],input:{objectiveId:'o1',outputKey:'page'}});
});
