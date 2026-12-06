import {describe,expect,it} from 'vitest';
import {bindExtractiveSummary,extractiveSummaryCandidates} from './extractive-summary';
import {bindObjectiveAuthority,exactExcerptFlowRequest,localObjectiveProposal} from './objective-authority';
import {matchesReadOutputCriteria,ObjectiveOutputStore} from './objective-output-store';

const paragraphs=['Prepare the workspace. Check that dependencies are current.', 'Install the package. Preserve the lockfile.'];
const excerpt='Find the “Install” heading and quote the next two paragraphs';
const consumer='summarize those paragraphs in two bullet points';
const compound=excerpt+' and after you finish that, '+consumer;
const wire=[
 {id:'o1',capability:'summarize_page',dependsOn:[],source:excerpt,args:{instruction:excerpt}},
 {id:'o2',capability:'summarize_page',dependsOn:['o1'],source:consumer,args:{instruction:consumer}},
];
const bind=(entries=wire,goal=compound)=>bindObjectiveAuthority(entries,goal,()=>undefined,{allowModelReflow:true});

describe('extractive summary',()=>{
 it('only accepts valid distinct indices, returning unchanged complete sentences in source order',()=>{
  const candidates=extractiveSummaryCandidates(paragraphs);
  expect(candidates).toEqual(['Prepare the workspace.','Check that dependencies are current.','Install the package.','Preserve the lockfile.']);
  expect(bindExtractiveSummary('{"points":[2,0]}',candidates,2)).toEqual(['Prepare the workspace.','Install the package.']);
  for(const value of [{points:[1,1]},{points:[-1,0]},{points:[1,4]},{points:[1.5,0]},{points:['New claim.',2]},{points:[1,2],navigate:true},{points:[1]}])
   expect(bindExtractiveSummary(JSON.stringify(value),candidates,2)).toBeUndefined();
  expect(extractiveSummaryCandidates(['Too long. '.repeat(200)])).toEqual([]);
  expect(extractiveSummaryCandidates(Array(5).fill('Another sentence.'))).toEqual([]);
 });
 it('binds a reusable quote-to-summary edge using exactly the authored spans and count',()=>{
  expect(exactExcerptFlowRequest(compound)).toBe(true);
  expect(localObjectiveProposal(compound)).toBeUndefined();
  const objectives=bind();
  expect(objectives).toMatchObject([
   {authority:{kind:'quoted_section',heading:'Install',count:2}},
   {authority:{kind:'excerpt_summary',heading:'Install',producer:'o1',paragraphCount:2,count:2},
    input:{objectiveId:'o1',outputKey:'read_page',revision:1}},
  ]);
  const deterministic=excerpt+'; then '+consumer;
  const local=localObjectiveProposal(deterministic);
  expect(local).toBeDefined();
  expect(bindObjectiveAuthority(local!,deterministic,()=>undefined)).toEqual(objectives);
  const wrongCount=[wire[0],{...wire[1],args:{instruction:consumer.replace('two','three')}}];
  expect(bind(wrongCount)).toMatchObject([{authority:{kind:'unsupported'}}]);
  expect(bind(wire,compound+' without quoting any sentences')).toMatchObject([{authority:{kind:'unsupported'}}]);
  expect(bind([wire[0],{...wire[1],dependsOn:[]}])).toMatchObject([{authority:{kind:'unsupported'}}]);
 });
 it('also consumes the third objective of a correctly bound heading-to-quote chain',()=>{
  const heading='Find the heading titled “Install” on this page';
  const quote='quote the next two paragraphs under that heading';
  const goal=heading+'; then '+quote+'; then '+consumer;
  const local=localObjectiveProposal(goal);
  expect(local).toBeDefined();
  expect(bindObjectiveAuthority(local!,goal,()=>undefined)).toMatchObject([
   {authority:{kind:'exact_heading'}},
   {authority:{kind:'heading_paragraphs'},input:{objectiveId:'o1',outputKey:'read_page'}},
   {authority:{kind:'excerpt_summary',producer:'o2'},input:{objectiveId:'o2',outputKey:'read_page'}},
  ]);
 });
 it('will not substitute a generic read or unverified evidence for the exact quote producer',()=>{
  const objectives=bind(),taskId=crypto.randomUUID(),store=new ObjectiveOutputStore(taskId,objectives);
  expect(()=>new ObjectiveOutputStore(taskId,[{...objectives[0],authority:{kind:'page_discovery',query:'Install'}},objectives[1]])).toThrow();
  expect(matchesReadOutputCriteria(objectives[0],{kind:'paragraphs',count:2})).toBe(false);
  expect(matchesReadOutputCriteria(objectives[0],{kind:'bound_paragraphs',count:2})).toBe(false);
  expect(matchesReadOutputCriteria(objectives[0],{kind:'bound_paragraphs',count:1,topicKey:'a'.repeat(64)})).toBe(false);
  expect(store.resolve('o2',objectives[1].input!,new Set(['o1']))).toBeUndefined();
 });
});
