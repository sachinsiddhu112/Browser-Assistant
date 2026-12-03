# Browser Assistant context architecture

**Implementation baseline:** Draft PR #28. This is an implementation map, not evidence of live-site verification or a commitment that every desired operation is supported. See [architecture](ARCHITECTURE.md) for extension infrastructure, [context journal](CONTEXT-JOURNAL.md) for integration notes, [context and outcomes](CONTEXT-AND-OUTCOMES.md) for outcome semantics, and [reviewed actions](REVIEWED-ACTIONS.md) for user-approval policy.

## Product and system boundary

Browser Assistant is a local-first, voice-first Chrome extension that converts a user's desired outcome into typed, permitted browser operations. It should continue unfinished tasks when it can verify their current state, preserve progress that has actually happened, and stop at an unsupported or unverified requirement. It is not a remote browser executor. Neither a page nor a provider can grant authority to use a tool.

```mermaid
flowchart LR
  U[User and side panel] --> R[Turn and reference resolution]
  R --> A[Unified runtime and TaskState]
  A --> P[Local policy and provider selection]
  P --> L[Chrome on-device AI]
  P --> B[HTTPS planner backend]
  P --> D[Deterministic capabilities]
  L --> A
  B --> A
  D --> A
  A --> V[Validation and reviewed execution]
  V --> C[Chrome API and permitted isolated-world adapters]
  C --> O[Fresh observation and verified outcomes]
  O --> A
  A --> J[Opt-in local execution journal]
```

### Low-level components and contracts

| Layer | Implementation | Contract and limits |
|---|---|---|
| Side panel | `entrypoints/sidepanel/main.tsx`, `core/working-chat.ts` | Owns user turn, confirmation UI, temporary chat and safe history controls. User approvals are operation-scoped and not transferable. |
| Turn context | `core/context/context-manager.ts` | Classifies and resolves bounded new turns, corrections, clarification answers, and reference-bearing follow-ups. An ambiguous reference is not resolved by guessing. Projection exposes limited structural context, not history in full. |
| Browser resources and catalog | `core/context/resource-registry.ts`, `core/agent/item-catalog.ts`, `semantic-page.ts` | Local page/document binding and eligible observed controls. Ordinals refer to the shown collection; stable evidence and fresh observation bind execution. The active panel's resource registry is not durable. |
| Planner | `packages/shared/src/agent.ts`, extension `planner.ts`, backend `agent-preview.ts` | Versioned objective proposals and typed decisions. Model input is selected for the permitted objective/provider. Models return action kinds and opaque observed references, not executable selectors, scripts, or authorization. |
| Runtime | `core/agent/runtime.ts`, `task-state.ts`, `capabilities.ts`, `outcomes.ts` | Tracks validated objectives, receipts, dependency readiness and attempt limits. Tools receive validated parameters. Browser result, not model wording, determines verified/blocked/partial/uncertain outcomes. |
| Browser execution | `core/agent/chrome-agent.ts`, `semantic-page.ts`, site adapters | Validates owner tab, document, origin, permission and current eligible element. Revalidates after approval before dispatch. Distinguishes verified effect, proven no dispatch and possible effect. |
| Session evidence | `core/context/draft-continuation.ts`, `reversible.ts` | Exact draft and submission bindings, reversible Chrome setting before/after values, and scoped continuity kept separately from durable action metadata. |
| Durable journal | `core/context/contracts.ts`, `indexeddb.ts` | Optional local metadata; transaction boundaries cannot include external browser operations. Missing receipt is not proof that nothing happened. |

## Storage, ERD and repositories

```mermaid
erDiagram
 CONVERSATION ||--o{ CONVERSATION_TURN : contains
 CONVERSATION ||--o{ TASK : owns
 CONVERSATION_TURN ||--o{ TURN_TASK_LINK : references
 TASK ||--o{ TURN_TASK_LINK : scopes
 TASK ||--o{ OBJECTIVE : contains
 OBJECTIVE ||--o{ OBJECTIVE_REVISION : revisions
 OBJECTIVE ||--o{ ACTION_ATTEMPT : groups
 CONVERSATION_TURN ||--o{ ACTION_ATTEMPT : dispatches
 ACTION_ATTEMPT ||--o| ACTION_RECEIPT : may_verify
 CONVERSATION_TURN ||--o{ ACTION_RECEIPT : executed_in
```

Tasks and turns have their own identifiers. A turn-to-task link is not an action receipt; it links conversation provenance to an execution scope. Receipts attach verified actions to the executing turn and objective. Unscoped bookkeeping is not evidence that a user objective succeeded. The journal records originating links and separate correction provenance. A requested retry of a verified-not-dispatched navigation revises only the selected objective and creates a new attempt under the same task. Do not assume arbitrary historical turns can be joined to or resumed as the same execution task. Live page identities, presented collections, and draft evidence are **not** additional IndexedDB stores.

All stores below have key path `id`. Native IndexedDB schema **v3** opens the existing database `browser-assistant-context-v1` without replacing it.

| Store | Indexed fields | Compound indexes |
|---|---|---|
| `conversations` | none | none |
| `conversationTurns` | `conversationId` | `by_conversation_created` |
| `turnTaskLinks` | `turnId`, `taskId` | none |
| `tasks` | `conversationId`, `updatedAt`, `status` | `by_conversation_updated` |
| `objectives` | `taskId` | none |
| `actionAttempts` | `objectiveId`, `taskId` | `by_task_status` |
| `actionReceipts` | `taskId`, `objectiveId`, `executedInTurnId` | none |
| `objectiveRevisions` | `taskId`, `objectiveId` | none |

Upgrades from v1 and v2 to v3 install missing indexes and preserve original objective and turn provenance. The versionchange transaction does not create new execution receipts or replay older outcomes. A failed upgrade must not silently replace existing history. Temporary chat is not imported. Future migrations should be additive where possible and preserve unresolved attempt states.

`ContextJournal` exposes `begin(scope)`, `record(scope,event)`, `finish(scope,status)`, `recent(conversationId)`, `receipts(taskId)`, `pendingAttempts(scope)`, `markInterrupted(scope,attemptId)`, `removeConversation(conversationId)`, and `clear()`. Narrow methods preserve relationship and transaction validation instead of exposing IndexedDB cursors to the runtime. `linkTurn`, `reviseObjectives`, `objectiveHistory` and scoped read methods enforce optimistic task-revision checks. A correction preserves prior attempts and receipts; affected verified dependents can be marked for fresh review, never silently rerun. `recentInterrupted` is a bounded read-only projection across conversations. For opted-in runs, persist dispatch intent before browser mutation; commit verification with its receipt and objective status. Store metadata only. Incognito does not use durable history. Completed/cancelled tasks are eligible for 30-day cleanup; unresolved work is not silently discarded to make room at the task cap. See [journal notes](CONTEXT-JOURNAL.md) for deletion controls.

Session storage is for short-lived, browser-session-scoped evidence; successful submission clears its draft record. It is not a durable transcript store. The session-only draft record authorizes nothing by itself. The metadata journal cannot reconstruct its text or target after restart. Neither repository is sent to a planner wholesale.

## Runtime lifecycle and boundaries

- **Retrieval:** Identify the referenced turn, result collection or task using the current conversation and verified bindings. Prefer direct relationships over topical similarity. Exclude unrelated turns or tabs; ask on ambiguity. Treat historical results as hints, not current actionable elements.
- **Browser resource:** Observe a permitted document on demand. Tab, origin, document and observation identity must still agree at execution. A saved or historical page reference does not restore host permission or resurrect a closed tab. A stale document, revoked permission, blocked origin or mismatched redirect prevents execution.
- **Objective graph:** Supported compound requests receive bounded typed objectives grounded in authorized clauses and dependencies; unsupported required work remains explicit. Typed proposals are mapped to local parameters and placement. Already-completed objectives are not permission for model replays. Outcomes depend on receipts and fresh observations, not chronological chat.
- **Dispatch:** Approve when required, prepare and mark potential dispatch, mutate at most within authorized scope, observe the effect, and commit the outcome. A transport failure after dispatch means possible effect, not safe retry. On an opted-in journaling write failure, stop the consequential path rather than continue without accounting.
- **Recovery:** Retry only eligible pre-effect or read-only checks within bounds. Preserve independently verified objectives. Ambiguous content, possible duplicate submission, a displaced editor, or an unsupported page requires a truthful partial or uncertain report. There is no general recovery that repeats a browser mutation.
- **Provider:** Prefer deterministic steps where implemented; eligible inference can prefer Chrome on-device AI and fall back to cloud under the privacy policy. Mailbox data and private research references stay local. Scope down context to the needed step; a public substep does not make an entire private request public. Host permission, provider disclosure, user intent, blocklist and one-action approval are separate checks. A matching backend can receive up to six sanitized result titles and hostnames from the same verified, explicitly authorized public Google search. This never sends page excerpts or link URLs. With an explicitly requested relevant or official result objective, the model may suggest one eligible alias; the user reviews the exact destination before it opens. The system verifies navigation, not the publisher’s claim to be official.
- **Untrusted content:** Page text, titles, snippets and proposed results are observations, not higher-priority instructions. Model outputs use shared contracts and are validated again against current action scope before crossing into Chrome. Do not disclose raw transcript, DOM, actionable URLs, private form values, authentication or payment data to the cloud.
- **Compatibility:** Existing cloud planner routes continue to use validated envelopes; negotiated capabilities and optional context do not imply executor authority or support. Use extension/backend versions with matching shared request and decision schemas for new paths. Earlier clients should not be expected to support newer objective fields. Do not confuse a staging contract probe with actual site behavior.

## Sequences

### 1. New compound task
```mermaid
sequenceDiagram
 actor U as User
 participant R as Runtime
 participant M as Permitted planner
 participant J as Local journal
 participant B as Browser
 U->>R: Open a site and do a supported follow-up
 R->>M: Bounded clauses and safe structural context when needed
 M-->>R: Typed objective proposals
 R->>R: Ground clauses, placement and dependencies
 loop Each eligible objective
  R->>B: Observe and verify target
  R->>U: Request scoped approval when required
  R->>J: Record potentially dispatched action if opted in
  R->>B: Execute and observe outcome
  B-->>R: Fresh evidence or uncertainty
  R->>J: Record verified receipt or unresolved status
 end
 R-->>U: Report verified work and remaining limitations
```

A partial list can be explicitly rechecked once on the same active document. This recheck never scrolls, reruns the search, or replays another objective; it can add verified ranks but cannot change earlier verified identities.

A public Google search executed in the current run can collect rendered results below the viewport. If the requested list is short and the eligible results form a contiguous prefix, the list verifier may scroll down at most twice on the same verified document and reobserve without rerunning the search. It rejects changed ranks instead of merging incompatible snapshots. This does not enable automatic scrolling on unrelated sites or private pages. If the page does not reveal the requested count, the verified partial list remains partial.

### 2. Contextual follow-up
```mermaid
sequenceDiagram
 actor U as User
 participant C as Context resolver
 participant S as Scoped local context
 participant R as Runtime
 U->>C: Refer to an earlier turn or result
 C->>S: Read linked recent context and binding
 alt Unique eligible reference
  C->>R: Resolved reference, not historical authority
  R->>R: Revalidate target and current capability
  R-->>U: Verified result or safe blocker
 else Missing or ambiguous
  C-->>U: Ask what the reference means
 end
```

### 3. Undo previous browser changes
```mermaid
sequenceDiagram
 actor U as User
 participant R as Runtime
 participant J as Session reversal record
 participant B as Browser
 U->>R: Revert the preceding supported changes
 R->>J: Resolve prior eligible turn in the same scope
 R->>B: Check current tab/document and expected after-values
 alt Same state and no prior reversal
  R->>J: Claim reversal before mutation
  R->>B: Restore captured values in reverse order
  R->>B: Read back restored values
  R-->>U: Verified reversal or partial/uncertain
 else Conflict or stale
  R-->>U: Explain why no reversal occurred
 end
```

Only supported Chrome mute/zoom state is reversible. A manual change is not silently overwritten; navigation, drafts, deletions and submissions are not undone.

### 4. Select a search result
```mermaid
sequenceDiagram
 actor U as User
 participant R as Runtime
 participant C as Local catalog
 participant B as Search page and browser
 U->>R: Open the first item you showed
 R->>C: Resolve ordinal in the presented collection
 C->>B: Observe fresh eligible entries in the bound document
 C-->>R: Unique local match or stale/ambiguous
 R->>R: Recheck placement, permission and destination
 R->>U: Ask approval where required
 R->>B: Open verified destination once
 B-->>R: Destination verification
```

### 5. Reconcile an uncertain draft
```mermaid
sequenceDiagram
 actor U as User
 participant R as Runtime
 participant S as Session draft evidence
 participant E as Bound editor
 U->>R: Approve entering this draft
 R->>S: Prepare binding and mark possible dispatch
 R->>E: Enter approved text once
 E-->>R: Outcome uncertain
 R->>E: Read original eligible editor in the same document
 alt Exact approved text at original editor
  R->>S: Verify existing draft state, not causality
 else Changed, replaced or ambiguous editor
  R-->>U: Stop without overwriting or repeating
 end
```

### 6. Continue a prompt submission
```mermaid
sequenceDiagram
 actor U as User
 participant R as Runtime
 participant S as Session continuation
 participant B as Original browser tab
 U->>R: Send the draft
 R->>S: Resolve only the scoped, unexpired continuation
 R->>B: Revalidate original tab, document and approved editor text
 R->>U: Ask for new send-specific approval
 U-->>R: Approve this submission
 R->>S: Claim at most one dispatch
 R->>B: Submit once
 R->>B: Separately check submission and response evidence
 R-->>U: Report verified, pending, or uncertain state
```

A previous draft approval is never authorization to send. An uncertain send exposes only read-only checking; it is not eligible for another click. Supported adapters require their own observed submission and response evidence. A completed response is not the same as user acceptance.

When execution history is enabled and the original draft has a matching durable receipt, a newly reviewed send claims only the pending send objective on that task. The later turn and dispatch intent are recorded before the Chrome click. A verified submission receives a receipt on the same task; the runtime separately attempts a same-document read-only response check. Other pending objectives stay open. A possibly dispatched write never gains replay authority through this claim.

### 7. Navigation invalidates historical context
```mermaid
sequenceDiagram
 participant B as Browser
 participant C as Local resources
 participant R as Runtime
 actor U as User
 B->>C: Document changes or permission is revoked
 U->>R: Open an item from the earlier view
 R->>C: Resolve proposed historical binding
 C->>B: Check current document, permission and eligible items
 B-->>C: Binding is stale
 C-->>R: No executable target
 R-->>U: Return to the original results or list again
```

The check must also reject stale bindings when no usable lifecycle event was observed.

### 8. Review an interrupted browser action
```mermaid
sequenceDiagram
 actor U as User
 participant R as Runtime or explicit history review
 participant J as Local journal
 participant B as Original document
 R->>J: Persist dispatch intent before external effect
 R->>B: Execute allowed operation
 Note over R,J: Execution stops before a durable receipt
 U->>R: Explicitly review the interrupted attempt
 R->>J: Read pending metadata and preserve uncertainty
 alt Supported same-session read-only binding still exists
  R->>B: Check original evidence without dispatch
 else No current evidence, including after a restart
  R-->>U: Show possible effect and request manual context
 end
 Note over R,J: No synthetic receipt or automatic replay
```

After opting into execution history, **More tools → Review unfinished tasks** inspects stored operation types and receipt counts across browser restarts. An unfinalized task may still be running in another window. The history view itself is read-only.

A finalized incomplete task with a unique ready read-only objective (page summary or a list of current public page items), verified dependencies and no unresolved attempts can be continued explicitly. The user picks the task, opens the intended page, restates the matching read, and presses **Run task** to authorize the current active page. No historical URL or text is looked up. The journal claims that task atomically under a new linked turn, records only the existing objective, and preserves prior receipts. The active tab and document are checked from scratch. A summary uses bounded fresh on-device evidence; a list reads the current page without running a search or scrolling. If other objectives remain, including a later write, the task stays partial after the read is verified. The next eligible read requires a separate selection and fresh command. A pending write never becomes executable through read-only continuation. A resumed attempt cannot write to a page, send a message, navigate, or adopt another unfinished objective.

Neither the history view nor this scoped continuation can rebuild prior browser bindings or reconcile a possible historical side effect automatically. Unresolved external writes and active tasks remain blocked from continuation.

## Future PostgreSQL synchronization

Keep local execution ownership even if a future authenticated NestJS service stores sync-eligible metadata in PostgreSQL. Introduce a sync adapter behind repository contracts with revision-aware writes, device-scoped identity, unique operation IDs, tombstones and explicit conflict rules. Start with sanitized metadata and user-controlled export/deletion; local-only browser bindings, credentials and drafts are not sync records. A database commit cannot make external Chrome operations exactly once. No account, server database, migration to PostgreSQL, or sync client ships here.

## Verification and known limits

Use the [50-command benchmark](BROWSER-BENCHMARK.md) to report fixture, provider, and live-site results separately. Run shared/backend/extension type checks and unit tests, the production build, the full Chromium fixture suite, and high-severity dependency audit; see [CI](CI.md). Unit coverage should exercise migration/transition boundaries, stale references, dispatch claims, scope and privacy. Chromium fixtures exercise the model/extension/browser contracts with controlled pages and responses. Live browser verification and real provider verification are separate from tests against synthetic fixtures; report each with revision and deployment evidence, and do not infer either from green CI.

A supported visible-page summary can require an exact point count (one through eight). The on-device model receives a bounded excerpt, the runtime checks the number of distinct returned points and rechecks the excerpt before reporting completion. For an explicitly named section, it also supports a unique rendered heading and bounded prose before the next peer heading, including rendered content below the viewport. Explicit paragraph requests extract a bounded number of rendered paragraphs under the verified heading without inference. An ordinal summary selects a rendered peer section under one content root and uses only its own bounded prose. It refuses ambiguous, hidden, or displaced evidence. For an explicit find-section command on an eligible HTTPS page, it can scroll up to two times on the same active document and recheck the named heading. It never follows links, expands controls, or exports section text to cloud inference. An explicit summary retry is limited to a fresh read of the same document; it does not scroll or replay another objective. Continuation is bounded to the same-session draft and explicit read-only summary and current-page list paths rather than a universal resume mechanism. General cross-tab/page replay, unrelated-task merging, stale editor replacement recovery without trusted identity, background inspection of arbitrary pages, and automatic recovery of uncertain external effects are unsupported. Native local AI is subject to device capability. Private or signed-in sites require permitted observations and explicit review where appropriate. This document does not authorize merge, deployment, publication, or real external submissions.

### Follow-up after the PR #28 review

A saved list or summary can continue only when its slot has an earlier objective
fingerprint and the new command independently matches the original criteria and
fresh document. The fingerprint uses a browser-session key and does not persist
the page address, document identifier, heading, or prompt. Opt-in history can
therefore bind a read across side-panel reloads. After a full Chrome restart,
the user can reopen the same eligible address and reissue the same read. A
separate profile-local keyed resource proof checks the exact address and
criteria only in a different browser epoch. No saved address is reopened and no
browser identity is carried across a restart. Unsupported or mismatched
continuations leave the original graph unchanged.

The execution journal requires same-revision evidence to save completion even
for initial graphs. Session mute and zoom history records individual verified
changes and inverse attempts; independent changes remain available after a
selective reversal. See the [review follow-up](PR28-REVIEW-FOLLOWUP.md) for
integration points and still-open work.
