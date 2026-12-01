# Conversation references and verified outcomes

This is a single, scoped follow-up to the verified-task runtime. It uses the existing **Run task** path and does not change the backend contract.

## Conversation reference flow

1. For a supported explicit “first N items” request, the runner checks one visible content group. If the user also requested a search, the runner requires a verified search step before listing results. It does not use a model-generated list as evidence.
2. The exact ordered subset shown is attached to the temporary WorkingChat turn. The record includes stable collection/item IDs, a timestamp, tab and document binding, and SHA-256 fingerprints of source URL and item identity. No titles or URLs are stored in that record. The task panel can show actual titles from the current observation; the note passed to planner context only records the count.
3. Short, explicit ordinal follow-ups, such as “Open very first item” and “Play the last video,” use the last presented collection while it is fresh. They match the originally presented identity to the **current** observation, not the current occupant of the old position. No saved browser element IDs are executable. Reordered items still resolve; changed documents, missing items, duplicates, or expired evidence stop safely.
4. The unified runtime and executor still check the current observation, exact destination, site access, permissions, and applicable approval. The registry never authorizes a new operation by itself. Cloud receives no collection data, titles, URLs, or transcript. Short, unambiguous ordinal lookups are local; broader requests still use the planner.

## Outcome flow

Verified browser actions retain receipts. Read-only completion requirements run separately. When an approved prompt is submitted, the runner records the verified submission before checking the response. It uses a pre-send baseline, the exact user's prompt, and fresh document-bound observations. A completed response and whether it satisfies the user are separate outcomes. Unknown response renderers are unverified, and an old response cannot fill the new response objective. The panel shows what passed, what is uncertain, and what needs review. Accepting the current result does not turn it into a verified result.

Automatic recovery is bounded by the existing task budget. Selective rechecks retain already verified independent requirements; dependency changes invalidate affected outcome evidence without discarding the historical action receipt. A send is never repeated by a read-only verifier. Example diagnostic metadata: `objectiveId=o4`, `requirementId=response_generation_completed`, `verification=uncertain`, `code=OUTCOME_UNVERIFIED`. Diagnostics do not contain page text or prompts.

## Scope and validation

- Implemented: presented-collection ordinal references; deterministic list counts and partial results; verified submission and recognizable AI response lifecycle; objective report and user acceptance; bounded selective read verification and a user-triggered response recheck. The current site policy and permissions are unchanged.
- Deferred: general model-proposed objective decomposition, semantic title/relative references to older collections, ambiguity picker across collections, cross-session continuation, arbitrary side-effectful objective retry, broad response renderer coverage, and automatic content-quality judgments. Unsupported cases must not weaken existing checks.
- Tests separate deterministic unit checks, Chromium fixtures with mocked planners and mocked website responses, and live testing. Fixture success is not proof that the provider or a live website works.
