# Context upgrade acceptance register

This register follows §47 of the supplied Context-Aware, Objective-Driven Agent Architecture Upgrade. A working path or a unit test is not a live pass. See [architecture](CONTEXT-ARCHITECTURE.md) for behavior and [results](BROWSER-BENCHMARK-RESULTS.md) for pinned evidence.

| Plan item | Source-level scope and remaining validation |
|---|---|
| 1. Typed relationships | Conversation, turns, task links, objectives, attempts, and receipts are validated by the journal. Session draft metadata is not a durable page binding. |
| 2. Relevant follow-up retrieval | Relationship and capability-aware selection is local. A contested or unproven reference must clarify; no broad history replay. Review remaining reference cases in BA-1. |
| 3. Historical vs current state | Journal rows are historical; runtime requires fresh observation and document binding for browser actions. |
| 4. Browser resource registry | Same-window and same-document selection, event invalidation, and on-demand policy revalidation. Scoped guide lookup requires a current referent and same-origin link. |
| 5. Authorized public semantics | Structured public search evidence is limited to verified search context; raw DOM, URLs and private page text do not enter cloud context. The narrow provider projection is not a general public-web semantic export. |
| 6. Private processing | Mail, restricted surfaces and drafts retain their local/privacy boundaries. Exact missing-model, payment and page-instruction cases remain tracked in BA-1. |
| 7. Storage-independent contracts | The context journal contract isolates IndexedDB; no remote database or cloud sync is supplied. |
| 8. IndexedDB lifecycle | Migration, transactional receipt storage, retention/deletion and scoped continuation have fixture coverage; reverify on the PR head. |
| 9. Temporary chat | Existing per-window temporary conversations remain supported; history is opt-in and incognito runs are not persisted. |
| 10. PostgreSQL compatibility | Architecture documents a future adapter; a live database is an explicit non-goal. |
| 11. Validated objective graphs | Typed model proposals are checked against user clauses, capability and dependency order. Unsupported explicit objectives stay visible. |
| 12. Supported compound fulfillment | Search/list/open, section reads, and verified draft/send are integrated into Run task. Unverified placeholders remain where no verified capability exists; benchmark each candidate before credit. |
| 13. Scoped actions | Deterministic ordinal reads and media remain observation-bound. Legacy fallback paths still need case-level auditing; do not infer exhaustive scoped authority from the registry. |
| 14. Tab/search allocation | Covered for explicit counts and grounded search chains; exact single-search/recovery cases are reported separately. |
| 15. Replay protection | Journal attempts, authorization and target validation prevent reusing verified/uncertain side effects. Manual actions outside the extension are not exactly-once guarantees. |
| 16. Bounded search observation | Bounded wait and eligible same-document scrolling avoid repeating search. |
| 17. Partial collections | Original ranks and gaps are retained; missing positions do not silently promote later results. |
| 18. Binding targets locally | Exact ranks, supported title/context references and validated result proposals are resolved locally. Unbounded inference cannot grant dispatch authority. |
| 19. List-and-open continuation | Verified list can feed a later mandatory open objective; benchmark distinguishes combined and separate-turn cases. |
| 20. Draft reconciliation | Same-document fingerprint/editor checks precede retries and approved submission. Ambiguous replacement and uncertain dispatch are not automatically repeated. |
| 21. Unfinished draft/submission | Fresh approval claims only the pending send on an opted-in original task with verified draft evidence. Response completion is separately observed, not inferred from clicking Send. Exact head CI must verify the linked workflow. |
| 22. Undo | Actual prior mute and zoom values are verified; scoped undo leaves unrelated settings alone; irreversible effects are not undone. |
| 23. Gmail readiness | Sign-in or unrendered rows are not verified inboxes. Private result extraction stays local; live Gmail is not represented by a fixture. |
| 24. Security boundaries | Case-level privacy, permission, restricted navigation and injection checks must stay enabled. No CAPTCHAs or payment actions are automatically authorized by the benchmark. |
| 25. Completion | Mandatory objectives depend on authoritative receipts; blocked and partial cases cannot count as completed. Review-sensitive content criteria can remain pending. |
| 26. Unit, contract and Chromium | Use the exact GitHub head; previous green fixture counts are not evidence for a newer commit or for all 50 commands. |
| 27. Type checking and build | CI and local checks are reported separately for the exact revision. |
| 28. Dependency audit | Require the exact-head high-severity audit step; do not interpret it as zero findings at every severity. |
| 29. Real provider and live browser | **Blocked:** no approved isolated staging backend, verified staging-only provider setup, and dedicated authorized live test profile. Do not use production as a substitute. |
| 30. Limits | Documentation, ledger and draft PR must disclose partial evidence, supported boundaries and untested cases. No merge, deployment or release without distinct authorization. |

## Subsequent review

See the [PR #28 review follow-up](PR28-REVIEW-FOLLOWUP.md) for the bounded
correctness changes and the unresolved implementation and live verification
requirements. Previous fixture totals refer to their pinned code revision.
