import {ObjectiveOutputReference,VerifiedObjectiveOutput,type ObjectiveEvidenceView,type ObjectiveOutputReference as Reference,type VerifiedObjectiveOutput as Output} from '@browser-assistant/shared';
import {validateObjectiveSpecs} from '../context/contracts';
import {resourceOutputKind,acceptsObjectiveOutput,objectiveEvidenceView,objectiveInputs,relatedSectionProducers,type BoundObjective} from './objective-authority';

type Read = Extract<Output,{outputKey:'read_page'}>['read'];
type Page = Extract<Output,{outputKey:'read_page'}>['page'];
export type ObjectiveResourceRole='active'|'inactive_source'|'independent_read';
export type ScheduledInput={output:Output;role:ObjectiveResourceRole};


/** These reads are explicitly bound to the original document, unlike a
 * reviewed section lookup which may navigate to a verified internal link. */
export function requiresSameReadSource(producer:BoundObjective):boolean{
 return ['page_discovery','heading_paragraphs','excerpt_summary'].includes(producer.authority.kind);
}
export function sameReadSource(a:Page,b:Page):boolean{
 return a.tabId===b.tabId&&a.windowId===b.windowId&&a.documentId===b.documentId&&a.sourceKey===b.sourceKey;
}

/** A page opened in an explicitly allocated tab must inherit that tab's
 * identity even if the landing document has changed. */
export function matchesAllocatedTab(page:Page,inputs:readonly Output[]):boolean{
 return inputs.every(source=>source.outputKey!=='tab'||
  source.tab.tabId===page.tabId&&source.tab.windowId===page.windowId);
}

/** A page-bound read is not interchangeable with another read on that page.
 * Require the verified evidence class and quantity of the producing objective. */
export function matchesReadOutputCriteria(producer:BoundObjective,read:Read):boolean{
 const authority=producer.authority;
 if(authority.kind==='exact_heading')return read.kind==='exact_heading'&&read.count===1&&!!read.topicKey;
 if(authority.kind==='heading_paragraphs'||authority.kind==='quoted_section')
  return read.kind==='bound_paragraphs'&&read.count===authority.count&&!!read.topicKey;
 if(authority.kind==='excerpt_summary')return read.kind==='extractive_summary'&&read.count===authority.count&&!read.topicKey;
 if(authority.kind==='page_discovery')return read.kind==='page_match'&&!read.topicKey;
 if(authority.kind==='tab_headings')return read.kind==='tab_headings'&&read.count<=8&&!read.topicKey;
 if(authority.kind!=='summary'||authority.count!==undefined&&read.count!==authority.count)return false;
 if(authority.paragraphsOnly)return read.kind==='paragraphs'&&!read.topicKey;
 if(authority.heading||authority.sectionPosition!==undefined)
  return read.kind==='section_summary'&&(read.sectionPosition!==undefined?read.sectionPosition===authority.sectionPosition:
   !read.topicKey||!!authority.heading);
 return read.kind==='page_summary'&&!read.topicKey;
}

function matchesEvidenceView(output:Output,view:ObjectiveEvidenceView|undefined){
 if(!view)return true;
 if(view==='search_results')return output.outputKey==='page'; // producer authority is checked separately
 if(output.outputKey!=='read_page')return false;
 const read=output.read;
 switch(view){
  case 'section':return read.kind==='section_summary'&&!!read.topicKey&&!!read.contentKey;
  case 'heading':return read.kind==='exact_heading'&&!!read.topicKey;
  case 'paragraph_evidence':return read.kind==='bound_paragraphs'&&!!read.topicKey;
  case 'comparison_headings':return read.kind==='tab_headings';
 }
}

/** Per-run verified output store. No durable references or model-supplied
 * browser handles are accepted. Every output must match its active revision. */
export class ObjectiveOutputStore{
 private readonly outputs=new Map<string,Output>();
 private readonly revisions=new Map<string,number>();
 private readonly seenActions=new Set<number>();
 private readonly graph:readonly BoundObjective[];
 constructor(private readonly taskId:string,objectives:readonly BoundObjective[]){
  // The validated snapshot, not the caller’s mutable plan, owns authority.
  const graph=this.graph=structuredClone(objectives);
  validateObjectiveSpecs(graph);
  for(const [index,objective] of graph.entries()){
   const declared=new Set<string>();
   const headingComparison=objective.authority.kind==='heading_comparison';
   const paragraphs=objective.authority.kind==='heading_paragraphs'?objective.authority:undefined;
   const extraction=objective.authority.kind==='excerpt_summary'?objective.authority:undefined;
   const section=objective.authority.kind==='search'?objective.authority.section:undefined;
   const refs=objectiveInputs(objective);
   if(section&&objective.authority.kind==='search'){
    const expected=relatedSectionProducers(graph.slice(0,index),objective.authority.placement);
    const path=expected&&[...expected.path,objective];
    if(!expected||!path||expected.source.id!==section.producer||expected.heading!==section.heading||expected.position!==section.position||
       expected.target?.id!==section.targetTabProducer||
       path.some((step,at)=>at>0&&!step.dependsOn.includes(path[at-1].id))||
       refs.length!==(section.targetTabProducer?2:1)||
       !refs.some(ref=>ref.outputKey==='read_page'&&ref.objectiveId===section.producer)||
       section.targetTabProducer&&!refs.some(ref=>ref.outputKey==='tab'&&ref.objectiveId===section.targetTabProducer))
     throw Error('A related search requires its exact section and destination receipts along the ordered path');
   }
   if((paragraphs||extraction)&&(objectiveInputs(objective).length!==1||objective.dependsOn.length!==1))
    throw Error('A dependent read requires one exact source receipt');
   if(headingComparison&&(objectiveInputs(objective).length!==2||objective.dependsOn.length!==2))
    throw Error('A heading comparison requires two explicit read inputs');
   for(const input of objectiveInputs(objective)){
    const ref=ObjectiveOutputReference.parse(input),producer=graph.find(item=>item.id===ref.objectiveId);
    const allowed=!!producer&&acceptsObjectiveOutput(producer,objective,ref.outputKey)&&
     (!ref.evidence||ref.evidence===objectiveEvidenceView(producer,objective,ref.outputKey));
    const matchesSectionSource=!section||ref.outputKey!=='read_page'||section.producer===ref.objectiveId&&
     producer?.authority.kind==='summary'&&!producer.authority.paragraphsOnly&&producer.authority.heading===section.heading&&
     (section.position===undefined||producer.authority.sectionPosition===section.position);
    const matchesHeading=!paragraphs||ref.outputKey==='read_page'&&paragraphs.producer===ref.objectiveId&&
     producer?.authority.kind==='exact_heading'&&producer.authority.heading===paragraphs.heading;
    const matchesExcerpt=!extraction||ref.outputKey==='read_page'&&extraction.producer===ref.objectiveId&&
     (producer?.authority.kind==='quoted_section'||producer?.authority.kind==='heading_paragraphs')&&
     producer.authority.heading===extraction.heading&&producer.authority.count===extraction.paragraphCount;
    if(!allowed||!matchesSectionSource||!matchesHeading||!matchesExcerpt||headingComparison!==(producer?.authority.kind==='tab_headings')||
     !objective.dependsOn.includes(ref.objectiveId)||!this.revisions.has(ref.objectiveId)||ref.revision!==1||
     declared.has(ref.objectiveId+':'+ref.outputKey))throw Error('Invalid declared objective input');
    declared.add(ref.objectiveId+':'+ref.outputKey);
   }
   this.revisions.set(objective.id,1);
  }
 }
 /** Invalidate the corrected producer and every transitive dependent. The
  * caller must independently rebind revised inputs and verify new receipts. */
 invalidate(objectiveId:string,nextRevision:number){
  const current=this.revisions.get(objectiveId);
  if(current===undefined||!Number.isSafeInteger(nextRevision)||nextRevision!==current+1)throw Error('Invalid objective revision');
  const affected=new Set([objectiveId]);
  let changed=true;
  while(changed){changed=false;for(const objective of this.graph){
   if(!affected.has(objective.id)&&objective.dependsOn.some(id=>affected.has(id))){affected.add(objective.id);changed=true}
  }}
  for(const id of affected){this.outputs.delete(id);this.revisions.set(id,(this.revisions.get(id)??1)+1)}
  return [...affected];
 }
 private dependenciesVerified(id:string,verified:ReadonlySet<string>,seen=new Set<string>()):boolean{
  if(seen.has(id))return false;
  const objective=this.graph.find(o=>o.id===id);
  if(!objective||!verified.has(id))return false;
  const path=new Set(seen).add(id);
  return objective.dependsOn.every(dep=>this.dependenciesVerified(dep,verified,path));
 }
 publish(value:Output,verified:ReadonlySet<string>){
  const output=VerifiedObjectiveOutput.parse(value);
  const producer=this.graph.find(o=>o.id===output.objectiveId);
  if(output.taskId!==this.taskId||output.revision!==this.revisions.get(output.objectiveId)||(!producer||(output.outputKey==='collection'?producer.requirement!=='list_items':resourceOutputKind(producer)!==output.outputKey))||
   output.outputKey==='read_page'&&!matchesReadOutputCriteria(producer,output.read)||
   !this.dependenciesVerified(output.objectiveId,verified)||this.outputs.has(output.objectiveId)||this.seenActions.has(output.actionId))throw Error('Invalid verified objective output');
  const rebound=output.revision>1&&(output.outputKey==='read_page'||output.outputKey==='collection')?
   this.rebindReadInputs(producer.id,verified):undefined;
  const resolveSource=(reference:Reference)=>this.resolve(producer.id,reference,verified)??rebound?.find(({reference:local})=>
   local.objectiveId===reference.objectiveId&&local.outputKey===reference.outputKey&&local.evidence===reference.evidence)?.receipt;
  if(output.outputKey==='page'){
   for(const ref of objectiveInputs(producer)){
    if(ref.outputKey!=='tab')continue;
    const source=resolveSource(ref);
    if(!source||source.outputKey!=='tab'||!matchesAllocatedTab(output.page,[source]))
     throw Error('Invalid verified allocated tab source');
   }
  }
  if(output.outputKey==='read_page'&&requiresSameReadSource(producer)){
   for(const ref of objectiveInputs(producer)){
    if(ref.outputKey!=='page'&&ref.outputKey!=='playback_page'&&ref.outputKey!=='read_page')continue;
    const source=resolveSource(ref);
    if(!source||source.outputKey==='tab'||source.outputKey==='collection'||
     !sameReadSource(source.page,output.page))
     throw Error('Invalid verified read source');
   }
  }
  if(output.outputKey==='collection'){
   if(producer.authority.kind!=='list'||output.collection.items.length!==producer.authority.count)
    throw Error('Invalid verified collection quantity');
   for(const ref of objectiveInputs(producer)){
    if(ref.outputKey!=='page'&&ref.outputKey!=='playback_page'&&ref.outputKey!=='read_page')continue;
    const source=resolveSource(ref);
    if(!source||source.outputKey==='tab'||source.outputKey==='collection'||
     source.page.tabId!==output.collection.tabId||source.page.documentId!==output.collection.documentId||
     source.page.sourceKey!==output.collection.sourceKey)throw Error('Invalid verified collection source');
   }
  }
  this.outputs.set(output.objectiveId,structuredClone(output));this.seenActions.add(output.actionId);
 }
 revision(id:string){return this.revisions.get(id)}
 /** Rebuild the complete input set for an explicitly resumed read. The
  * original declaration still supplies the producer and receipt kind.
  * A revised reference is local to the resumed read and is never accepted
  * by ordinary graph resolution or by a browser effect. */
 rebindReadInputs(consumerId:string,verified:ReadonlySet<string>){
  const consumer=this.graph.find(step=>step.id===consumerId);
  if(!consumer||(this.revision(consumerId)??1)<=1||
     !(consumer.requirement==='list_items'&&consumer.authority.kind==='list'||
       consumer.requirement==='summarize_page'&&['summary','page_discovery','heading_paragraphs','excerpt_summary','heading_comparison'].includes(consumer.authority.kind)))return;
  if(!consumer.dependsOn.every(id=>this.dependenciesVerified(id,verified)))return;
  const inputs: Array<{reference:Reference;receipt:Output}>=[];
  let revised=false;
  for(const declared of objectiveInputs(consumer)){
   const current=this.revision(declared.objectiveId),receipt=this.outputs.get(declared.objectiveId);
   const producer=this.graph.find(step=>step.id===declared.objectiveId);
   if(!producer||!receipt||current===undefined||receipt.revision!==current||
      receipt.outputKey!==declared.outputKey||!acceptsObjectiveOutput(producer,consumer,receipt.outputKey)||
      !matchesEvidenceView(receipt,declared.evidence))return;
   if(current!==declared.revision)revised=true;
   inputs.push({reference:{...declared,revision:current},receipt:structuredClone(receipt)});
  }
  return revised?inputs:undefined;
 }
 rebindCorrectedRead(consumerId:string,original:Reference,verified:ReadonlySet<string>){
  const ref=ObjectiveOutputReference.parse(original);
  if(ref.outputKey!=='page'||ref.revision!==1)return;
  const consumer=this.graph.find(step=>step.id===consumerId);
  if(!consumer||objectiveInputs(consumer).length!==1||!objectiveInputs(consumer).some(input=>
   input.objectiveId===ref.objectiveId&&input.revision===ref.revision&&input.outputKey===ref.outputKey&&input.evidence===ref.evidence))return;
  const resolved=this.rebindReadInputs(consumerId,verified)?.[0];
  if(resolved?.receipt.outputKey==='page')return {reference:resolved.reference,receipt:resolved.receipt};
 }
 resolveInputs(consumerId:string,verified:ReadonlySet<string>):Output[]|undefined{
  const consumer=this.graph.find(step=>step.id===consumerId);
  if(!consumer)return;
  const resolved:Output[]=[];
  for(const ref of objectiveInputs(consumer)){
   const output=this.resolve(consumerId,ref,verified);
   if(!output)return;
   resolved.push(output);
  }
  return resolved;
 }
 scheduleInputs(consumerId:string,verified:ReadonlySet<string>):ScheduledInput[]|undefined{
  const consumer=this.graph.find(step=>step.id===consumerId);
  const inputs=this.resolveInputs(consumerId,verified);
  if(!consumer||!inputs)return;
  const authority=consumer.authority;
  if(authority.kind==='heading_comparison'){
   const pages=inputs.flatMap(output=>output.outputKey==='read_page'?[output.page]:[]);
   if(pages.length!==2||pages[0].windowId!==pages[1].windowId||pages[0].tabId===pages[1].tabId)return;
   return inputs.map(output=>({output,role:'independent_read'}));
  }
  if(authority.kind==='tab'&&authority.originalResource){
   const [output]=inputs;
   if(inputs.length!==1||output?.outputKey!=='page')return;
   return [{output,role:'inactive_source'}];
  }
  const section=authority.kind==='search'?authority.section:undefined;
  const isolated=section?.targetTabProducer;
  const source=isolated&&inputs.find(output=>output.objectiveId===section.producer);
  const target=isolated&&inputs.find(output=>output.objectiveId===isolated);
  if(isolated&&(!source||source.outputKey!=='read_page'||!target||target.outputKey!=='tab'||
   source.page.windowId!==target.tab.windowId||source.page.tabId===target.tab.tabId))return;
  const schedule:ScheduledInput[]=inputs.map(output=>({output,role:source===output?'inactive_source':'active'}));
  const active=schedule.filter(row=>row.role==='active').map(({output})=>output.outputKey==='collection'?output.collection:
   output.outputKey==='tab'?output.tab:output.page);
  if(active.some(resource=>resource.tabId!==active[0].tabId))return;
  const windows=active.flatMap(resource=>'windowId' in resource?[resource.windowId]:[]);
  if(windows.some(window=>window!==windows[0]))return;
  const documents=active.filter(resource=>'documentId' in resource);
  if(documents.some(resource=>resource.documentId!==documents[0].documentId||resource.sourceKey!==documents[0].sourceKey))return;
  return schedule;
 }
 resolve(consumerId:string,reference:Reference,verified:ReadonlySet<string>){
  const ref=ObjectiveOutputReference.parse(reference);
  const consumer=this.graph.find(o=>o.id===consumerId);
  const producer=this.graph.find(o=>o.id===ref.objectiveId);
  const output=this.outputs.get(ref.objectiveId);
  if(!consumer||!producer||!consumer.dependsOn.includes(ref.objectiveId)||
   !objectiveInputs(consumer).some(input=>input.objectiveId===ref.objectiveId&&input.revision===ref.revision&&input.outputKey===ref.outputKey&&input.evidence===ref.evidence)||
   !acceptsObjectiveOutput(producer,consumer,ref.outputKey)||!this.dependenciesVerified(ref.objectiveId,verified)||!output||
   output.taskId!==this.taskId||ref.revision!==this.revisions.get(ref.objectiveId)||output.revision!==ref.revision||output.outputKey!==ref.outputKey||!matchesEvidenceView(output,ref.evidence))return;
  return structuredClone(output);
 }
}
