import {ChatNote} from './working-chat';
import {Profile,ProfileTarget} from './profile';
import {z} from 'zod';
import {DraftField,FieldTarget,LinkTarget,GuidedDecision} from './guided-contract';
const GuidedBinding=z.object({backgroundProfile:z.literal(true).optional(),documentId:z.string().min(1),url:z.string().url(),expiresAt:z.number().int(),steps:z.number().int().nonnegative(),followed:z.boolean().optional(),goal:z.string().max(1000).optional(),canScrollUp:z.boolean(),canScrollDown:z.boolean(),fields:z.array(FieldTarget).max(16),disclosures:z.array(FieldTarget).max(8).optional(),links:z.array(LinkTarget).max(12),visited:z.array(z.string().url()).max(6).optional(),mode:z.enum(['local','cloud'])}).strict();
const VideoChoice=z.object({id:z.string().regex(/^[\w-]{11}$/),title:z.string().min(1).max(160)});
export const VideoApproval=z.object({sourceUrl:z.string().url(),documentId:z.string().min(1).optional(),expiresAt:z.number().int(),choices:z.array(VideoChoice).min(1).max(4)});
const PlaybackPhase=z.enum(['dispatching','not_dispatched','verified','uncertain']);
const PlaybackEffects=z.object({navigate:PlaybackPhase.optional(),play:PlaybackPhase.optional()}).strict();
export function possiblePlaybackEffect(effects:z.infer<typeof PlaybackEffects>|undefined){
 return Object.values(effects??{}).some(phase=>phase==='dispatching'||phase==='uncertain');
}
export function settlePlaybackEffects(effects:z.infer<typeof PlaybackEffects>|undefined){
 return effects?{
  navigate:effects.navigate==='dispatching'?'uncertain' as const:effects.navigate,
  play:effects.play==='dispatching'?'uncertain' as const:effects.play,
 }:undefined;
}
const Review=z.discriminatedUnion('type',[
 z.object({type:z.literal('profile'),items:z.array(ProfileTarget.extend({value:DraftField.shape.value})).min(1).max(8)}).strict(),
 z.object({type:z.literal('expand'),target:FieldTarget}).strict(),
 z.object({type:z.literal('link'),target:LinkTarget,play:z.literal(true).optional(),continueAfter:z.literal(true).optional(),tab:z.enum(['current','new']).optional()}).strict(),
 z.object({type:z.literal('fill'),items:z.array(FieldTarget.extend({value:DraftField.shape.value})).min(1).max(8)}).strict(),
]);
export const Session=z.object({id:z.string(),windowId:z.number().int().nonnegative().optional(),turnId:z.string().uuid().optional(),followupPage:ChatNote.shape.page,verified:ChatNote.shape.verified,tabId:z.number().int(),command:z.string(),phase:z.enum(['thinking','acting','waiting-confirmation','success','answered','needs-input','error','cancelled']),message:z.string(),verifiedSteps:z.number().int().nonnegative().max(20).optional(),videoApproval:VideoApproval.optional(),playbackEffects:PlaybackEffects.optional(),guided:GuidedBinding.optional(),draft:z.array(DraftField).max(8).optional(),review:Review.optional()});
export type Session=z.infer<typeof Session>;
export const Request=z.discriminatedUnion('type',[
 z.object({type:z.literal('CHAT_GET')}).strict(),
 z.object({type:z.literal('CHAT_BEGIN'),input:z.string().trim().min(1).max(1000)}).strict(),
 z.object({type:z.literal('CHAT_NOTE'),turnId:z.string().uuid(),note:ChatNote,resumes:z.string().uuid().optional()}).strict(),
 z.object({type:z.literal('CHAT_RESET')}).strict(),
 z.object({type:z.literal('GET_STATE')}).strict(),
 z.object({type:z.literal('GET_PROFILE')}).strict(),
 z.object({type:z.literal('SAVE_PROFILE'),profile:Profile}).strict(),
 z.object({type:z.literal('DELETE_PROFILE')}).strict(),
 z.object({type:z.literal('DRAFT_PROFILE'),backgroundProfile:z.literal(true).optional(),expectedTab:z.object({id:z.number().int().nonnegative(),url:z.string().url(),documentId:z.string().min(1).max(128).optional()}).strict().optional()}).strict(),
 z.object({type:z.literal('START'),command:z.string().trim().min(1).max(1000),expectedTab:z.object({id:z.number().int().nonnegative(),url:z.string().url()}).strict().optional()}).strict(),
 z.object({type:z.literal('PLAY_VIDEO'),sessionId:z.string().uuid(),videoId:z.string().regex(/^[\w-]{11}$/)}).strict(),
 z.object({type:z.literal('START_GUIDED'),catalogKey:z.string().regex(/^[a-f0-9]{64}$/).optional(),goal:z.string().trim().min(1).max(1000).optional(),resumePage:ChatNote.shape.page,mode:z.literal('local').default('local'),expectedTab:z.object({id:z.number().int().nonnegative(),url:z.string().url()}).strict().optional()}).strict(),
 z.object({type:z.literal('START_CLOUD'),catalogKey:z.string().regex(/^[a-f0-9]{64}$/).optional(),goal:z.string().trim().min(1).max(1000).optional(),resumePage:ChatNote.shape.page,mode:z.literal('cloud'),expectedTab:z.object({id:z.number().int().nonnegative(),url:z.string().url()}).strict()}).strict(),
 z.object({type:z.literal('RESUME_GUIDED'),sessionId:z.string().uuid()}).strict(),
 z.object({type:z.literal('APPROVE_GUIDED'),sessionId:z.string().uuid(),values:z.array(DraftField.shape.value.nullable()).min(1).max(8).optional()}).strict(),
 z.object({type:z.literal('STEP_GUIDED'),sessionId:z.string().uuid(),decision:GuidedDecision}).strict(),
 z.object({type:z.literal('FAIL_GUIDED'),sessionId:z.string().uuid()}).strict(),
 z.object({type:z.literal('STOP')}).strict(),
 z.object({type:z.literal('COMPANION_DRAFT_TAKE')}).strict(),
 z.object({type:z.literal('SHOW_OVERLAY')}).strict()
]);
export function terminal(s:Session){return ['success','answered','needs-input','error','cancelled'].includes(s.phase)}
export function cancel(s:Session):Session{return terminal(s)?s:{...s,phase:'cancelled',message:possiblePlaybackEffect(s.playbackEffects)?'Stopped by user. The reviewed video action may have run. Check YouTube before trying again.':'Stopped by user',playbackEffects:settlePlaybackEffects(s.playbackEffects),videoApproval:undefined,guided:undefined,draft:undefined,review:undefined}}
export function mockPlan(command:string){return {type:'done' as const,summary:'Mock preview: '+command+' (no browser action performed)'}}
