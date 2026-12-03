import {z} from 'zod';

const objectiveId=z.string().regex(/^o[1-9]\d?$/);
const uuid=z.string().uuid();
const hash=z.string().regex(/^[0-9a-f]{64}$/);
/** Local-only ordered collection evidence. No title, URL or page text. */
export const CollectionEvidence=z.object({
 id:uuid,kind:z.enum(['search_results','video_results','visible_items']),
 tabId:z.number().int().nonnegative(),documentId:z.string().min(1).max(100),
 sourceKey:hash,createdAt:z.number().int().nonnegative(),
 items:z.array(z.object({id:uuid,identity:hash,position:z.number().int().min(1).max(99).optional()}).strict()).min(1).max(12),
}).strict().refine(({items})=>new Set(items.map(i=>i.id)).size===items.length&&
 (items.every(i=>i.position===undefined)||items.every((i,index)=>i.position!==undefined&&
  (index===0||i.position>(items[index-1].position??Infinity)))),{message:'Collection positions must be stable and unique'});
export const TabEvidence=z.object({tabId:z.number().int().nonnegative(),windowId:z.number().int().nonnegative()}).strict();
export const PageEvidence=TabEvidence.extend({documentId:z.string().min(1).max(100),sourceKey:hash}).strict();
export const ObjectiveOutputReference=z.object({type:z.literal('objective_output'),objectiveId,revision:z.number().int().positive(),outputKey:z.enum(['collection','tab','page','playback_page','read_page'])}).strict();
export type ObjectiveOutputReference=z.infer<typeof ObjectiveOutputReference>;
const PageReadEvidence=z.object({kind:z.enum(['page_match','paragraphs','section_summary','page_summary']),count:z.number().int().min(1).max(16)}).strict();
const base=z.object({taskId:uuid,objectiveId,revision:z.number().int().positive(),actionId:z.number().int().positive(),
 observationId:z.string().min(1).max(200)});
export const BrowserResourceOutput=z.discriminatedUnion('outputKey',[
 z.object({outputKey:z.literal('tab'),tab:TabEvidence}).strict(),
 z.object({outputKey:z.literal('page'),page:PageEvidence}).strict(),
 z.object({outputKey:z.literal('playback_page'),page:PageEvidence}).strict(),
 z.object({outputKey:z.literal('read_page'),page:PageEvidence,read:PageReadEvidence}).strict(),
]);
export type BrowserResourceOutput=z.infer<typeof BrowserResourceOutput>;
export const VerifiedObjectiveOutput=z.discriminatedUnion('outputKey',[
 base.extend({outputKey:z.literal('collection'),collection:CollectionEvidence}).strict(),
 base.extend({outputKey:z.literal('tab'),tab:TabEvidence}).strict(),
 base.extend({outputKey:z.literal('page'),page:PageEvidence}).strict(),
 base.extend({outputKey:z.literal('playback_page'),page:PageEvidence}).strict(),
 base.extend({outputKey:z.literal('read_page'),page:PageEvidence,read:PageReadEvidence}).strict(),
]);
export type VerifiedObjectiveOutput=z.infer<typeof VerifiedObjectiveOutput>;
