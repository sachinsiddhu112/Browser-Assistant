import {z} from 'zod';

export const CONVERSATION_VERSION=2;
export const CONVERSATION_PATH='/conversation/v2';
export const MAX_STEPS=50;
export const MAX_EXECUTION_MS=15*60_000;
export const MAX_FRAME_BYTES=2_000_000;
export const MAX_IMAGE_CHARS=1_500_000;
const id=z.string().uuid();
const text=z.string().min(1).max(4000);
const ref=z.string().min(1).max(100);
const objectiveId=z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/);
const objectiveKind=z.enum(['tab','navigation','search','read','media','write','verify']);
const region=z.object({x:z.number().int().min(0).max(10000),y:z.number().int().min(0).max(10000),width:z.number().int().positive().max(4000),height:z.number().int().positive().max(4000)}).strict();
export const conversationTools={
 task_plan:z.object({remaining:z.array(z.string().min(1).max(180)).max(24).optional(),objectives:z.array(z.object({id:objectiveId,label:z.string().min(1).max(180),kind:objectiveKind}).strict()).max(24).optional()}).strict(),
 task_progress:z.object({objective:z.string().min(1).max(180),evidence:z.array(z.string().min(1).max(160)).min(1).max(8),result:z.string().min(1).max(1500),status:z.enum(['completed','blocked'])}).strict(),
 fill_saved_profile:z.object({}).strict(),
 read_page:z.object({}).strict(),
 inspect_links:z.object({snapshot:ref,urls:z.array(z.string().url().max(2000)).min(1).max(8)}).strict(),
 pointer:z.object({snapshot:ref,x:z.number().int().min(0).max(10000),y:z.number().int().min(0).max(10000),purpose:z.enum(['navigate','read','write','media'])}).strict(),
 observe:z.object({}).strict(),
 capture:z.object({region:region.optional()}).strict(),
 tabs:z.object({}).strict(),
 tab_action:z.object({operation:z.enum(['open','activate','mute','unmute','zoom_in','zoom_out','zoom_reset','close']),tab:z.number().int().positive().optional(),background:z.boolean().optional()}).strict(),
 read_section:z.object({heading:z.string().min(1).max(200),offset:z.number().int().min(0).max(100000).optional()}).strict(),
 media:z.object({operation:z.enum(['inspect','play','pause'])}).strict(),
 video_results:z.object({}).strict(),
 youtube_latest:z.object({channel:z.string().min(1).max(120)}).strict(),
 search:z.object({provider:z.enum(['google','youtube','github']),query:z.string().min(1).max(180),placement:z.enum(['current','new','background'])}).strict(),
 list_items:z.object({count:z.number().int().min(1).max(24),group:z.string().max(100).optional()}).strict(),
 open_item:z.object({collection:ref,position:z.number().int().min(1).max(100000),placement:z.enum(['current','new','background']).optional()}).strict(),
 next_catalog_page:z.object({}).strict(),
 rank_catalog:z.object({metric:z.enum(['lowest_price','highest_price','highest_stars'])}).strict(),
 repositories:z.object({pairOnly:z.boolean().optional()}).strict(),
 draft_prompt:z.object({text}).strict(),
 submit_prompt:z.object({}).strict(),
 verify_response:z.object({}).strict(),
 undo_tab_change:z.object({scope:z.enum(['last','mute','zoom','turn']).optional()}).strict(),
 return_to_previous:z.object({}).strict(),
 select_tab:z.object({tab:z.number().int().positive()}).strict(),
 navigate:z.object({url:z.string().url().max(2000),newTab:z.boolean().optional(),background:z.boolean().optional()}).strict(),
 click:z.object({ref,snapshot:ref,purpose:z.enum(['navigate','read','write','media']).optional()}).strict(),
 type:z.object({ref,snapshot:ref,text}).strict(),
 scroll:z.object({direction:z.enum(['up','down']),pixels:z.number().int().min(1).max(2000).optional(),x:z.number().int().min(0).max(10000).optional(),y:z.number().int().min(0).max(10000).optional()}).strict(),
 press:z.object({key:z.enum(['Enter','Escape','Tab','ArrowDown','ArrowUp','PageUp','PageDown','Home','End'])}).strict(),
} as const;
export const toolNames=z.enum(Object.keys(conversationTools) as [keyof typeof conversationTools,...(keyof typeof conversationTools)[]]);
export type ToolName=z.infer<typeof toolNames>;
export const toolCall=z.object({id:z.string().min(1).max(160),name:toolNames,args:z.unknown(),objectiveIds:z.array(objectiveId).max(8).optional()}).strict();
export type ToolCall=z.infer<typeof toolCall>;
export const observation=z.object({
 text:z.string().max(36_000),
 private:z.literal(true).optional(),
 image:z.string().max(MAX_IMAGE_CHARS).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/).optional(),
}).strict();
export type Observation=z.infer<typeof observation>;
export const toolResult=z.object({id:z.string().min(1).max(160),status:z.enum(['ok','blocked','stale','uncertain','error']),observation,effect:z.enum(['routine','reviewed']).optional(),reconciled:z.string().min(1).max(160).optional()}).strict();
export type ToolResult=z.infer<typeof toolResult>;
export const clientEvent=z.discriminatedUnion('type',[
 z.object({type:z.literal('auth'),version:z.literal(CONVERSATION_VERSION),token:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict(),
 z.object({type:z.literal('turn'),id,text,context:observation.optional(),mode:z.literal('private_read').optional()}).strict(),
 z.object({type:z.literal('result'),id,result:toolResult}).strict(),
 z.object({type:z.literal('cancel'),id}).strict(),
 z.object({type:z.literal('reset')}).strict(),
 z.object({type:z.literal('ping')}).strict(),
]);
export type ClientEvent=z.infer<typeof clientEvent>;
export const serverEvent=z.discriminatedUnion('type',[
 z.object({type:z.literal('ready'),version:z.literal(CONVERSATION_VERSION)}).strict(),
 z.object({type:z.literal('segment'),id}).strict(),
 z.object({type:z.literal('partial'),id,reason:z.enum(['TASK_LIMIT_REACHED','ACCOUNT_RATE_LIMITED','DAILY_QUOTA_EXHAUSTED','GLOBAL_LIMIT_REACHED','DUPLICATE_REQUEST','PROVIDER_UNAVAILABLE','PROVIDER_TIMEOUT','PROVIDER_RATE_LIMITED','PROVIDER_INVALID_RESPONSE','UNFINISHED_OBJECTIVES','EXECUTION_TIMEOUT','CONNECTION_INTERRUPTED']),calls:z.number().int().min(0).max(MAX_STEPS),resetAt:z.string().max(80).optional(),summary:z.string().max(20000).optional()}).strict(),
 z.object({type:z.literal('delta'),id,text:z.string().max(64000)}).strict(),
 z.object({type:z.literal('tool'),id,call:toolCall}).strict(),
 z.object({type:z.literal('done'),id,text:z.string().max(64000),completedPlan:z.literal(true).optional()}).strict(),
 z.object({type:z.literal('error'),id:id.optional(),message:z.string().max(500)}).strict(),
 z.object({type:z.literal('cancelled'),id}).strict(),
 z.object({type:z.literal('pong')}).strict(),
 z.object({type:z.literal('reset')}).strict(),
]);
export type ServerEvent=z.infer<typeof serverEvent>;
export const TOOL_DESCRIPTIONS:Record<ToolName,string>={
 task_plan:'For a complex task record stable objectives with id, label and kind once. Tag subsequent successful browser tools with objectiveIds; the engine tracks verified evidence automatically. Add only genuinely new item objectives, never duplicate or rephrase existing ones.',
 fill_saved_profile:'Fill saved contact details in the selected form with exact local user review. Values stay on-device; does not submit.',
 read_page:'Read rendered page text, headings and exact observed HTTPS links (including below fold). Returns snapshot ID. Prefer once per page for broad research.',
 inspect_links:'Inspect up to eight exact links from read_page in an inactive temporary task tab, read each independently, preserve source and return per-link text and status. Select only links relevant to user goal. Never guess URLs.',
 pointer:'Fallback for a visible control not represented in DOM. Use the latest full screenshot snapshot and CSS viewport coordinates, state purpose. Coordinates are revalidated before browser-native input. Write or ambiguous effects require review.',
 task_progress:'Optional manual reconciliation using actual tool result IDs when automatic evidence is insufficient. Never call merely to restate a completed objective.',
 observe:'Read the current task tab: fresh visible DOM, stable element references, and page state.',
 capture:'Capture a fresh screenshot of the current task tab (optional region in viewport CSS pixels), if the user has enabled vision.',
 tabs:'List accessible tabs in the current window, with tab numbers. Does not activate them.',
 tab_action:'Perform a user-authorized browser tab operation: open a blank tab, activate, mute, unmute, zoom in or out one step, reset zoom, or close the selected tab. Optional tab number chooses an observed tab; open can be background.',
 read_section:'Read a bounded excerpt of the selected page section by its exact observed heading; offset supports longer sections.',
 media:'Inspect playback, or perform explicitly requested play/pause on the single identified visible media player. Verify actual playback progression.',
 video_results:'Read ranked YouTube search result cards, with observed channel identity and exact video URLs.',
 youtube_latest:'On the verified requested YouTube channel Videos page, read the latest upload from verified Latest ordering and return a bound collection for open_item. Never use recommendations or guess the latest upload.',
 search:'Search Google, YouTube, or public GitHub repositories for the exact user query in the requested current, new active or background tab. Explicitly requested searches run without additional review.',
 list_items:'Read ordered Google organic results, YouTube video results, or a single rendered content collection. Preserve rank gaps; returns a collection ID and item ranks. For virtualized lists scroll and re-observe boundedly.',
 open_item:'Open the exact item in a previously observed collection and rank. Revalidates exact identity in the same document; retains the displayed item if results reordered. Ranked winners/latest still require rank verification. Defaults to current tab.',
 next_catalog_page:'Inspect and open the exact next page of a unique public catalog; verify its reciprocal Previous link and distinct items. Do not guess a pagination URL.',
 rank_catalog:'Compare exact visible prices or star counts in a stable rendered catalog; ties and missing evidence are not a unique winner.',
 repositories:'Compare the three highest exact star counts and descriptions on an observed public GitHub repository search page (or a pair when requested). Returns a ranked collection.',
 draft_prompt:'Enter a reviewed prompt into a unique empty supported AI-site composer. Do not submit yet.',
 submit_prompt:'Review and send the exact previously verified prompt once. Then verify_response reads independent generation evidence; never repeat a send with unknown outcome.',
 verify_response:'Read-only verification of a fresh response associated with the exact prior prompt. Never sends or edits anything.',
 undo_tab_change:'Restore exact verified previous mute or zoom values after review. Scope last undoes one change, mute or zoom selects that property, turn undoes all reversible changes from the most recent change turn.',
 return_to_previous:'Return to the last verified public navigation source in this conversation.',
 select_tab:'Choose a task tab by its number; does not bring it to the foreground.',
 navigate:'Open a specific HTTPS URL in the task tab or a new tab (background only when requested). Explicit navigation is authorized within the user objective; otherwise review.',
 click:'Click a visible DOM element using its ref and snapshot from a fresh observation. Requires review for consequential or out-of-scope actions.',
 type:'Replace the text of an editable field using its ref and snapshot. Requires review for consequential or out-of-scope actions.',
 scroll:'Scroll the task tab viewport.',
 press:'Press one supported key on the focused element with native browser input. Search submission, navigation and scrolling do not require review; sending and other consequential effects do.',
};

// Panel utilities can only open the page launcher or take an unsubmitted draft.
// All browser-task execution is exclusively through the conversation protocol.
export const PanelUtilityRequest=z.discriminatedUnion('type',[
 z.object({type:z.literal('COMPANION_DRAFT_TAKE'),windowId:z.number().int().nonnegative()}).strict(),
 z.object({type:z.literal('SHOW_OVERLAY'),windowId:z.number().int().nonnegative()}).strict(),
]);
export type PanelUtilityRequest=z.infer<typeof PanelUtilityRequest>;
