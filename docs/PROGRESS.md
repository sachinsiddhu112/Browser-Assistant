# Browser Assistant status

## Multimodal conversational agent — sole interaction mode

A versioned WebSocket conversation lane now connects a side-panel chat to a streaming native-tool Responses API loop through the MV3 background worker. It includes persistent website/vision opt-in, selected-tab DOM identity, on-demand CDP screenshot and accessibility capture, reviewed browser effects, bounded stale-target recovery, and local streamed-response speech. The side panel now opens the conversation directly; the Classic command path, background dispatcher and old HTTP planner route are retired. Local speech setup remains in chat. Old installed clients need coordinated upgrade, and protected/private and specialized legacy capabilities not yet ported remain unavailable. Do not ship until Chromium and staging-provider acceptance gates pass. See [implementation, limitations and test register](CONVERSATIONAL-AGENT.md).

### v0.11.1 — Side-panel connection recovery

The signed-in side panel sends a local port heartbeat every 15 seconds even before the first turn, including while configuring website access. This prevents idle MV3 worker termination when the panel is mounted. An interrupted empty conversation reconnects automatically; a conversation with previous submitted turns offers an explicit Reconnect control and requires a new chat or the existing verified read recovery before another task. Unsent drafts survive reconnection. No submitted action is replayed, and heartbeats never contact the provider or consume quota. This is an extension-only patch; the production backend and extension origin are unchanged.

## Historical command-mode progress (before the conversation cutover)

The following sections document the retired command interface and its earlier acceptance results; they are not current capability claims.

Saved contact details can be reviewed and filled on a verified public form in a background tab. Open an exact URL and request the fill in the background, or ask for a supported job application in the background. Field matching and saved values stay local. The user reviews the draft before contact inputs are changed.

Short public commands can use a bounded, quota-charged interpretation request. Simple factual answers appear in the side panel. Explicit searches and ChatGPT delegation proposals show the destination and exact text for confirmation. Configuration is available at the top of the panel, with opt-in task diagnostics.

The beta floating launcher opens the side panel directly. The character UI is paused while its standalone command flow is developed.

The page character offers English speech-pack installation in its microphone window. Its command editor sends a draft for review in the side panel, including when Chrome requires the user to open the panel manually.

## Planner context and human continuation

The cloud request can include bounded window-local tab aliases, with HTTPS origins for eligible pages and separate markers for the active and task tabs. Named-site navigation can bind a newly opened background tab as the task tab. A recognized sign-in redirect pauses approved navigation, search, or task-page observation and resumes when Chrome verifies the required landing on that same tab. Planner clarification can pause the live task in the side panel and resume from fresh browser evidence with the user’s answer. Model-proposed HTTPS destinations can use exact URL review when the literal destination parser cannot interpret the wording. Short commands and multi-step public searches share the same URL builder, single-dispatch handler, and exact result URL checks. Authenticated, schema-bound browser and objective requests no longer depend on browser keywords to pass backend admission. Account quotas and response limits still apply. Compatibility routes for earlier planner modes remain available.

## PR #29 expanded implementation

The [current acceptance register](PR29-ACCEPTANCE.md#current-acceptance-register-expanded-review) is authoritative for expanded PR #29 requirements. It separates integrated behavior, fixture evidence and unsupported or externally blocked cases. Prior benchmark evidence remains in [the historical ledger](BROWSER-BENCHMARK-RESULTS.md).

Recent follow-through adds a locally grounded structured ordinal lane, same-document read-chain recovery across reloads, two-tab comparison without activation, a bounded staged nested catalog, stronger live site-search evidence, explicit Gmail date conflicts, and verified legacy tab switching. The original benchmark report distinguishes primary and alternate fixture scenarios. See the exact-head Actions artifact for test status; this is not live acceptance.


The Phase 0 [baseline record](PR29-ACCEPTANCE.md#phase-0--baseline-stabilization) documents the two long-chain Chromium fixture failures and the corrected markup used to exercise saved-read continuation across reloads.

Phase 1 now supports a bounded sequence of sound and zoom changes tied to one verified public heading. The [acceptance register](PR29-ACCEPTANCE.md#phase-1--conditional-settings-and-literal-item-references) records the covered cases and remaining semantic scope.

Phase 1 item interpretation now normalizes action, label or description, page or earlier-list scope, and tab placement independently. Historical title selection requires a fresh match in the verified earlier collection. Missing or conflicting item arguments prompt clarification. Heading conditions can precede or follow a supported tab setting.

Phase 2 schedules typed inputs as active resources, inactive sources, or independent reads, and revalidates them before a browser effect. Undo and response observation use receipts tied to the original change or send. Corrected read inputs resolve against current producer revisions while retaining verified independent prerequisites. Section-derived public searches still require approval of the exact query.

Phase 4 now grounds supported topic-qualified prior-list references before looking up history. The reference picker accepts explicit choices, shows live availability, and releases expired or interrupted choices without dispatch. A retained document can remain the exact target of a final mute after a typed search opens another tab.

Phase 5 adds bounded traversal of verified navigation edges for explicit returns to an earlier public search. The return is revalidated at dispatch and preserves a live search tab without rerunning the query.

## 0.11.0 — Adaptive ordered plans and local inbox lookup

Initial planning receives a coarse browser-view type. Verified steps run without further model calls. The executor requests a bounded replacement plan on classified deviations (invalid plan, external tab change, or an unexpected destination), reporting completed and remaining action identifiers without URLs, text or private page contents. It does not automatically retry opaque browser failures. Literal typed/search values and verified target/permission checks are retained; descriptive page operations can be rephrased within the original goal.

An inferred mail lookup reuses the current Gmail view or opens Gmail if necessary. It checks the current list of rendered message previews locally and reports matches from sender, subject and snippet only. No threads are opened. If no match is found, it asks before using the on-page Older control; a subsequent reply must refer to the same verified document and unchanged inbox page. A corrected query starts a new plan. No mail rows or summaries go to cloud planning or temporary chat. The backend change is additive, but deploy it before using v0.11.0 with cloud fallback. No additional Chrome permissions or environment variables.

Explicit Gmail navigation honors the requested tab even if Gmail is already active. Only inferred navigation reuses Gmail. Provider failure logs identify the response stage without recording commands, responses, or inbox data. The Chrome regression uses a synthetic inbox and a fixture provider reply. Both the extension and the backend need updating for the respective local and cloud prompt changes.

## 0.10.0 — LLM-first ordered command planning

Run task sends every typed or dictated command to Chrome’s on-device model, falling back to the new ordered backend mode when available and permitted. The model returns up to eight typed ordered steps or a clarification. The executor validates the plan and prepares bounded browser skills, verifies each tab handoff, and stops on failed verification or a review-dependent workflow. Corrected service names from dictation require a destination review. Inbox previews remain local and do not enter the planner. This version requires a backend deploy for cloud planning; the previous endpoint modes remain available to older builds.

## 0.9.4 — Bind navigation follow-ups to the destination

Explicit named or literal sites can be followed by a separately scoped instruction. The panel reviews the destination and next step, opens the selected tab, and verifies its ID, origin and document before processing the follow-up. Gmail previews read only visible sender, subject and snippet text, entirely on-device, without opening messages or putting those details into the working chat. Sign-in pages are not treated as the inbox. Other verified pages still use the existing guided planner.

## 0.9.3 — Open websites by name

Single-site navigation recognizes common paraphrases and tab placement. Known destinations such as Gmail use a fixed official address without reading the active page or calling a planner. Other explicit named-site requests gather public Google candidates in a temporary background tab, then require user selection before opening one. Literal addresses support same-tab placement as well. The origin and payment checks remain in force, and no host permission is requested for a pure open.

## 0.9.2 — Blocked websites

Website access includes a device-local list of exact HTTP/HTTPS origins. The assistant fails closed on blocked active pages and destinations, independently of Chrome host grants. With a nonempty list, browser history back is manual because Chrome does not expose its destination in advance. The feature does not block the user’s own browsing or third-party network requests made by websites; if an allowed destination redirects to a blocked origin, assistant processing stops without inspecting it. Existing payment checks remain in place.

## 0.9.1 — Longer dictation and voice choice

Dictation shows live text and listens for up to three minutes, or until stopped, Chrome ends the session, or the command reaches 1,000 characters. Stop requests the final transcript for review rather than discarding it. The result panel offers Automatic, two bundled English voices, and available local system voices, with a preview and device-local preference. Website permissions, backend, and on-device microphone setup are unchanged.

## 0.9.0 — Microphone setup and offline result playback

If Chrome blocks dictation from the side panel, a dedicated microphone tab can request its standard permission from an explicit click and immediately releases the test stream. Dictation still uses Chrome’s on-device English pack and creates a draft. Result playback prefers installed local voices, falling back to a packaged CMU Flite English voice without network calls; a Play result button replays the current answer. No backend or browser manifest permissions changed. The extension CSP allows WebAssembly, not JavaScript eval.

## 0.8.9 — Compact side-panel controls

Website access, Saved details and More tools share one row below the result and review sections. Only the selected panel opens, and the same button closes it. Result text is larger and uses the full card width. No permissions or backend behavior changed.

## 0.8.8 — Start a search from Chrome New Tab

Supported browser navigation does not need to read the starting tab. A plain search on Chrome New Tab is sent directly to Google and records its verified outcome without a cloud request. Reading or acting on Chrome’s internal pages remains blocked.

## 0.8.7 — Stop after one open, honor tab placement

A simple open stops after the selected destination is verified. The planner cannot reuse the original positional reference on a new page. Use a separate reviewed continuation for an explicitly requested next objective. Exact, validated references can skip the internal review if Chrome already grants the required access; the browser grant is still required when opening another tab or crossing origins. Tab placement is explicit in the proposal and respected by the executor.

## 0.8.6 — Visible items by title or position

Guided mode collects visible eligible links on supported HTTPS pages, prioritizing main content and using site adapters for Google and YouTube results. The model selects an index, not a URL. Cross-origin links are limited to public reviewed destinations; YouTube playback requires a separate approved video action and is verified under Chrome’s normal autoplay rules. New cloud intents require the updated backend. Custom controls, hidden items and payment operations are not covered.

## 0.8.5 — Verified sequence outcomes and cloud routing

Pass verified search and navigation outcomes forward without URLs or tab identifiers, and clear old result labels after navigating. Use schema-constrained provider replies, retain client-side validation and allow one page-planner fallback for invalid routing on a page with observable public search results. Saved comparison continuations carry the user’s exact follow-up words. Deploy the backend update for the new response contract with the provider.

## 0.8.4 — Contextual follow-ups and first-run access

The planner resolves page references from recent task context, verified on-screen Google results and saved comparison sources instead of a phrase matcher. Cross-site result links require explicit destination review, site-specific permission and a fresh validation against the original document before opening. The first side-panel visit explains on-click versus optional all-HTTPS access; the Chrome prompt stays user-controlled. The cloud request schema is unchanged.

## 0.8.3 — Toolbar access fix

The toolbar click now opens the panel from the normal extension action, which preserves Chrome’s temporary current-tab grant. The previous automatic side-panel toggle skipped that grant. The panel distinguishes a missing grant from an unsupported page. Extension only; no new permission or backend deploy.

## 0.8.2 preview: verified task continuation and tab controls

- Type or dictate commands to mute/unmute the active tab, zoom the page in/out/reset, or open a blank tab. These explicit commands are handled locally; dictate still creates an editable draft before Run.
- After a comparison, say `Open the second source, then find its accessibility guide`. The numbered source is taken from verified evidence in the current window's temporary chat. The panel shows the destination and next instruction for approval. It verifies the new tab before continuing; renamed, stale, unsupported or missing destinations are not replaced with guesses.
- Research shows page-by-page progress. Guided tasks retain a verified step count and continue clarifications only from the matching tab/document. File uploads, final submissions and sign-in remain manual.
- Per-site access remains the default. Website access offers a revocable All HTTPS sites grant after explaining the scope. The broad Chrome grant has no payment exclusions; the extension checks likely bank/checkout destinations and sensitive page structure locally before page reads or actions. This detection is not exhaustive. Destination and form reviews still apply.
- No new required manifest permission, backend contract or deployment changes. Real microphone transcription still requires a desktop smoke test; browser fixtures simulate recognition output.

**Phase 2 private Chrome pilot.** The built extension uses a deterministic
intent router with explicit browser capabilities. Supported local skills include
inspection, scrolling, history and tab switching, search input without form
submission, Google search, and YouTube result choice. The side panel can offer
a reviewed on-device intent draft and local English dictation when supported.

- YouTube candidates are bounded and drawn only from the active YouTube results.
  Opening a video requires a selection in the trusted side panel. Stale,
  expired, cancelled and out-of-scope choices cannot authorize playback.
- The NestJS API exposes only its health endpoint. Cloud planning, accounts,
  production quotas, arbitrary form operation and Store release are not part
  of this pilot. No hosted deployment is required for unpacked Chrome testing.
- Typecheck, unit tests, extension/build, and local API health were checked.
  The high-severity threshold passed; it does not mean zero advisories.
  The local container could not start Chromium because it blocks the socket
  required for an extension profile. The GitHub Actions Chromium fixture run
  and a live smoke test in the native Chrome side panel remain required.

See [DEPLOYMENT.md](DEPLOYMENT.md) for installation and verification.

## Cloud planner diagnostics

For a cloud test that returns HTTP 502, check the API service's Railway
**Deploy Logs** for `openai_request_failed`. The log includes a fixed failure
kind and either the upstream HTTP status with a validated request ID (if
present) or an allowlisted network error label. No headers, response body,
secrets, model input or page content are logged. Browser-facing errors do not
change. Tests simulate provider responses; they do not incur API usage.

OpenAI JSON mode uses an explicit system message inside the Responses API
`input` conversation, with task data in a separate user message. The planner
still validates the result before sending it to the extension.
## Unified Run task (after the reviewed-actions pilot)

The side panel checks Chrome's Prompt API when it opens and again for free-form
requests. **Run task** always tries the built-in skill router first. Free-form
tasks use the local model when it is ready. When the model is unavailable, still
downloading, or cannot start, Run shows the cloud sharing review; it does not
auto-download the model or send data. With a planner origin and private token
entered, the same button becomes **Approve and continue**. Approval applies to
the current command and page only. Edits, tab changes and navigation clear the
review. A started local task never switches to cloud mid-run.

Cloud still requires a configured backend and preserves its existing action and
page-data limits. Use only public pages and non-confidential commands for cloud
tasks. Built-in actions continue to work without a planner.

The side panel groups the command, approvals, result, and pilot settings. The hosted planner origin is prefilled; a custom host is still available in Advanced connection settings. The pilot token is not persisted.

The no-token public preview is gated on server-side limits and persistent storage. See [PUBLIC-CLOUD-PILOT.md](PUBLIC-CLOUD-PILOT.md).

A built-in skill now handles “Open a new tab for YouTube” and “Open YouTube in a new tab.” It opens only the fixed YouTube home page, keeps the original tab, and does not call a model. Plain “Open YouTube” keeps its current-tab behavior.

## Guided navigation and form review

- “Open docs.nestjs.com in a new tab, then find the Guards guide and explain it” opens the literal HTTPS address, asks for that site's Chrome access, and continues using the same new tab. No model can supply an arbitrary address. The original tab remains open. The task is bound to the selected tab and origin.
- The model gets a fresh view after each verified scroll or reviewed same-origin link. Local AI can also propose expanding a native disclosure. Link/disclosure actions pause for review; redirects, stale targets, revisited pages, changing tabs, time/step limits and cancellation stop the workflow.
- “Fill "Full name" with "Sachin"; "Message" with "Hello"” creates a local preview without any AI or network call. Review the origin and each value, then fill eligible empty text controls. Credentials, file uploads, CAPTCHA, arbitrary button clicks and form submission remain manual.
- Required Chrome permissions and the Railway planner API are unchanged. Exact-site Chrome grants are requested at runtime and are revocable in the extension settings. Do not request broad site access at install time.

## Single-click routing

The side panel checks Chrome AI readiness when it opens, without displaying the
model name or a readiness badge. Run task uses a built-in skill when available,
otherwise prefers Chrome AI and uses the online planner if it is not ready or
cannot initialize. The dismissible notice on panel load explains what may leave the device; the
notice comes back when the panel is reopened.
The backend host is fixed and declared at install time; website access and
individual link/form approvals remain separate. Cloud excerpts still exclude
form labels and values, and cloud tasks are blocked in incognito.

## Motion polish

Direct commands and guided tasks use Chrome's native smooth scroll and wait for
movement to settle before reporting success or reading the next viewport. Real
page input interrupts the guided scroll. Reduced-motion preferences switch
scrolling to instant and remove nonessential side-panel and overlay motion.

## Research and spoken results

- Start with “Research …” or “Compare …”. Review up to three public Google
  results before granting access to their exact sites. Alternatively include
  two or three direct public HTTPS links in the command.
- The selected pages open in separate tabs and stay open. The assistant
  ranks bounded page excerpts locally, including headings, lists and table
  rows. The answer refers to numbered source links verified by the extension.
  The assistant skips unreadable or redirected pages instead of treating them
  as evidence. Search and cloud fallback should only be used for public topics.
- Form values are editable in the approval card. No form submission is added.
- The **Speak results** toggle defaults to off and is available next to Task
  result. It uses only an installed on-device voice, cancels on disable, next
  task, or dictation, and leaves written results available with no local voice.

## Saved details and application finder

- **Saved details** stores optional first name, last name, email and phone in
  Chrome extension-local storage. The background worker refuses profile
  operations until storage access is restricted to trusted extension contexts.
  The profile is not available in incognito and is never added to AI requests.
- “Apply for the Backend Engineer role at a company” searches for a posting.
  The user selects the destination; the browser checks the title, employer
  and an optional requested location. If necessary, the user also selects
  a linked application page. This works with standard supported forms, not
  sign-in walls, third-party embeds or arbitrary Apply buttons.
- The extension reviews a bounded set of matching, empty fields on one
  same-origin HTML form. It binds the draft to the document, form, action,
  field identities and labels. Reviewers can edit or skip values before
  filling. Unsupported fields, uploads and final submission stay manual.
- Use **Fill from my profile** on an application form already open. Saving or
  deleting a profile does not fill any site.


### v0.7.1: understand browser commands before reading the page

Fast-path supported commands stay local. For unfamiliar wording, the model first classifies the command without page content (Chrome when available, otherwise the private backend's existing public request budget). The classifier can select a predefined browser skill (including scrolling, history, tabs, search and playback), research/compare, or reviewed profile/application workflow, or point to an HTTPS destination the user supplied. Destinations outside the fixed built-ins still require website review. Page answers and clarification are now distinct from completed actions. No runtime permissions or provider credentials were added.

Deploy the backward-compatible planner update before relying on cloud intent routing. Older backends still support page answers; the explicit YouTube URL repair and on-device intent routing do not require a backend update.

### v0.7.2: YouTube search-to-play handoff

Recognize the same visible search query despite equivalent URL encoding or extra presentation parameters. Read verified, visible video titles from multiple result layouts and keep the user's choice step. If there is no supported match, leave the search open and report that nothing played. After selection, make at most one standard player play request and verify that the selected non-ad video advances. If playback is blocked, unverified or muted, explain the manual step. This is an extension-only update.

### v0.7.3: tolerate a typo in an explicit media command

An explicit Play request retains the song text and treats a single spelling edit in the named YouTube platform as the same service. The fast path routes playback without asking the model to guess, while other phrasing still has semantic routing. Literal URLs are never fuzzily rewritten. Extension-only.

### v0.8.0: one temporary working chat per Chrome window

Keep recent commands, outcomes, one pending clarification, and verified comparison sources in restricted extension session storage. Restore context when the panel is reopened, treat unrelated inputs as separate tasks, and explicitly resolve continuation or a saved source before acting. Recheck the original document for page clarifications and retain the existing review before opening any saved source. New chat and closing the window discard the context; no database, sync, or history archive. Send only a bounded redacted projection, with no saved contact details or source addresses. Deploy the optional-context cloud planner update to enable cloud continuation; the local Chrome model can use the context without deployment.

### v0.8.1: local English dictation setup

Show a download button when the browser offers its local English speech pack. Installing never turns on the microphone; click Dictate again after the pack is ready. Differentiate unavailable, blocked, downloading and microphone permission failures. Recognition still requires on-device processing and never falls back to cloud audio. Extension only.

### Dynamic agent preview (draft)

Use the **Dynamic agent preview** checkbox, then Run task. Try a non-sensitive draft on a permitted page. Review the exact text and destination, then use the website's Send button only if desired. Disable the preview for the existing Gmail, YouTube and reviewed-form workflows. No new manifests, permissions, secrets, or migrations are needed. Deploy the matching backend before using preview cloud fallback; Chrome AI can run the local preview independently. No production merge or deploy is part of this draft.

### Unified command runtime (draft cutover)

- Typed and dictated **Run task** use only the shared next-action engine; the panel has no preview switch or ordered/guided fallback. Retained backend API modes serve old installed extensions during migration; separately opened settings tools are not routed through Run task.
- A request to ask a site is not itself a clarification prompt. The planner sees a fresh composer observation after opening the site and a fresh send control after reviewed text is verified. Cloud inference receives only control-purpose enums and opaque references, not page labels, DOM, or draft values.
- AI prompt submission is a separate review of exact origin and draft. The generic send tool only runs on approved AI-service origins, with the same draft element, text, tab and document and a nearby enabled send control; it never presses an arbitrary key or submits general forms. A browser receipt requires a new visible copy of the outgoing prompt outside the composer and the editor clearing. An uncertain outcome is not retried. The product does not verify a completed AI response.
- Added native tab actions, public search, reviewed native dropdown selection and bounded wait. Legacy Gmail, site comparison, and YouTube playback are not feature-parity claims in this branch. Full browser regression migration and live-provider smoke testing are required before replacing the production build.

The first complete cutover run passed the composer regression but failed 21 older browser checks. The follow-up keeps those checks enabled, preserves the payment-markup block before inference, updates website-access fixtures to the unified planner API, and restores initial Gmail preview/search through an on-device-only, read-only tool. Full browser parity, inbox continuation, and live model tests are not yet established.

### Item and media review follow-up

- Opening or playing a catalog item requires a successful local resolution for the current task, matching action and a still-current, document-bound catalog. An ambiguous lookup pauses for a local choice and continues within the active task; it does not survive closing the panel or expiration. The full list is checked again after review.
- Generic navigation verifies origin **and** path, query and fragment, with a trailing-slash equivalence and the explicit YouTube homepage hostname alias. Unexpected redirects, including same-origin login landings, stop execution rather than reporting success.
- Description matching uses normalized wording from visible titles, not rich attributes or semantic ranking. The media adapter supports YouTube search results only. Playback that Chrome blocks is reported as incomplete and is not recorded as verified playback.

### Dynamic named-site resolution
- Run task asks its planner for the verbatim site reference, a public HTTPS suggestion or null, and tab placement. Chrome binds the reference to the user's navigation clause; a literal address there takes priority. Active-tab checks, website blocks, payment exclusions, permission prompts, and exact-address review still apply. A suggestion is not proof that the website is official.
- Invalid or absent suggestions can use bounded reviewed search, using only the original site phrase. Review also offers a separate search option for a wrong-looking suggestion. Incognito and private tasks do not run external site discovery. Existing older planner clients retain their original resolve schema.
- A successful reviewed landing can be reused within the same working chat; the user can opt into device-local reuse for 30 days. Navigation tolerates a trailing slash and the standard www alias on the same path; unrelated origins or changed resources stop the task. A changed origin never grants scripting permission automatically.

### Planner recovery and editable-field verification
- The planner returns a bounded error code, retryability, stage, rule, and opaque request ID. Correlate a new failure using the request ID in Execution log and Railway's `correlation_id`. The execution log is local to the current task and omits commands, URLs, content and drafts. Never collect raw provider responses as a debugging workaround.
- Two safe replans per task preserve verified work and refresh browser observations. Provider refusal, policy denial, and rate limiting stop without retry; a request rejected as busy, intermittent inference, or an invalid output can replan. The browser never repeats an unverified send or possible text entry.
- Generic rich-text editing uses a focused editing host and browser native insertion. Verification waits for the exact text to stabilize in the same editor after a rerender. A replaced editor before insertion needs a new observation and new approval; replacement after possible insertion stops as uncertain. No website-specific selector or extra permission was added.
- On PR #23 production (`8324f9e`), a real-provider smoke request for the reported command after a simulated, verified navigation returned a valid 102-character draft. The two earlier HTTP 502 logs named the validation stage but not its rule, so that historical cause is unconfirmed. The new code needs a staging deployment and the new unpacked extension to verify the exact command end to end on live ChatGPT; fixtures exercise the failure/recovery path and editor behavior but do not substitute for that test.

### P0 task-state runtime
- Run task now keeps verified action receipts independent of the recent history sent to the model. Clearly requested navigation/draft/send goals carry separate mandatory outcomes. A model claiming completion cannot replace those receipts; after a verified send, the runtime reports submission, not an unobserved answer.
- The browser derives eligible actions before inference and independently checks action, target kind, opaque reference and observation before dispatch. Adaptive planner responses omit the observation ID; the client binds them to the inference request. Legacy backend clients retain their original contract. Cloud context contains typed progress, capabilities and recovery counts, not raw page text or browser identifiers.
- Rejected targets, redundant navigation and premature completion are logged and eligible for bounded recovery only before a side effect. Existing approval and permissions stay in force. The current task's sanitized report is copyable. Readiness checks poll for the required editor/send capability on the bound document, and approval waiting is separate from active execution.
- Checkpoints keep minimal local receipts. General restart/resume, arbitrary objective graphs (including several named destinations in a single request), shadow DOM and frame coverage, and reconciling a possible write after editor replacement are follow-up work. Possible writes and sends remain terminal, not replayed. The browser does not claim that a submitted prompt produced a completed response.

#### Phase 1 objective scope and review
The runtime handles authoritative objectives for direct named/literal navigation recognized by the existing resolver, independently explicit URL-opening clauses (up to four in order), and recognized draft / navigate–draft–send requests. Other requests still use the existing general agent. This is not open-ended language-to-objective decomposition. Objective IDs, dependency order, and typed requirements are runtime-owned; a separate receipt must verify each scoped destination and its own draft/send action.
Provider target fields use enums from the exact observation where supported. The browser independently checks target purpose, kind and observation. Recovery now distinguishes validation, readiness and provider budgets under the same task cap; safe reasons cross the cloud boundary as finite codes. A read-only document race can reobserve; a policy denial, tab switch, or possibly dispatched write cannot automatically repeat.

### Browser intent reliability (follow-up to #26)

- The Run task runtime owns one objective and receipt per explicitly authorized tab operation. It stops when the final receipt is recorded and does not replay unverified effects.
- Clear literal, saved and known named destinations can be bound locally before inference. Normal navigation review, active-tab binding, permissions, blocklists and landing validation still apply. No backend contract change.
- The supported same-day applications lookup checks Gmail's rendered rows in the bound document, with no model, cloud payload, or writes. It reports companies with dated confirmation evidence, follows an unambiguous Older control for up to three verified pages, flags ambiguous rows and any remaining pages, and never equates mail receipts to all applications.
- Scope limits: this is not generic model-authored objective-graph planning. Saved details now includes editable name/address/alias mappings; the existing device-local mappings are migrated on write, while session destinations still expire. Unknown-domain discovery retains its existing review. General model-authored objective graphs, wider provider routing, and authorized private semantic processing are follow-ups.

Validation boundaries:
- Browser fixture: exact tab and Gmail requests should generate no cloud traffic; an unverified Older click must not be repeated. ChatGPT fixtures retain the separate draft and send reviews and do not bypass outcome verification.
- Deployed-provider smoke (synthetic observations, no private content): the existing API returned HTTP 200 and a draft decision bound to the supplied composer for “Open ChatGPT in new tab and ask for writing a morning post for X”. This does not verify live ChatGPT or Gmail browser behavior.
- Example sanitized diagnostics: `deterministic · resolve_site · verification · known_origin`, then `deterministic · navigate · verification · o1`; Gmail results themselves do not appear in diagnostic exports.
- The change requires a rebuilt extension. It does not require a backend API deployment.

#### PR #27 review follow-up
- Tab operation authority comes from a bounded, locally grounded action sequence. A proposed model step cannot add, reorder, or replay a tab operation. Supported paraphrases use this same limit. Unrecognized scope cannot authorize arbitrary tab actions.
- A verified destination is not proof of a completed compound request. A follow-up without an independently supported verification requirement remains visibly unverified, even if the planner says the run finished. Read-only page summaries may still be shown as unverified.
- Dated Gmail results refer to confirmation email dates in local time, not confirmed application submission dates. An unpopulated Inbox container is not an empty-list observation; a rendered list or explicit empty state is required.
- Generic initial objective decomposition, arbitrary mixed-action plans, and fully independent provider selection per objective remain future work. Browser fixtures are not live-provider or live-website results.

### Context-aware architecture integration
See [Context journal and bounded undo](CONTEXT-JOURNAL.md) for the implemented first slice, setup and remaining acceptance work. Do not treat the full architecture plan as complete.

The next PR #28 revision integrates relationship-scoped context, versioned objective proposals, scoped provider routing, local result binding, session-only draft continuation and IndexedDB v2 interrupted-attempt handling. See the coverage and deployment boundaries in [Context journal](CONTEXT-JOURNAL.md).

### PR #29: structured intent and verified composition
See [the PR #29 acceptance register](PR29-ACCEPTANCE.md) for current implementation coverage, fixture regressions, and remaining verification. The draft is not deployed.

### PR #29 follow-through

The Run task path now includes explicit spoken/numbered sequencing, local typed two-tab heading comparison, bounded retry of an effect-free pinned read, nested lazy link discovery, an eligible scripted live-search lane, and approved Gmail evidence review across uniquely pinned scan pages. The legacy reviewed video workflow now pins and rechecks the selection and dispatches playback at most once. Five deterministic BA-1 tab fixtures now export measured effects and latency. See [the acceptance matrix](PR29-ACCEPTANCE.md#follow-through-changes-on-this-branch) for exact supported scope and [PR checks](https://github.com/sachinsiddhu112/Browser-Assistant/pull/29/checks) for the latest tested head. These are controlled cases; live acceptance remains unverified.

### PR #29 bounded orchestration and recovery

Run task now includes a verified, read-only heading predicate, explicit tab-number activation feeding typed reads, and checkpointed progression to one dependent current-document lookup. Guided browser effects now reserve and reconcile against exact documents. The extension supports explicitly requested search suggestions without selecting or submitting them, and local Gmail evidence can verify structured employer receipts. BA-01–10 fixtures now export individual evidence samples, preserving uncertain and partial command outcomes. The [acceptance matrix](PR29-ACCEPTANCE.md#bounded-orchestration-and-recovery-follow-through) distinguishes these tested boundaries from general orchestration and live acceptance.

Conversational current-catalog rank requests now bind action, target kind, rank and scope independently; recognized requests leave prior lists and the planner out of execution. Playback still requires an exact observed rank, approval and actual media-time verification.

### PR #29 effect reconciliation and bounded verification

A verified adjacent Gmail page can settle delayed pagination without replaying the click. The original uncertain fixture remains intact. The response path checks explicit observable criteria without equating length with quality. The same batch adds counted pinned zoom, reviewed catalog Load More, revision-bound read resumption, and verifiable legacy router predecessors and effects. See [the acceptance matrix](PR29-ACCEPTANCE.md#delayed-effects-response-criteria-and-safe-expansion) for the exact limits and evidence.


The PR #29 cutoff-batch implementation, tests, and open architecture boundaries are tracked in the [submission-cutoff acceptance register](PR29-ACCEPTANCE.md#submission-cutoff-implementation-register). Use the exact draft head’s CI and keep controlled fixtures, measured benchmark outcomes, and live acceptance separate.


### Phase 2 typed input composition

- Locally authorized graph edges now declare evidence views over their original receipts rather than creating duplicate output records. Run task checks the declared kind and revision before invoking the consumer.
- Related tutorial searches reobserve the exact source section on the active or independently scheduled source tab. For a page-derived heading, the shared contract restricts the transformation and destination and the user reviews the exact query before dispatch. No raw excerpts become search arguments.
- Reissued read receipts can consume the corrected input snapshot, but original references and browser-effect consumers do not acquire the revised receipt.
- Added shared-schema, transitive correction and same-document content-drift tests. The exact pushed commit's checks, not this entry, determine test status.


- Phase 2 retained-page composition now validates separately authored follow-ups through the ordinary local objective binder. The selected historical resource is restored once and its new page receipt pins each read or list-bound selection; search can consume verified section evidence and a separately allocated verified tab. Unrelated effects or unsupported suffixes are not admitted to this graph.
- In addition to YouTube tutorials, a source-bound Google topic search can consume the verified heading from a named or ordinal section. The destination-specific derived input excludes raw excerpts and always displays the exact page-derived query for review. Fresh permission, document, route, content and tab checks protect approval-time changes.

### Original Phase 3: deterministic execution

The existing tool registry schedules ready actions, bounded observation, or explicit semantic resolution. Bound resources are revalidated after dispatch reservation. Fixed tab/landing/count composition and added exact quoted composer entry plus deterministic reviewed send. The capability-level audit is in `PR29-DETERMINISTIC-EXECUTION.md`; exact-head testing is tracked by PR CI.

- PR #29 Phase 5 historical public pages can be selected by recorded identity or title, and reviewed reopening supports closed or navigated-away tabs with exact landing verification.

- PR #29 Phase 6 adds current-page observed attribute ranking and bounded descriptive matching under existing verified catalog dispatch and review.

- PR #29 Phase 7 adds reviewed exact website-suggestion selection and stronger typed summary evidence, with search and current-document discovery remaining separate.

- PR #29 Phase 8 adds on-device employer extraction for unresolved, date-verified Gmail bodies with strict response validation and fresh message evidence checks.

- PR #29 Phase 9 adds exact current-tab navigation reconciliation, evidence-aware terminal states, and objective-level clarification reporting.

- PR #29 Phase 10 records unified zoom-scope preparation separately from the requested zoom change in the shared attempt ledger.

- PR #29 Phase 11 adds structured dispatch and latency fields, explicit acceptance-counter coverage, and separate live-browser verdicts.

- PR #29 Phase 12 adds an exact-build acceptance summary and the TypeScript decorators five-result cross-tab regression. The original benchmark ledger stays unchanged.

The retained-list parser recognizes “in a separate tab” for both topic-qualified and named historical results. Response measurements now require two captures of the same rendered text as well as the same response node. A same-length edit invalidates the measurement, and raw response text remains in the isolated page world.

Conditional tab settings now preserve an explicit two-step zoom count. Each increment is a distinct objective and rechecks the original heading and document before applying the setting. The exact NestJS search regression also runs from Agents-Kart and YouTube fixture pages.

The structured public compound planner now keeps explicit ordinal source scope and destination placement separate. An unfamiliar ordinal instruction can select a result from the verified current catalog and open it in an explicitly requested new tab. The local authority binder rejects changed ranks, placement and incomplete source spans.

## Planner loop and manual continuation
The panel now sends short questions, searches and delegated prompts through the agent runtime. The legacy backend short-command endpoint remains for installed clients. A brief informational answer cannot complete an outstanding browser objective. The agent can propose a search with explicit placement, review the URL and query, bind the resulting foreground or background tab, and continue using verified receipts. Link and saved-site navigations show the destination. Manual sign-in waits for the approved landing in the original tab and window. An unrelated page is never proof of success. Only filtered tab origins and flags are projected, up to 24 per window.

Rollout order: apply apps/backend/sql/002-planner-tasks.sql once after 001 in Supabase, deploy backend, then distribute the extension. The migration preserves calls from older clients and enforces 100 daily command groups per account, 10 calls per group and independent burst/global call limits. Grouping uses a fresh submission ID and the planner goal. A different scoped goal can consume a separate group. Never log raw commands or task IDs. No deployment has been performed for this branch.

Local coverage includes planner answers, search review/refusal, background search receipts, clarification and tab return. Browser CI is required because the local Chromium process cannot create its profile socket. Specialized local/private flows and structured objective adapters remain. Real OAuth providers and live model behavior need staging verification.

Follow-up coverage exercises X to Notifications, Google search while watching YouTube, rejection before dispatch, and a simulated background sign-in followed by clarification. Generic tab operations require explicit confirmation when no existing tab objective authorizes them. Public research and playback handoffs show the query and destination first. A recognized external identity redirect pauses the task without giving the planner the login page. Resume requires the approved landing in the original tab. In-page login modals without navigation still require manual intervention.


## Conversational workflow migration follow-up (PR #38)

- Reviewed the conversation-only branch and prior GitHub CI results. Previous CI had 3 browser failures and high dependency audit failures; the native speech diagnostic succeeded.
- Migrated bounded local Gmail preview/search/application evidence and saved contact profile fill (including explicitly reviewed background form opening), in the same conversation lifecycle with local-only private input/output and no legacy command dispatch.
- Added public exact-heading reads, ranked YouTube results and playback state/progression, zoom reset, single verified mute/zoom undo and verified previous-destination return. Fixed debugger geometry/crop fallback and async permission controls; expanded active browser fixtures. Updated build parser dependencies to address high audit findings.
- Full pre-merge acceptance is not complete: real browser CI and live provider BA-1 benchmark must be checked; generic catalog/ranking, rich editor, complete Gmail evidence review, local general-model reasoning and durable workflow resume remain migration gaps. No deployment or merge.

- GitHub browser run 51382417539: 37/40 passed, including the earlier permission failures, Gmail privacy and public follow-up tools. Traces showed unserializable undefined arguments for profile inspection and unstable viewport geometry during region capture; patched both, plus a missing final abort check and harmless boundary-scroll reporting. Audit passed (no high/critical). Rerun on new head; keep draft.

- CI run 51383777485 at 9c028e1: 38/40 Chromium cases passed, including actual background pixel capture; native speech and high audit passed. The remaining two profile fixture traces showed the first navigation of a tab created with a URL bypassed Playwright's interception and loaded the real example.org page. Bind and verify a blank tab first before reviewed navigation; assert the controlled fixture was requested.

- CI at 29658f9 (run 51384968533): 38/40 browser scenarios passed; the two background form cases were blocked by the blank-tab URL check (Chrome omits URL without host access). Restore direct reviewed tab creation and serve the test form over a dedicated loopback HTTPS server mapped only to the fixture domain in the isolated Chromium process. Its ephemeral TLS public key is pinned; no production certificate or permission behavior changes. Assert the server received the request. Rerun required.

## Remaining conversational workflows — BA-1 migration (PR #38, 2026-12-24)

- Reused closed-world evidence readers in the single typed conversational tool loop: public Google/YouTube/GitHub search placement, ranked organic/video/content lists retaining gaps and exact identities, bounded virtualized-list scrolling, exact public repository ranking/description, stable visible price/star ranking, reviewed adjacent catalog pagination, and scoped multi-action undo. Verified prior public destinations are retained per tab; arbitrary unobserved native Back remains intentionally blocked.
- Added independently reviewed rich-editor draft and separate single send with fresh associated response verification, no generic click/type fallback for AI composer sends. Response length is independently measured when the original task and approved prompt prove the same criterion; quality remains for user review.
- Added local-only Gmail confirmation pagination (maximum eight pages), deduplication, coverage accounting, reviewed ambiguous/unread thread opening and exact body evidence. No automatic mark-read or claim of complete coverage when missing evidence; unsupported private tasks remain local.
- Added an on-device tool-loop fallback only before a cloud turn is submitted, using identical contracts/reviews/receipts; private follow-up reasoning is read-only over already obtained local evidence. Checkpointed interrupted typed reads can resume only against the exact still-bound document; never replay mutations, private operations or model history. Storage.session survives worker/panel restart; opt-in durable storage is bounded and still requires document identity.
- Ported BA-01–10 original wording and one alternate phrasing per case, each with a follow-up, into the real Chromium conversation fixture. Added stale rank, price ranking, virtualized collection, reviewed page navigation, private body and checkpoint/model fallback scenarios. The deterministic WSS peer exercises production extension code, not real-provider intent accuracy. No authorized staging credentials were available; no live provider or private live mailbox benchmark run. Confirm exact-head CI before marking accepted. No merge or deployment.

## PR #38 — Live acceptance and performance gate

- Added isolated exact-command public-site and real-provider benchmark modes, original and alternate wording, follow-ups, independent effect checks and bounded review. The provider mode uses the real socket, model and browser executor against controlled websites, not a scripted inference peer. The public-site mode uses the real executor and actual websites but scripted tool selection; both are distinct from a combined live run.
- Added metadata-only timing/usage reports (successful-turn p50/p95, first text, provider attempts, token/request counts, screenshot and wire sizes), and controlled-browser verified-workflow timing. Credentials are only consumed by explicit manual opt-in on the PR branch. Real Gmail/ChatGPT account tests and the combined real-provider/live-site gate remain blocked until dedicated test configuration is available.
- No production deployment or merge. Do not treat blocked/failed samples or a skipped provider job as accepted.

- First exact-head live attempt at `85f77d3` (CI 51530914549): 964 unit tests, 65/65 controlled Chromium scenarios, and audit gate passed. Twenty controlled BA workflows including follow-ups: p50 1,195 ms, p95 2,644 ms, max 2,655 ms (not provider latency). Public run: 6 passed (blank tab, GitHub current-tab navigation, mute/zoom plus undo, original and alternate), 12 blocked (Google 429, YouTube 401, absent dedicated Gmail/ChatGPT accounts), 2 GitHub repository ranking errors. Public successful first-turn p50 424 ms/p95 1,476 ms and follow-up p50 262 ms/p95 555 ms; excludes blocked/failed and model latency. The public JSON report was initially lost because Playwright cleans its output directory; fixed by writing the runner log outside it. Original sample lines remain in CI logs.
- Investigated actual public GitHub search HTML: current rendered result cards use CSS-module Result__ wrappers and Content__ description spans instead of per-row test IDs. Added structurally bounded reader support, exact accessible-count verification, fail-closed unknown sibling handling, and same-document hydration retries. Verified against current public HTML (10 observed rows, three exact stars/descriptions) with a DOM parser, then added synthetic modern markup, tests and a full Chromium retest. Do not equate public HTML parsing with browser workflow acceptance.
- Added native test WebSocket transport smoke with explicitly synthetic SSE, supplemental live direct React section probe (does not substitute for BA-09), and optional combined provider/public mode. User elected to continue credential-free testing; no production change, provider request, authenticated website test, or merge.

- Second run `a46bbab` (CI 51532299038): 966 unit tests, 66/66 controlled Chromium scenarios (including real native WebSocket transport with synthetic inference and verified JPEG context), production build/audit and report generation passed. Controlled BA combined workflow/follow-up p50 1,199 ms, p95 2,661 ms. Direct public React useEffect probe passed in 1,936 ms including browser launch. GitHub ranking now succeeds, but opening its winning repository remained uncertain in both live phrasings; no duplicate dispatch or false completion. Google 429, YouTube 401, and unavailable dedicated test accounts remain unchanged.
- Addressed short navigation verification deadline: bounded 15-second same-tab exact URL verification, or verified committed readable document before optional resources finish; no redispatch, no acceptance of uncommitted or redirected destinations. Apply to reviewed navigation and verified return. Added delayed/redirect/never-redispatch unit coverage, >5-second loopback Chromium navigation and return regression, and an on-device availability-only capability probe. Live retest required.

- Third run `a563863` (CI 51533486646): 969 unit tests, 67/67 controlled Chromium scenarios, including delayed >5-second navigation without replay, passed. Controlled workflow p50 1,274 ms, p95 2,536 ms. On-device Prompt API reports downloadable; no real inference or model download yet. Real-site React read passed. Repository search ranking and destination navigation returned successful tool receipts on both BA-10 variants, but the broad test-only challenge detector marked the page blocked after navigation. Inspection of the public repository documentation confirmed a normal page containing the word 'Captcha'. Tightened the classifier to interstitial URL/title/visible form/short leading text, with regression tests, and rerun available public cases; pushes no longer repeat Google/YouTube requests after three independent blocked attempts. Manual runs retry those websites with standard access, not any bypass.

## v0.12 — Conversational reliability, single feature PR

- Phase 1: bind each operation to its task tab and current document; accept verified canonical site redirects, wake on tab updates, reconcile dispatched navigation with observation rather than replay. Preserve background placement and follow-up tab scope.
- Phase 2: authorize explicit low-risk navigation, search, observed same-site links, tab controls and media directly from the trusted user objective. Keep browser permission checks, ambiguous or consequential control reviews and private data boundaries. No website alias allowlist. Model should resolve natural-language site references or ask a focused question.
- Phase 3: verified local task journal with remaining objectives and bounded receipts, resume from fresh evidence after partial results or disconnect, do not replay verified operations or unknown dispatched mutations. Session storage is bounded and expires after 30 minutes.
- Phase 4: collect exact YouTube video IDs, titles and channel evidence; verify named channel latest ordering, channel identity and watch-player time progression; do not equate result previews or playback controls with verified playback. Respect Chrome autoplay limits.
- Phase 5: shared v2 socket contract, 50 admitted model calls per execution, 15-minute deadline, structured partial reasons and local summary, account/network rate limits adjusted by separate migration (daily/global caps unchanged). One final formatted chat response and normalized speech.
- Phase 6: unit regressions and controlled Chromium scenarios for X canonical redirect -> notifications -> chat in background and exact latest upload -> playback; full local unit suite, TypeScript and production extension build. Chromium executable missing in local environment; GitHub browser CI and real provider/site acceptance remain required. Apply SQL migration and roll out matching v2 client/server together only after validation. No production deployment or merge.

- PR #40 CI run 51584083710: all 979 unit tests, typecheck, build identity and high audit passed; 67/70 Chromium cases passed, including the new background-X and latest-channel-playback cases. BA-02 alternate exposed a negated "without opening another tab" being mistaken for a new-tab request; enforce explicit same-tab placement before the new-tab hint and add an executor regression against a contradictory model argument. Both BA-09 variants returned all five verified points but the fixture asserted raw DOM text concatenation rather than rendered multiline text; assert the actual rendered final assistant response using innerText. Rerun the complete CI gate before merge.

### v0.13 regression hardening (candidate; release gated)
- Separate 100 daily account executions from shared admitted-call quota and 50 calls per execution. Proposed pilot global cap: 1,000, set explicitly in Railway **after successful release gates**, not by a silent code override. Log aggregate partial reason / admitted call count and WebSocket close code (no user data).
- Search input and public observed cross-origin links can inherit explicit navigation/search intent; consequential effects remain reviewed. Reject conflicting explicit search-provider corrections, and require verified channel-latest collection before opening latest video.
- Rebind unique same-document link identity after re-render, check duplicate dispatch before review, use verified browser receipts for quota-stop completion, and allow newer explicit requests to replace stopped tasks after settling.
- Notification reads are local, bounded to the selected notifications feed, with explicit unread markers or unknown status; private screenshot fallback remains deferred because integration into the existing local conversation module was rejected by automated security review, even after verifying unrelated existing functionality was unchanged. No private screenshot code ships. Unknown unread indicators stay unknown. Existing public-page vision stays separate; private DOM rows never leave the device.
- Actual provider and real public-site benchmarks remain explicit workflow_dispatch jobs at the owner’s request to perform manual live LLM/user-command acceptance. Earlier public run: 8 passed, 8 blocked (429/401); real provider jobs lacked model configuration. These are not passing live benchmarks. Mandatory push/PR checks continue running full typecheck, unit, build, Chromium, and audit gates. Exact tested Chrome ZIP is uploaded only after successful checks. Real signed-in X and YouTube behavior still requires an authorized test account and actual playback verification.

### v0.13.1 — owner-requested private cloud vision (candidate)
- Explicit one-time private cloud vision opt-in, on top of existing page/vision, persistent host permission and blocked-site controls. Older vision grants do not silently authorize new private-data sharing. No per-read confirmation or on-device model requirement.
- For explicit read-only requests about a selected private notification/message/inbox page, collect bounded visible DOM evidence first, then capture the exact background or active viewport with existing debugger capability only if text or unread evidence is inadequate. Crop to the observed region, reject detected credential/payment/sign-in surfaces and visible embedded frames, revalidate origin, permission, tab and document before capture and immediately before sending.
- Cloud read-only mode through the same authenticated WebSocket and configured model; no browser tools, no conversation-history reuse, no screenshot or private read journal; Responses request store:false. Provider's independent retention policy still applies. Raw screenshots are transient in the extension/backend request, not persisted by the application.
- Controlled unit, provider and Chromium fixture tests; real signed-in website/model acceptance remains for owner testing. This release does not broaden navigation or private write permissions. Compound navigation then private reading may require an explicit read follow-up once the private page is selected.

### v0.14.0 — cloud-driven objective orchestration (candidate)

- Backend objective ledger records distinct planned items and result IDs, rejects premature completion while pending objectives remain, returns accumulated evidence on a bounded stop, and distinguishes explicit blockers. The extension checkpoints bounded public extracted results; resumed work uses fresh evidence. Evidence IDs prove a browser operation was observed, not that every natural-language interpretation is factually correct.
- Removed the conversational local LLM fallback and local semantic reasoning. Existing deterministic reviewed Gmail/profile operations remain device-side where cloud disclosure is not authorized; the opted-in private cloud inference path does not need a local model. Native speech is not agent reasoning.
- Permissioned private conversation observations include visible DOM, screenshot and exact actionable references in the general cloud tool loop, with no private journal or backend conversational history. Protected credentials/payment surfaces and website blocking remain enforced. Unknown controls / external publication remain reviewed. Private screenshots are transient and provider requests use store:false. A separate read-only path remains for protected mailbox pages; broader generic mailbox interactions are not enabled by this PR.
- Capture accepts unrelated text changes within the same bound document/region, retries private visual capture, and revalidates permission immediately before transmitting private evidence. Public and private DOM/visual evidence are not guarantees of semantic visibility. Live dynamic site layouts remain acceptance tests.
- Scope fixes: blank-tab allocation does not consume first website navigation authority, harmless query whitespace normalization, observed research navigation and safe disclosed controls, original retained collection revalidation across tabs, expanded semantic Latest-chip evidence. Consequential or ambiguous operations retain review. Public navigation checkpoints restore bounded tab/destination metadata after interruption.
- Added unit regressions for objective-aware execution, query normalization, screenshot drift and private task routing; controlled Chromium regression covers the background chat thread with permissioned perception and cloud failure without local model fallback. Explicit workflow_dispatch remains required for actual public sites and provider benchmarks; authenticated private-account acceptance must use authorized test accounts.
- Do not merge/deploy before CI and owner acceptance. No SQL migration is needed for these code changes.

## v0.15.0 — unified cloud browser execution (one PR)
- One cloud conversation path for user-authorized websites, signed-in pages and account content. The former private-read dispatch and local reasoning path are no longer selected by the runtime. Payment/credential forms, incognito tabs, blocked URL paths and Chrome permissions remain excluded; actual sends and consequential controls retain review.
- DOM-first observation; native CDP mouse, editable input, keys and nested scrolling with isolated-world DOM fallback only before native input is dispatched. Screenshot targeting binds to a full capture, task tab, document, viewport and revalidated hit target. No raw screenshots saved; captures are sent to the configured cloud provider when enabled.
- Stable objective IDs and operation receipts, automatic typed proof for tagged objectives, bounded provider history, retries for incomplete streams, and one authoritative completion summary. Unknown ordinary navigation is recoverable; unknown sends are never automatically repeated.
- Generic rendered-page extraction and batch inspection of exact observed links in an inactive temporary tab. Completed item evidence is included in partial summaries and session recovery; no site-specific catalog selector or URL pattern.
- Saved contact details remain local data; cloud selects the reviewed deterministic fill tool without obtaining the saved values.
- New regression fixtures for path blocking, stable plans, partial batch results, six-item catalog and native screenshot-based input. Legacy private-only assertions updated to validate the unified cloud path. Optional actual-provider/public-site benchmarks remain separately operator-triggered; no production deployment requested.
