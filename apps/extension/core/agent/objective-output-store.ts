import {ObjectiveOutputReference,VerifiedObjectiveOutput,type ObjectiveOutputReference as Reference,type VerifiedObjectiveOutput as Output} from '@browser-assistant/shared';
import {validateObjectiveSpecs} from '../context/contracts';
import {resourceOutputKind,acceptsResourceOutput,objectiveInputs,type BoundObjective} from './objective-authority';

/** Per-run verified output store. No durable references or model-supplied
 * browser handles are accepted. Every output must match its active revision. */
export class ObjectiveOutputStore{
 private readonly outputs=new Map<string,Output>();
 private readonly revisions=new Map<string,number>();
 constructor(private readonly taskId:string,private readonly graph:readonly BoundObjective[]){
  validateObjectiveSpecs(graph);
  for(const objective of graph){
   const declared=new Set<string>();
   for(const input of objectiveInputs(objective)){
    const ref=ObjectiveOutputReference.parse(input),producer=graph.find(item=>item.id===ref.objectiveId);
    const allowed=ref.outputKey==='collection'?objective.authority.kind==='item'&&producer?.requirement==='list_items':
     !!producer&&resourceOutputKind(producer)===ref.outputKey&&acceptsResourceOutput(objective,ref.outputKey);
    if(!allowed||!objective.dependsOn.includes(ref.objectiveId)||!this.revisions.has(ref.objectiveId)||ref.revision!==1||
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
   !this.dependenciesVerified(output.objectiveId,verified)||this.outputs.has(output.objectiveId))throw Error('Invalid verified objective output');
  this.outputs.set(output.objectiveId,structuredClone(output));
 }
 resolve(consumerId:string,reference:Reference,verified:ReadonlySet<string>){
  const ref=ObjectiveOutputReference.parse(reference);
  const consumer=this.graph.find(o=>o.id===consumerId);
  const producer=this.graph.find(o=>o.id===ref.objectiveId);
  const output=this.outputs.get(ref.objectiveId);
  if(!consumer||!producer||!consumer.dependsOn.includes(ref.objectiveId)||
   !objectiveInputs(consumer).some(input=>input.objectiveId===ref.objectiveId&&input.revision===ref.revision&&input.outputKey===ref.outputKey)||
   (ref.outputKey==='collection'?(consumer.authority.kind!=='item'||producer.requirement!=='list_items'):
    (!acceptsResourceOutput(consumer,ref.outputKey)||resourceOutputKind(producer)!==ref.outputKey))||!this.dependenciesVerified(ref.objectiveId,verified)||!output||
   output.taskId!==this.taskId||ref.revision!==this.revisions.get(ref.objectiveId)||output.revision!==ref.revision||output.outputKey!==ref.outputKey)return;
  return structuredClone(output);
 }
}
