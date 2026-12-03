# Browser Assistant: context architecture integration draft

For current schema v3, architecture and behavior, see [Context architecture](CONTEXT-ARCHITECTURE.md). The initial-slice notes below are kept as implementation history.

## Scope and baseline

Based on main `4856383f` (merged PR #27). This draft implements the first context-persistence slice and a bounded preceding-turn undo. It does not complete the attached architecture plan or change the cloud API. Do not merge, deploy, or publish it as the complete upgrade.

The existing Run task entry point, planner/runtime, TaskState, capability registry, observation bindings, site approvals, mailbox safeguards, and verified outcomes remain the execution authority.

## High-level flow

```mermaid
sequenceDiagram
 participant P as Chrome side panel
 participant R as Existing agent run
 participant J as Context journal
 participant C as Chrome
 P->>R: Submit command with current conversation and turn identities
 R->>J: If opted in, link conversation, originating turn and task
 R->>R: Validate objective and action against existing runtime policy
 R->>J: Commit prepared and dispatching intent
 R->>C: Execute only after persistence succeeds
 C-->>R: Browser evidence
 R->>J: Atomically write receipt and verified objective status
 R-->>P: Report verified, partial, blocked, or uncertain outcome
```

A browser effect cannot share an IndexedDB transaction. An interrupted dispatch remains unresolved. The journal does not treat a missing receipt as permission to retry, and it never replays historical records.

## Local data model and repository

```mermaid
erDiagram
 CONVERSATION ||--o{ TURN : owns
 CONVERSATION ||--o{ TASK : owns
 TURN ||--o{ TURN_TASK_LINK : originates
 TASK ||--o{ TURN_TASK_LINK : links
 TASK ||--o{ OBJECTIVE : contains
 OBJECTIVE ||--o{ ACTION_ATTEMPT : groups
 ACTION_ATTEMPT ||--o| ACTION_RECEIPT : verifies
 TURN ||--o{ ACTION_RECEIPT : executed_in
```

The repository boundary is `ContextJournal` in `core/context/contracts.ts`. The native IndexedDB implementation in `core/context/indexeddb.ts` uses schema version 1 with seven indexed stores. It validates identifiers, objective dependency order and action ownership, and groups related writes into one transaction. Action identity is task ID plus run sequence, which is local protection against redispatch rather than an external exactly-once guarantee. For an operation with no declared objective the journal uses an explicitly unscoped audit row; that row is not successful TaskState evidence.

Version 1 is additive. Existing temporary chat is not imported; prompts, transcripts, site URLs, titles, mailbox data, drafts, form values and model responses are excluded from IndexedDB. Incognito runs do not use the journal. The user can opt in under **More tools**, erase the current chat's records, or clear all saved execution history. Turning persistence off stops new writes; it does not erase existing data. Completed, blocked, cancelled and terminal partial tasks expire after 30 days on the next opted-in run. The 160-task cap stops new durable tasks rather than evicting interruptible or unresolved tasks. Existing saved websites and permissions remain in Chrome local storage.

No new dependency was needed for schema version 1. Native IndexedDB keeps the adapter small. Future storage adapters must preserve the same validation and transactional status semantics; a PostgreSQL adapter and remote sync are not part of this PR.

## Undo flow

```mermaid
sequenceDiagram
 participant P as Chrome side panel
 participant R as Existing agent window lock
 participant S as Chrome session history
 participant C as Active tab
 P->>R: Revert previous changes
 R->>S: Resolve exact preceding turn and conversation
 R->>C: Verify same window, tab, document and after-state
 R->>S: Mark original change set consumed before inverse writes
 R->>C: Restore original values in reverse order
 R->>C: Read back the actual restored values
 R->>S: Mark reversal verified only if all actions verify
 R-->>P: Report restored values or conflict/partial undo
```

Only verified Chrome audio and zoom changes from the immediately preceding completed tab-only turn are reversible. Evidence expires after 30 minutes and only survives for the current Chrome session; starting a new chat clears it. An unrelated turn, closed/replaced document, or manually changed setting prevents undo. Tab creation, navigation, draft writes, content deletion and submissions are not undone. A started but unverified reversal is not retried automatically. No stored undo-target details enter the planner or cloud API.

## Confirmed observations, and remaining milestones

- Existing PR #27 chat notes are not a task/action history, and the local zoom/mute implementations did not retain original values. The previous user turn therefore could not drive undo. This draft links only the immediate previous turn and does not infer task identity from similar prompt text.
- The source still applies a run-wide placement decision in public search and a keyword-order check for YouTube search. Those legacy checks still apply outside a recognized scope. An explicit single search after opening a blank tab now results in one verified search destination in one tab, even if the model offers a different placement. A search after a known navigation binds its engine and placement to the search clause. A sole ordinal open/play follow-up uses the verified search document and existing reviewed navigation or playback capability. The video must show advancing playback before the compound run completes. Other unimplemented objectives remain unverified. The exact live failure sequences still need real Chrome reproduction.
- The dated Gmail scan also accepts a request to list company names as its output format. It still does not navigate through arbitrary Gmail redirects or claim a confirmed submission date.
- The full storage model, migrations beyond schema creation, repository-level interrupted-write reconciliation, wider reference retrieval and task continuation remain unfinished. Existing selective correction, approved-send reconciliation and delegated workflows do not yet participate in the new durable journal.
- Generic objective generation and revisions, per-objective provider selection, general search/navigation replay protection and tab placement beyond the supported scoped routes, semantic page/resource registries, list-and-open continuation, cross-turn draft/submission reconciliation, and the reported live-command matrix remain open. No claim of completing the full architecture or passing live Gmail/ChatGPT/YouTube tests is made.
- Added unit tests cover journal relationships and transition validation, runtime ordering/fail-closed behavior, and stale undo references. Chromium fixtures cover opt-in persistence/deletion and actual verified undo with original nondefault zoom. Check PR CI for the exact tested revision.
- Run `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm audit --audit-level high` and the full Chromium suite. For local extension use, build with `pnpm build` and load the production `apps/extension/.output/chrome-mv3` folder unpacked. No backend deployment is required for this slice.

## Context-aware objective integration

This section supersedes the initial-slice status above. The existing extension runtime remains the only general browser execution engine.

| Plan area | Integrated behavior | Boundary |
|---|---|---|
| Durable records | v1-to-v2 IndexedDB migration adds scoped and time indexes. Pending attempts can be inspected and marked uncertain without a receipt. Old completed records can be evicted at capacity; unresolved attempts are retained. | Persisted metadata does not reconstitute browser permission or approve replay. |
| Retrieval | Explicit references select linked turns, pending answers, and presented collections. Cloud continuity keeps structural aliases and status only. | Ambiguous earlier collections require clarification. No background polling of old tabs. |
| Resource identity | The in-panel registry associates an observed document with its task. Result dispatch rechecks the same permission-checked document and resource binding. | An explicit return can switch to a verified existing tab, but it cannot reopen a historic page or persist raw pages. The registry lives only in the active panel instance. |
| Generic objectives | Versioned v1 models can propose up to 10 ordered objectives for distinct explicit clauses. The extension matches each to real user language, binds local typed arguments and tab placement, enforces existing approval policy, and verifies receipts. | Only the implemented bounded capabilities are executable. Unvalidated or omitted work becomes an explicit unsupported objective. Single-step and already-scoped commands keep their validated paths. |
| Provider routing | Deterministic actions avoid inference. Public step planning uses only the authorized clause plus structural metadata, prefers the on-device provider, and can fall back after a local transport failure. Mail stays local. Visible page excerpts for summary are on-device only. | A private overall request is not forwarded to the cloud just because one step is public. Providers cannot authorize actions. |
| Result verification | Browser code binds observed targets locally, retains original organic positions including gaps, rechecks identity before execution, and preserves playback verification. A complete list can feed a later studied ordinal objective. | No synthetic evidence. Ad, disallowed and stale targets are not promoted. Partial lists report the actual count and can be referenced by displayed positions. |
| Draft continuation | The session records the original editor, approved text fingerprint and possible dispatch before mutation. A later user request revalidates the precise editor and prompts for a fresh send approval; uncertain sends permit only bounded read-only checks. | Does not overwrite existing content, retype, send again, switch to a different composer or store draft text durably. |
| Undo | Explicit mute/zoom references can select a suitable historical record even after an intervening unrelated turn. Restore only matching current values and skip conflicting or invalid bindings. | No navigation, irreversible action, or setting overwritten on mismatch; the original document must be active. |

The Objectives v1 path requires the matching backend version for cloud-only planning. Existing action-planner requests remain compatible; this PR does not change deployment automatically. The permission-checked page and AI fixtures validate browser behavior with controlled providers, not live model quality or website availability. The exact live evaluation still requires an authorized test environment running this build and, for cloud paths, the corresponding backend. General objective revisions across reopened sessions and browser-specific flows outside the validated capability set remain bounded/unsupported.
