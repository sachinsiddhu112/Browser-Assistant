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
}).strict().refine(({items})=>new Set(items.map(i=>i.id)).size===items.length&&new Set(items.map(i=>i.identity)).size===items.length&&
 (items.every(i=>i.position===undefined)||items.every((i,index)=>i.position!==undefined&&
  (index===0||i.position>(items[index-1].position??Infinity)))),{message:'Collection IDs, identities and positions must be stable and unique'});
export const TabEvidence=z.object({tabId:z.number().int().nonnegative(),windowId:z.number().int().nonnegative()}).strict();
export const PageEvidence=TabEvidence.extend({documentId:z.string().min(1).max(100),sourceKey:hash}).strict();
/** A local receipt for one observed submitted turn. Unlike a browser output,
 * it cannot grant an action; it can only gate read-only response verification. */
export const SubmittedTurnEvidence=z.object({
 taskId:uuid,page:PageEvidence,submitObservationId:z.string().min(1).max(200),
 turnKey:uuid,previousUserCount:z.number().int().nonnegative(),
}).strict();
export type SubmittedTurnEvidence=z.infer<typeof SubmittedTurnEvidence>;
export const SubmissionReceipt=SubmittedTurnEvidence.extend({
 actionId:z.number().int().positive(),
 revision:z.number().int().positive(),
}).strict();
export type SubmissionReceipt=z.infer<typeof SubmissionReceipt>;

const reversibleChange={actionId:z.number().int().min(1).max(48).optional(),tabId:z.number().int().nonnegative(),
 documentId:z.string().min(1).max(100),url:z.string().max(1500).startsWith('https:')};
export const ReversibleTabChange=z.discriminatedUnion('property',[
 z.object({...reversibleChange,property:z.literal('muted'),before:z.boolean(),after:z.boolean()}).strict(),
 z.object({...reversibleChange,property:z.literal('zoom'),before:z.number().min(.25).max(5),after:z.number().min(.25).max(5)}).strict(),
]);
export const ReversibleActionReceipt=z.object({
 conversationId:uuid,taskId:uuid,turnId:uuid,index:z.number().int().min(0).max(7),change:ReversibleTabChange,
}).strict();
export type ReversibleActionReceipt=z.infer<typeof ReversibleActionReceipt>;

/** A typed view of existing verified evidence, not a second receipt or a browser handle. */
export const ObjectiveEvidenceView=z.enum(['section','heading','paragraph_evidence','comparison_headings','search_results']);
export type ObjectiveEvidenceView=z.infer<typeof ObjectiveEvidenceView>;
export const ObjectiveOutputReference=z.object({
 type:z.literal('objective_output'),objectiveId,revision:z.number().int().positive(),
 outputKey:z.enum(['collection','tab','page','playback_page','read_page']),evidence:ObjectiveEvidenceView.optional(),
}).strict().refine(ref=>!ref.evidence||(ref.evidence==='search_results'?ref.outputKey==='page':ref.outputKey==='read_page'),
 {message:'The evidence view does not belong to this receipt type'});
export type ObjectiveOutputReference=z.infer<typeof ObjectiveOutputReference>;
export const DerivedSectionQueryInput=z.object({
 type:z.literal('derived_section_query'),
 source:ObjectiveOutputReference.refine(ref=>ref.outputKey==='read_page'&&ref.evidence==='section'),
 destination:z.enum(['youtube','google']),transform:z.enum(['section_heading_tutorials','section_heading']),
 disclosure:z.literal('review_exact_query'),
}).strict().refine(input=>(input.destination==='youtube')===(input.transform==='section_heading_tutorials'),
 {message:'The query transformation must match the authorized search engine'});
export const ObjectiveInput=z.discriminatedUnion('type',[
 z.object({type:z.literal('literal'),value:z.union([z.string().max(1000),z.number().finite(),z.boolean()])}).strict(),
 ObjectiveOutputReference,
 DerivedSectionQueryInput,
 z.object({type:z.literal('context_resource'),resourceId:uuid}).strict(),
]);
export type ObjectiveInput=z.infer<typeof ObjectiveInput>;

const PageReadEvidence=z.object({kind:z.enum(['page_match','exact_heading','paragraphs','bound_paragraphs','extractive_summary','section_summary','page_summary','tab_headings']),count:z.number().int().min(1).max(16),topicKey:hash.optional(),contentKey:hash.optional(),supportKey:hash.optional(),sectionPosition:z.number().int().min(1).max(4).optional()}).strict()
 .refine(read=>(!read.contentKey||read.kind==='section_summary'&&!!read.topicKey)&&
  (!read.supportKey||['section_summary','page_summary','extractive_summary'].includes(read.kind))&&
  (read.sectionPosition===undefined||read.kind==='section_summary'&&!!read.topicKey&&!!read.contentKey),
 {message:'A section fingerprint requires verified section evidence'});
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
