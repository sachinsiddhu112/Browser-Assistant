import {ObjectiveOutputReference,VerifiedObjectiveOutput,type ObjectiveOutputReference as Reference,type VerifiedObjectiveOutput as Output} from '@browser-assistant/shared';
import {resourceOutputKind,acceptsResourceOutput,type BoundObjective} from './objective-authority';

/** Per-run verified output store. No durable references or model-supplied
 * browser handles are accepted. Revision 1 only until graph revision support. */
export class ObjectiveOutputStore{
 private readonly outputs=new Map<string,Output>();
 constructor(private readonly taskId:string,private readonly graph:readonly BoundObjective[]){}
 publish(value:Output,verified:ReadonlySet<string>){
  const output=VerifiedObjectiveOutput.parse(value);
  const producer=this.graph.find(o=>o.id===output.objectiveId);
  if(output.taskId!==this.taskId||output.revision!==1||(!producer||(output.outputKey==='collection'?producer.requirement!=='list_items':resourceOutputKind(producer)!==output.outputKey))||
   !verified.has(output.objectiveId)||this.outputs.has(output.objectiveId))throw Error('Invalid verified objective output');
  this.outputs.set(output.objectiveId,structuredClone(output));
 }
 resolve(consumerId:string,reference:Reference,verified:ReadonlySet<string>){
  const ref=ObjectiveOutputReference.parse(reference);
  const consumer=this.graph.find(o=>o.id===consumerId);
  const producer=this.graph.find(o=>o.id===ref.objectiveId);
  const output=this.outputs.get(ref.objectiveId);
  if(!consumer||!producer||!consumer.dependsOn.includes(ref.objectiveId)||
   (consumer.input!==undefined&&(consumer.input.objectiveId!==ref.objectiveId||consumer.input.revision!==ref.revision||consumer.input.outputKey!==ref.outputKey))||
   (ref.outputKey==='collection'?(consumer.authority.kind!=='item'||producer.requirement!=='list_items'):
    (!acceptsResourceOutput(consumer,ref.outputKey)||resourceOutputKind(producer)!==ref.outputKey))||!verified.has(ref.objectiveId)||!output||
   output.taskId!==this.taskId||output.revision!==ref.revision||output.outputKey!==ref.outputKey)return;
  return structuredClone(output);
 }
}
