import {z} from 'zod';

/** Locally resolved routing metadata, not permission to execute a capability.
 * The original command and validated capability-specific arguments remain
 * authoritative. No page contents or browser handles are part of this shape. */
export const TurnIntentKind=z.enum(['new_task','continue_task','clarification_answer','correct_task','undo_action',
 'reference_previous_item','reference_previous_page','question_about_previous_work']);
export type TurnIntentKind=z.infer<typeof TurnIntentKind>;
export const IntentReference=z.discriminatedUnion('scope',[
 z.object({scope:z.literal('none')}).strict(),
 z.object({scope:z.literal('current_page')}).strict(),
 z.object({scope:z.literal('historical_collection')}).strict(),
 z.object({scope:z.literal('previous_resource')}).strict(),
 z.object({scope:z.literal('task_output')}).strict(),
 z.object({scope:z.literal('user_presented')}).strict(),
 z.object({scope:z.literal('unresolved')}).strict(),
]);
export const StructuredTurnIntent=z.object({
 version:z.literal(1),relationship:TurnIntentKind,reference:IntentReference,
}).strict().refine(v=>v.reference.scope!=='task_output'||v.relationship==='new_task',
 {message:'A fresh task output cannot be imported as historical authority'});
export type StructuredTurnIntent=z.infer<typeof StructuredTurnIntent>;

/** A narrowly supported semantic fallback for one item on the current document.
 * Evidence is copied verbatim from the original command. This proposal contains
 * no browser resource identity, permission, execution arguments or selector.
 * The browser runtime must independently authorize every field. */
export const CurrentOrdinalInterpretation=z.object({
 version:z.literal(1),
 relationship:z.literal('new_task'),
 scope:z.literal('current_page'),
 quantity:z.literal(1),
 placement:z.literal('current'),
 capability:z.enum(['open_link','play_media']),
 reference:z.object({kind:z.literal('ordinal'),position:z.number().int().min(1).max(12)}).strict(),
 evidence:z.object({
  action:z.string().min(1).max(20),
  rank:z.string().min(1).max(24),
  target:z.string().min(1).max(20),
  scope:z.string().min(1).max(48),
 }).strict(),
}).strict();
export type CurrentOrdinalInterpretation=z.infer<typeof CurrentOrdinalInterpretation>;
