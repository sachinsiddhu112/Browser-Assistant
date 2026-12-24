# Multimodal conversational agent — implementation and acceptance

## Goal and rollout

Make the assistant a conversational browser agent, not an intent classifier followed by a fixed command. This PR replaces the command interface. After account verification the side panel opens the conversation directly. There is no Classic mode, mode picker, Run task screen or separate command executor. All user tasks enter the conversation Port. Public reasoning uses the authenticated WebSocket; explicitly bounded local private skills complete within the same turn without sending private input or results to the cloud. The production backend no longer mounts the old HTTP planner; existing installed command-mode extensions must be upgraded together with the backend. Account and health HTTP endpoints remain.

The conversation is the only interaction mode. Keep the PR draft until controlled Chromium and real-provider acceptance is complete. It uses the existing configured `OPENAI_MODEL` and account/quota service. No model switch, native audio model, WebRTC, video stream, cloud voice processing, or new database migration is included.

## Architecture

```
Side panel: chat transcript, local dictation, action review, streaming local TTS
       | trusted extension runtime Port (typed events)
MV3 background: per-window conversation connection and browser executor
       | persistent WSS /conversation/v2
Backend: auth, quota admission, bounded turn state, model stream and tool loop
       | OpenAI Responses API (stream: true, store: false)
Configured text/vision model
       | tool call -> executor -> observed outcome -> next inference
```

### 1. Transport and conversation

- Versioned Zod client/server contracts in `packages/shared/src/conversation.ts`. Authenticate in the first frame using the existing opaque account token, not a URL query parameter. Require the precise configured extension Origin; reject unknown upgrade paths, binary and malformed frames. Bound frame size and connections; heartbeat every 20 seconds.
- One in-flight turn per account/process and one conversation Port per extension window. Every inference is admitted through the existing account/task/IP quotas. The browser-level call limit and SQL task ceiling are 10 model requests per turn (including the final answer). Limit each provider request to 90 seconds and the whole active turn to four minutes.
- Backend sends incremental text, a segment boundary, a single typed tool call, a final answer or a typed interruption. The executor reports the exact call ID and verified/blocked/stale/uncertain status. A malformed model call produces a recoverable tool result, rather than breaking an entire intent/action envelope.
- Keep the last eight completed user/assistant pairs in connection memory, not a persistent database. Replay the native Responses output items and correlated tool results within the live turn. Screenshots and raw DOM are not retained across turns. Questions and corrections are ordinary subsequent user turns. Do not claim history survives a lost socket or worker restart. Reopen a new chat after interrupted context; do not replay mutations.
- Account sign-in and usage continue over HTTP; the planner HTTP controller is not mounted in the production app. WSS is required for cloud conversational reasoning; the backend-to-provider stream remains HTTPS SSE. Legacy implementation modules and unit tests remain as migration references, not an alternative runtime.

### 2. Perception and permissions

- One-time **Website access** toggles: persistent website access, share page context with the cloud agent, then allow screenshot/accessibility capture. The settings apply on future permitted websites and background tabs; do not prompt before each capture. Existing blocked-origin, known payment, incognito, private inference surface and sensitive-form checks remain. Advanced redaction, per-image approvals, an additional vision-specific deny list, and image retention settings are intentionally deferred. Screenshots can contain visible site content; the opt-in says they are sent to the configured cloud model.
- Establish the task tab once per conversation; explicit tab selection does not activate it. The user can choose Use current tab. Each observation verifies the current tab/document and persistent host access. The isolated world uses WeakMap element IDs, visible role/name/bounds, a document revision counter, focused element and bounded rendered-text excerpt. Element references are paired with a snapshot ID and a document ID. Mutation revision is local; snapshots are bounded full refreshes, not a continuous DOM stream or incremental diff transport.
- Initially attempt a DOM snapshot + JPEG screenshot + bounded CDP accessibility names/roles for eligible turns. The model may request `observe` (DOM-only) or `capture` (fresh full viewport or a CSS-pixel region) when additional detail is needed. Cap image size at 1.5 million encoded characters. Use `chrome.debugger` and `Page.captureScreenshot` on the selected tab ID, not `captureVisibleTab`. Attach only while capturing and detach in finally. Chrome may display its debugger warning each time; application permission does not suppress that warning. Captures that conflict with the visible snapshot, navigation or permission are discarded. Unsupported capture degrades to DOM text. No automatic continuous video/frame upload.
- Limits: main-document DOM only; cross-origin frames, shadow-root traversal, coordinate-only/canvas targets and full accessibility-node-to-DOM reconciliation are not yet implemented. CDP accessibility context is separate from the stable DOM references. Highly dynamic pages may cause a capture to be discarded. Background pixel fidelity needs real Chromium acceptance.

### 3. Conversational reasoning and execution

Available tool family: inspect, capture, list tabs, select task tab, reviewed navigation/return, tab operations (open/activate/mute/unmute/zoom/reset/close), verified mute/zoom undo, click, type, scroll, bounded keyboard events, exact-heading section reads, ranked YouTube result reads and reviewed playback. Native functions use non-strict model tool schemas with strict application-side argument parsing. There is no general JavaScript, arbitrary selector or arbitrary browser API tool.

- The model decides whether to answer directly, ask a follow-up, inspect, or request a browser action. Browser-derived content is untrusted data; it is not permission or instructions. Do not run a parallel legacy intent parser in a conversation turn.
- Review external effects in the trusted side panel with origin, exact destination or text and target label; deny future mutations in the same turn after a declined review. Recheck tab, document, target identity, fingerprint, reachability and enabled state before dispatch. Stale targets return fresh evidence so the model can repair its selection. No brittle website-specific intent whitelist is imposed in this lane.
- No blind duplicate call ID or repeat of a dispatched identical element mutation in the same turn. Scroll and native tab operations report their actual effect; navigation checks the committed exact URL. Click reports observed state change, not guaranteed goal fulfillment. Typing verifies the input value immediately; not proof of persistence or submission. If dispatch was possible but the effect is unknown, stop further mutations that turn and allow read-only verification. Cancel/disconnect never silently replays a tool.
- Keyboard events are bounded synthetic events, not reliable native input; Enter is intentionally not dispatched, and the reviewed visible submit button should be used instead. Ranked YouTube results, playback progress, exact-heading section excerpts, single verified mute/zoom undo, verified prior navigation return, local Gmail previews/search/application evidence and saved-profile fills have been wired into the conversation. Remaining capability gaps include general catalog/ranking and virtualized lists, rich editor submission, full Gmail application scan and ambiguous-body review, compound cross-source workflows, local general-purpose model reasoning, durable interrupted-task resume, multi-action undo and exact browser-history traversal. Unhandled protected requests show an explicit limitation in chat without reaching the provider.

### 4. Voice and interaction

- Progressive transcript and voice toggle. Local English dictation reuses the existing on-device recognizer; it populates a text draft rather than streaming microphone audio to the backend. Local installed voice or bundled offline voice speaks bounded sentence/phrase chunks in order; stops on cancellation, new chat or new response segment. Text remains available if audio fails. Intermediate tool-related text can be superseded; it is visibly marked as responding.
- No simultaneous full-duplex voice model, automatic voice interruption detection, or WebRTC at this stage. WebSocket transport can be extended later, but audio transport/voice model capabilities need a separate evaluation.

## Verification and deployment gate

| Scope | Evidence |
|---|---|
| Shared contracts | Zod unit tests for invalid events, malformed tool args and image type |
| Backend | Real local WebSocket test with fake auth/quota/provider, wrong origin rejection, native tool result correlation, SSE UTF-8 chunk parsing, follow-up context and duplicate turn rejection |
| Extension | Mocked permission, tab-scoped capture/region, stale screenshot discard, debugger detach, no tab activation, stale target recovery, denial, uncertain dispatch and TTS queue tests |
| Type/build | Workspace typecheck; backend and WXT production builds; frozen lockfile; Dockerfile updated to copy shared conversation source |
| Chromium | Added a real extension fixture using a fake conversation server and actual debugger capture to check background pixel colour, no activation, reviewed operation denial, follow-up target. Local launch was blocked by the environment (Chrome AF_UNIX socket operation not permitted). Run it on CI; do not treat it as passed until then. |
| Original BA-1 benchmark and live provider | Not rerun against real sites/provider; private test accounts and authorized staging provider required. No accuracy or latency improvement percentage is claimed. |

Deploy backend with existing account mode, exact extension origin and provider model configuration; ensure the Railway edge forwards WebSocket upgrades and existing trusted IP header. Backend health alone does not prove WSS/provider readiness. Exercise the conversation with synthetic pages, then rerun the original ten commands and follow-up variants on the release candidate. Record actual task success, exact side effects, p50/p95 turn and tool latency, provider call count, screenshot availability and clarification rate separately. Do not merge as production-ready merely because the unit tests and build pass.

## Single-interaction cutover

- The production side-panel entry point mounts only the account gate and conversation UI. The old command Workspace, background START/guided/playback dispatch listeners, and unlisted command executor script were removed. The only side-panel utility messages fetch an unsubmitted page draft or show the launcher; the launcher opens the same chat and cannot execute a task.
- The production Nest module mounts health and account controllers; a regression test asserts the retired HTTP planner route returns 404. Coordinate backend and extension upgrades because old packaged clients cannot use the retired API.
- Microphone setup, local speech-pack installation, response voice selection/preview/replay, website access and page-draft review are still available within the conversation. No remote private inference or silent local command fallback is introduced. Local private capabilities are selected before opening WSS and use the same turn, review, cancellation and transcript lifecycle.
- The active Playwright suite covers conversation flow, account gate, website grants and protected surfaces, floating launcher, offline audio and native speech diagnostics. Former command-screen E2E specs are retained in the repository as historical capability/fixture references, not run against the new UI. The old BA benchmark must be ported to the conversation interface and rerun; passing the new suite does not imply parity. Existing core and backend unit tests remain in the test command.

### Workflow migration and pre-merge checks

- Local Gmail: explicit open (reviewed), visible inbox previews, bounded current-page search, reviewed Older-page continuation, and visible application receipt evidence. No automatic opening of unread messages or full-mailbox completeness claim. Protected context stays local until New chat; unsupported local follow-ups return an explicit limitation. Local saved contact details are editable in settings, and reviewed fills are matched/revalidated in the exact document before writing, then independently verified. A saved-profile-filled document is excluded from cloud DOM/vision until it is replaced. Explicit HTTPS background form navigation can chain a reviewed local fill without foreground activation.
- Public: read an exactly observed heading in bounded chunks; read ranked YouTube cards; inspect/play/pause a bound video (play verifies progressing media time and reports mute state); reset zoom; undo one verified zoom/mute receipt; return to the prior verified public navigation source. No generic selector or code tool. The return capability uses the recorded URL, not unverified native history. These in-memory receipts expire with the conversation.
- CI for the previous commit e5b446d passed typecheck, unit tests, build and native audio diagnostic, but 3 of 8 browser tests failed (background screenshot missing, permission checkbox race, and blocked-origin fixture using a protected credential keyword). Addressed the geometry change on debugger attach, added local crop and diagnostics, fixed asynchronous UI state, and corrected the test fixture URL; do not assume the fixes pass real Chromium until the current CI result.
- Updated build-only parser dependency graph to patched domutils 4.1.0 (css-select and upgraded htmlparser2 paths). High-severity audit passed locally; seven moderate and one low advisories remained.
- Active suite: conversation-only UI, browser perception, permissions, account gate, speech, companion, new local and public workflow fixtures, independent Gmail evidence and retained-journal browser tests (40 listed tests). Old command UI specs remain historical, not claims of migrated workflow parity. No real-provider BA-1 success rate, durable task-resumption or full capability parity is claimed. Keep draft until acceptance is met.

- CI at 5e11665 executed all 40 browser fixtures: 37 passed, 3 failed. Permission/blocked-site tests and private Gmail/public section+undo+return fixtures now pass. The downloaded traces identify undefined injection args for the two profile tests and a screenshot discarded after geometry drift. Normalize optional injected args to JSON null, capture a full viewport then crop locally, and retry once against settled fresh geometry. Retain the background pixel assertion. Latest CI must confirm.

- CI at 9c028e1: 38/40 browser scenarios passed, including background screenshot pixels and native speech; two background-form fixtures loaded a real example.org page rather than the controlled route on initial tab creation. The follow-up binds a verified blank tab before navigating; tests explicitly assert the form fixture was served.

- CI at 29658f9 (run 51384968533): 38/40 browser scenarios passed; the two background form cases were blocked by the blank-tab URL check (Chrome omits URL without host access). Restore direct reviewed tab creation and serve the test form over a dedicated loopback HTTPS server mapped only to the fixture domain in the isolated Chromium process. Its ephemeral TLS public key is pinned; no production certificate or permission behavior changes. Assert the server received the request. Rerun required.

### BA-1 workflow extension

The same conversational tool registry includes `search`, `list_items`, `open_item`, `repositories`, `rank_catalog`, `next_catalog_page`, `draft_prompt`, `submit_prompt`, `verify_response`, and scoped `undo_tab_change`. Collection identifiers are bounded in memory, expire after ten minutes and rebind the exact tab, URL, document and item rank before and after review. Ambiguous/tied/missing evidence is not substituted. A verified public navigation stack supports returning to known destinations; Chrome-native history without known destination remains a manual action. Catalog rank covers inspected visible items, not an unobserved global ranking. Public cross-source operations use selected tabs and bounded tool results; protected local results do not flow to the cloud.

Gmail application evidence can advance a maximum of eight verified pages with distinct reviews, deduplicating employer evidence and recording missing/ambiguous coverage. Explicit ambiguous/unread body review is separately authorized and bound to the exact displayed row, route and body. The on-device model (if installed) can reason over public tool results only before cloud dispatch, or answer protected follow-ups over bounded locally obtained evidence without tools. There is no legacy command dispatcher. Interrupted read recovery stores only bounded typed read arguments and document identity in trusted session storage, with existing durable-history opt-in for local storage; after interruption, a user may explicitly request resume of a still-bound read. Mutation replay and reconstruction of lost provider history are prohibited.

BA-01–10 original text and alternate wording plus follow-ups are executed in `conversation-benchmark.spec.ts` with real Chromium, a loopback HTTPS fixture pinned to the server test certificate, and deterministic conversational WSS results. This validates operation sequencing and independent effects, not LLM phrasing accuracy. Do not treat the fixture as a live website/provider benchmark.
