# PR #29 — Structured intent and objective composition

Base: merged PR #28, main 6f532dd9c2edb26f549832891a3f1284f7136733. This is an incremental draft, not a completed architecture upgrade.

## Phase 0 — Baseline stabilization

- **P0-READ-CHAIN:** At `c876f10726c9417740d4f7df6e1bfd2fe5030c73`, [CI run 47358120080](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47358120080) passed the targeted Chromium suites and reported 228 passes and two failures in the full suite. Both failures occurred when `session-read-resume.spec.ts` replaced the eligible paragraphs in the saved document with a bare text node. The Run task page reader (`page-discovery.ts`) inspects rendered paragraphs, headings and links. The temporary and durable long-chain fixtures now keep the test content in rendered paragraphs, with the continuation, final outcome and no-repeat-navigation assertions preserved. See the replacement commit's checks for rerun evidence.

## Original Phase 3: deterministic execution

The [capability execution matrix](PR29-DETERMINISTIC-EXECUTION.md) maps the Run task path, registered executors, independent checks, permitted inference and unsupported boundaries. The registry now schedules locally known actions and the runtime revalidates typed resources after reservation. Provider calls record structural reasons. Use the exact-head checks and the Chromium fixture artifact for acceptance; no live provider claim is made here.

## Original Phase 4 — Context isolation and reference resolution

- Run task resolves topic-qualified earlier collections against the authored topic before loading history. Same-topic collections remain ambiguous, and an unmatched topic cannot authorize a different list or a replacement search.
- A qualified reference carries the verified collection and structural continuity only. The selected item still has to reconcile with the live source document and stable collection identity.
- Earlier-list choices show availability, public hostname, time, size and a bounded description where eligible. The one-shot picker accepts an available numbered or uniquely named option and expires after five minutes. A new side panel requires a fresh request.
- Evidence is tracked in the PR's exact-commit checks. Supported indirect read references require a verified earlier read. A retained read followed by an authorized public search in another tab can target the original tab for a final mute setting using its verified page receipt. On reload, an interrupted picker explicitly asks for a fresh request and grants no selection authority. Live acceptance requires an authorized isolated browser and matching provider environment.

## Original Phase 5 — Navigation provenance and restoration

Verified item navigation is retained as a bounded conversation-local graph keyed by exact tab, document and route fingerprint. Edges carry the producing objective, revision, action receipt, placement, item identity and applicable collection identity. A simple return uses the immediate verified edge. An explicit Google, YouTube or public-search return can follow up to eight eligible edges and revalidate the entire path before a registered restoration dispatch. A retained source is activated only with fresh permission, route and document proof. Reviewed same-tab catalog reopening and constrained public search replay continue to use their existing guards.

Historical page requests resolve by an exact recorded resource ID or address, matching title, or verified source relationship. Competing references require a user choice. The extension reuses a retained document when it still matches the recorded route. For a closed tab or a tab that moved to another route, the extension can ask to reopen an eligible verified public address in a new tab. It checks the session record, expiry, address fingerprint, origin access, and current document again before opening and verifies the exact landing before reading. Same-address document replacements require a fresh request. Permission and origin policy changes invalidate replay records.

Coverage includes the related cross-tab search chain, retained documents, reviewed reopening after navigation and closure, expiry, permission invalidation, and ambiguous titles. Live-site acceptance requires an isolated browser with access to the public destination.

## Original Phase 6 — Generalized item discovery

The extension uses document-bound catalog discovery for supported search, media and public links or cards. Ordinal evidence preserves physical list boundaries, missing positions and verified overlap across bounded viewports. Named discovery uses exact labels or bounded descriptive evidence linked to one rendered card. Descriptive actions still require review and a fresh target check.

Explicit ranking on the current page supports exact visible product prices in one currency and visible repository star counts. A second observation must match the ordered identities and attribute values of the first. Reports identify the inspected collection and stop on ambiguous winners, competing collections, missing comparable evidence or drift. Rankings cover inspected items only.

## Original Phase 7 — Search and discovery

Public web search, website-native search and current-document find remain separate execution paths. An exact, user-named website suggestion must be a unique rendered link from the verified search widget. The extension reviews the address, rechecks the original input, list and option identities, then verifies the exact destination after one navigation attempt.

Section discovery accepts rendered headings and landmarks, including bounded reordered terms when they give a unique match. Counted summaries bind each claim to a bounded source excerpt and retain a fingerprint alongside the typed summary receipt. Verification checks source stability, term support, numbers and polarity. Extractive summaries bind selected sentences to freshly verified paragraphs. These checks do not establish unrestricted factual entailment.

## Original Phase 8 — Progressive Gmail evidence

The extension first uses date-qualified rendered rows and deterministic body evidence. For an already expanded or individually approved message that remains unresolved, it can ask Chrome’s on-device model to identify an application receipt and its employer from bounded excerpts. It verifies the returned excerpt indices, explicit hiring-organization field and receipt wording, and rereads the original account, thread and evidence before using the result. Unsupported or conflicting claims remain unresolved. A model cannot authorize opening messages or changing mailbox state. Coverage remains limited to inspected rows, pages and bodies.

## Original Phase 9 — Completion and selective recovery

Objective reports require valid evidence for verified claims, including the current revision for read evidence. Invalidated dependencies cannot contribute to a completed result, and a clarification can preserve already verified objectives. Accepting an incomplete result does not change the verified count.

An exact reviewed current-tab navigation can be reconciled after a lost Chrome acknowledgement by observing the same tab and a fresh document at the approved public address. This path does not navigate again. Pending read continuation, corrected dependency binding, and transcript verification retain their existing guards. Uncertain external writes remain ineligible for replay.

## Original Phase 11 — Diagnostics and acceptance metrics

The structural diagnostic export records planning mode, candidate count, dispatch admission, authorization stops, operation timing, and elapsed Run task time. Time waiting for user review is included in elapsed Run task time. Deterministic invocation timing is separate from planner timing. Payload size measures the serialized request where the caller instruments it.

CI reports each acceptance counter with its measured fixture count. Controlled evidence is derived from explicit assertions in clean passing fixtures, including selective recovery, wrong targets, and unexpected effects. A missing measurement is null. Live-browser fixture verdicts are recorded separately. The offline provider contract fixtures do not supply real-provider measurements.

## Original Phase 12 — Final acceptance evidence

The exact-head GitHub Actions artifact records the tested commit and reports controlled fixture verdicts, original primary command outcomes, novel composition outcomes and the separate live public smoke. The acceptance summary refuses a build-identity mismatch. Missing or ambiguous required controlled sample evidence fails the CI evidence step. The historical BA-1 ledger remains in [BROWSER-BENCHMARK-RESULTS.md](BROWSER-BENCHMARK-RESULTS.md).

| Requirement | Evidence and status |
| --- | --- |
| R1–R4 | Tab setting, selective undo, new-tab search and verified earlier-result restoration are covered by tab, context journal, ordered-plan and search follow-up fixtures. |
| R5–R7 | YouTube sequencing, below-viewport ranks and typo variants are covered by ordered-plan and visible-item Chromium fixtures. |
| R8 | The original Gmail primary case reports its uncertain pagination stop. A separate delayed-page fixture verifies bounded completion. |
| R9–R11 and R15 | Search follow-up and intent-reliability fixtures check confirmed result position, independent new searches, and competing earlier collections. |
| R12–R14 | Section-summary, native-search, and visible-item fixtures check five grounded points, current-document search scope, and missing results. |
| Novel compositions | NC-01–NC-12 are published in the same artifact with the verified and required objective counts for each executed fixture. |
| Real provider and original live commands | Blocked pending an authorized isolated Chrome profile, dedicated accounts, and a permitted staging backend at the same revision as the extension. The public Example Domain smoke has narrower scope. |

The previous Phase 11 head had eight completed primary commands. BA-06 was uncertain and BA-07 remained under review for semantic response criteria. The Phase 12 artifact recomputes these outcomes from its own checkout. Evidence for real-provider or full live-command acceptance is still required.

## Current acceptance register (expanded review)

This table is authoritative; the entries below it preserve earlier development and test evidence. “Partial” means that the listed paths are integrated, not that the full product requirement has passed. The previous known green SHA is `0397bdc3378665da8ccbcee6d4b3887f6dade614` ([Actions run 47287408402](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47287408402)): 160 Chromium fixtures, 633 unit and contract tests, offline staging contract fixtures, typecheck, build, and high-severity audit. For this checkout, follow [the PR checks](https://github.com/sachinsiddhu112/Browser-Assistant/pull/29/checks) and the artifact's `tested-commit.txt` / `fixture-metrics.json`. Evidence for a prior commit does not qualify a later one.

| ID | Status and actual runtime integration | Authorization and verification | Regression evidence and remaining gap |
|---|---|---|---|
| 1 · Semantic intent | **Partial.** `objective-authority.ts` still handles clear deterministic inputs first. In Run task, `semantic-ordinal.ts` uses a strict shared interpretation for one unfamiliar current-page item command when four independent request anchors establish the action, rank, target and scope. Existing source-spanned read-only reflow remains available. | The model can neither change quantity/placement nor grant a new capability. The item route checks the original document, obtains exact-target review, and verifies the existing tool effect. No planner content leaves the device on this lane; deterministic commands avoid the model. | `semantic-ordinal.spec.ts`, authority and shared contract tests. General unfamiliar multi-effect graphs and unrestricted conditional predicates remain unsupported. |
| 2 · Typed composition | **Integrated for supported capabilities.** Declared, discriminated inputs and receipt views bind search results, sections, heading/paragraph evidence, comparison, playback, submission and undo to verified producers. Run task can compose separately authored reads on an explicitly selected retained page, consume its verified list for a final item action, or use verified section evidence to search a separately authorized destination. | Retained chains consume a freshly verified page from the original conversation, tab, route and document; every document consumer stays pinned to it. Derived Google and YouTube queries require a matching validated destination/transform and exact user review for page-derived content; recheck the evidence immediately before dispatch. Reissued read evidence does not restore effect authority. | Shared objective input contract, retained-source graph/context/Run task and section acceptance fixtures. Only registered capabilities and their compatible evidence classes compose. Unrelated historical resources, arbitrary export of page or model text, and replay of corrected writes are therefore not supported. Check the exact-head CI artifact for evidence. |
| 3 · Continuation and recovery | **Partial.** `session-read-resume.ts`, the session relationship store and IndexedDB claim logic preserve up to three pinned same-document reads across reloads under the documented eligible graph shape. Run task takes the next explicit read, not the original navigation. | Each pin remains scoped to the original task, exact document, current revision, conversation, position in the dependency chain and expiry. Temporary and durable modes share the no-replay boundary. | Session/journal unit tests plus `session-read-resume.spec.ts` and journal migration fixtures. Arbitrary branches, interrupted writes and recovery that needs a new browser effect are not automatically replayed. |
| 4 · Item discovery | **Partial.** `named-discovery.ts` and Run task use an exact-source, capped nested viewport lane for two sequential verified lazy appends. The separate reviewed Load More path and stable rank/recycler handling remain. | Continuation requires a stable ordered identity prefix, same stable viewport and document; no third scroll or unrelated expansion. List ambiguity, changed anchors and missing rank stop without substitution. Verified playback remains separate from arrival. | `staged-catalog-discovery.spec.ts`, `nested-discovery.spec.ts`, ranked, media and catalog tests. Arbitrary recycled layout, open-ended ranking and unknown pagination remain unsupported. |
| 5 · Native search and sections | **Partial.** `native-search.ts` and `scripted-site-search.ts` independently support same-origin GET and narrow live search, including headingless ARIA-labeled results. Bounded local and reviewed same-origin section discovery stays separate from public search. | One authorized live input; an exact query label alone is insufficient. The list must change or expose a verified empty result and stabilize on the original document. No public fallback. | `native-search.spec.ts`, scripted search, section and summary tests. Arbitrary keyboard/button/route-changing interfaces and independent semantic summary quality remain open. |
| 6 · Gmail evidence | **Partial.** `private-mail.ts` and Run task locally classify candidate rows and dates, report contradictory evidence and preserve preview/unchecked coverage through individually approved body review. Bounded delayed paging can settle only the original Older click. | Exact account, mailbox, document and thread identity; no bare time as today's date, no guessing from sender, no new unread open without approval, and no cloud processing. | `intent-reliability.spec.ts`, `open-mail-evidence.spec.ts`, and isolated DOM tests. No comprehensive mailbox coverage, Gmail-native narrowing, or general on-device body interpretation. |
| 7 · Resource graph | **Partial.** Resource registry and navigation provenance protect scoped returns. Run task can compare headings from two explicitly numbered live public tabs without activating either. | Exact current tab positions and document identity, same window, existing permissions, two matching heading observations, and independent typed read proofs. No private/arbitrary history replay or active-tab substitution. | Registry/provenance tests, `public-page-return.spec.ts` and `tab-comparison.spec.ts`. Arbitrary historical-reference composition remains open. |
| 8 · Dispatch ledger | **Partial.** `SessionAttempts` and runtime cover registered and selected nested operations. The legacy background relative-tab switch now pins the source and intended target; read-only reconciliation of a lost callback observes the actual activation. | One reserved attempt, recheck order and exact documents before invocation, distinguish no dispatch from possible effect, no automatic repeat. | Runtime, cancellation, named-navigation, and `router-switch-accounting.spec.ts`. Audit of remaining legacy/standalone and nested effects is not universal. |
| 9 · Diagnostics and metrics | **Partial.** The structural export distinguishes public summary requests from planner requests; the Chromium collector requires one explicitly marked primary sample per original command and separates Gmail variants and fault injections. | No raw query, page/mail text, private URL, transcript or form value. Only the actual outbound approved summary body size is counted. Missing or duplicate evidence makes the original rate unavailable. | Diagnostic unit tests, section-summary fixture, and collector tests. Suite-wide unauthorized/duplicate, latency and uninstrumented-provider metrics remain unknown where not measured. |
| 10 · Acceptance | **Partial** for controlled regression; **blocked** for live/provider acceptance. The checked-in BA-1 ledger and novel fixture tests remain, with new Run task and fault fixtures. | Only verified original primary outcomes count. A passed test with an intentional safe stop is not a completed command, and a synthetic site does not certify real behavior. | Current exact SHA comes from Actions evidence. Live acceptance needs an authorized isolated Chrome profile and accounts, a matching extension/staging backend, and enabled on-device and permitted cloud providers. No personal mail or production sites used as experiments. |

### Submission-cutoff implementation register

These additions update the current statuses above; all ten plan phases remain partial until their remaining boundaries are closed. For checks, use the exact PR head's Actions jobs and artifact. This register is implementation evidence, not an assertion that a running or earlier job passed for this checkout.

| ID | New Run task / extension integration and verification | Scope not certified |
|---|---|---|
| 1 | `objective-authority.ts` and `chrome-agent.ts` accept a bounded on-device reflow of a mixed public read/effect request. Each instruction must independently match the original, in order and without unconsumed clauses; all steps validate before any effect. Existing explicit deterministically compiled commands still bypass planning calls. Novel compound and direct Run task tests cover independent effects, rejection of an added operation, keeping source-bound searches off public providers, and a bounded exact-heading predicate that gates only an explicitly requested mute/unmute. | General unseen grammar, arbitrary eligible capability combinations and arbitrary branching are not implemented. |
| 2 | The related public video-search chain explicitly consumes both a just-verified section proof and a separate allocated new tab. `section-source-proof.ts` rechecks original tab, document, route, permission and digest before use. The search term is grounded in the original user-authored heading, not private or model-produced page text. The on-device reflow lane requires a specified Google or YouTube engine for public search and never upgrades a current-page or site request to public search. Test: section source proof and novel compounds. | No general binding over arbitrary resource graphs or arbitrary derived excerpts. |
| 3 | `runtime.ts`, `session-read-resume.ts`, and the context journal keep the earliest unresolved exact-page read pin while eligible, explicitly independent sibling reads finish; an exact saved pin can resume without repeating verified siblings. Separately verified corrected navigation can rebind eligible revised read chains in either history mode. Covers temporary and durable history with reload fixtures. | Only supported read graphs are resumed. An interrupted durable pre-dispatch read requires exact current-page and ancestor receipt proof; uncertain effects are never replayed. The continuation display and structural diagnostics keep the original objective and current revision. |
| 4 | `item-discovery.ts` and `named-discovery.ts` let exact descriptive selection use a visible, same-card ARIA description on an eligible link. The physical catalog group, eligible link and description membership must survive expansion and final review; cloned or unrelated DOM groups cannot inherit an old ordinal binding. With separate approval, standalone named lookup can move one same-origin numbered page only when the rendered catalog, exact reciprocal pagination links, and new document all verify. No navigation replay. See nested DOM, named item and catalog pagination fixtures. | General criteria/ranking and recycled catalogs remain unavailable without trusted identity and order. |
| 5 | `scripted-site-search.ts` has a separate, reviewed keyboard-submit lane for a unique eligible explicitly search-hinted textbox; one Enter only. Dynamic and GET paths require visible new or exact-route query-associated results or an unambiguous empty result. A reflected heading with stale or absent result evidence is not completion. See `native-search.spec.ts`. | Reviewed same-document SPA search is limited to the unchanged path with exactly the authorized query; no arbitrary route changes, autocomplete selection, automatic public fallback, or generic qualitative summary certification. |
| 6 | `gmail-native-narrowing.ts`, Run task and the session ledger can use a separately approved date-only query within one pinned Gmail account/document and re-observe fresh result rows before narrowing. Bound review then rechecks exact filtered mailbox/thread; unread opening has its own approval. Reconciliation never repeats search. Dates, preview/body evidence, and provider-free extraction remain local. See `gmail-native-narrowing.spec.ts`. | Bound results are not mailbox-wide completeness; arbitrary Gmail layouts, general private body semantics and live Gmail are not certified. BA-06's intentional uncertain primary remains distinct from its positive delayed page case. |
| 7 | `retained-source-read.ts`, navigation provenance and Run task can activate a verified historical page or return to an exact retained predecessor, then perform the typed requested read. Explicit Google or YouTube source labels must match the actual verified source. An uncertain activation is reconciled without repeating it; stale or ambiguous source proof does not authorize another page. See `retained-source-read.spec.ts`. | Arbitrary historical/cross-tab graphs and unknown addresses do not gain authority. |
| 8 | Guided and saved profile fills revalidate exact field/form/route and independently read all approved values back after dispatch. Reviewed playback separately reserves and verifies navigation and actual playback, reconciling missing acknowledgments without another effect. Reviewed links require an exact new document even without a dependent step; temporary public address lookup verifies its separately reserved cleanup and never closes a replaced or newly active tab. See the [effect audit](PR29-EFFECT-AUDIT.md). See `reviewed-form-accounting.spec.ts` and `extension.spec.ts`. | The universal audit of every nested/legacy effect is still open. |
| 9 | Structural diagnostics report sampled stage timing, retained nested discovery cost, attempt conflicts and payload sizes only where instrumented. Benchmark artifact shows coverage for each primary-case counter and uses null for no measurements. No page or mailbox content enters those measurements. | No universal correctness, unauthorized/duplicate effect, recovery or latency rate can be inferred for uninstrumented paths. |
| 10 | New Chromium coverage exercises successful scoped effects and failed identity/authority checks. BA-07 now independently checks supported plain X-weighted lengths against [twitter-text v3](https://github.com/twitter/twitter-text/blob/master/config/v3.json) locally, including NFC and CJK; URLs, emoji and complex layouts remain review-only. Semantic wording remains under user review, so BA-07 is not counted as completed. | This is not 10/10 original command acceptance; live-provider/browser verification still needs authorized, commit-matched staging. |

### Continued implementation after the cutoff

- **Counted summaries:** The Run task path now checks each point for minimum lexical grounding against a freshly verified source excerpt, including literal numeric anchors and separately grounded sentence tails. It rejects same-count unrelated model output without displaying it or marking the objective complete. This is a conservative relevance gate, not proof of factual entailment; unfamiliar paraphrases can remain unverified. See `summary-grounding.test.ts` and `section-summary.spec.ts`.
- **Typed composition:** A later related public search can consume the original verified named-section output and a separately allocated tab across individually verified bounded local reads or tab settings. It checks the written dependency chain and revalidates the source content, document and permission; intervening navigation, competing allocations or stale evidence stop the search. The user-authored heading remains the only derived query basis. See `public-graph-runtime.test.ts` and `section-summary.spec.ts`.
- **Gmail:** Local application body evidence also understands visible native definition-list fields when employer and a positive receipt status share one application record and the message date is independently verified. Hidden, nested, linked or conflicting fields supply no verified employer. Unread approval and bounded account/thread checks are unchanged, and there are no provider calls. See `private-mail.test.ts` and the expanded-thread browser fixture.

### Next-batch changes and limits

| ID | Runtime integration and checked behavior | Remaining boundary |
|---|---|---|
| 1–2 | Exact heading discovery can produce a typed local heading receipt for a second bounded paragraph quote. Familiar, explicitly separated instructions stay deterministic; the unfamiliar connective may use on-device structured reflow. Request spans bind both clauses independently. The consumer verifies the same public route, document and exact rendered heading-node witness, without navigation or provider page input. | Only exact heading identity and literal bounded quote counts are supported. This does not grant arbitrary semantic predicates or writes. See `semantic-heading-flow.spec.ts` and authority/receipt tests. |
| 3 | Selective recovery can keep an explicitly separate verified read when an earlier pure read missed. While it is unresolved, later effects stay pending; eligible follow-on reads cannot use scroll or section navigation. Manual durable history claims bind the exact task, conversation turn, objective and revision. | Does not resume later browser writes or arbitrary graph branches. See the session continuation, runtime and IndexedDB fixtures. |
| 4 | A ranked ARIA list can use one pinned enclosing scrollport rather than owning its own scroll. The observer clips candidates to the actual viewport and checks each visible anchor and the exact group before the bounded move. | Unknown or competing scrollports and stale anchors do not fall back to moving the document. See `wrapped-ranked-catalog.spec.ts`. |
| 5 | A separately approved native Search button may receive one exact query. The Run task handler and `scripted-site-search.ts` recheck the blank textbox, one exact native button and result landmark right before dispatch, and require fresh query-associated rendered results. | No automatic choice from autocomplete, submitted forms, general Enter interactions or SPA routes. Uncertain results are not retried. See `native-search.spec.ts` and the scripted search unit cases. |
| 6 | An explicit request to inspect visible, already-expanded application confirmations in the currently open Gmail thread reads at most three stable messages, each with its own visible date evidence. The path does not click, expand, change routes or infer at a provider. | A folded or unread candidate never becomes an authorized body read from a list-row style. Unknown dates, hidden content and messages past the bound do not count. See `open-mail-evidence.spec.ts` and isolated Gmail DOM tests. |
| 8 | The legacy background zoom path independently records per-tab scope preparation and the zoom factor. One verified preparation receipt is needed before the factor write; already verified tab-scoped settings skip the preparation. | Preparation that may have changed settings but cannot be verified stops the factor write and is not replayed. Unified setting/undo behavior is unchanged; further legacy audit is still open. See `router-zoom-accounting.spec.ts`. |
| 8 · Research | The public research lane reserves separate create and dependent navigation effects for one grounded search and up to three individually reviewed sources. Each landed document and its reviewed source are rechecked; a lost acknowledgment cannot trigger another browser call. | Exact read evidence is pinned to the approved source. The standalone application finder and other legacy effects still require a separate audit. See `research-accounting.spec.ts` and the research dispatch unit tests. |
| 9–10 | The fixture collector attaches `NC-01`–`NC-11` outcomes and actual verified objective counts from the novel Run task suite. Novel controlled outcomes have their own artifact section, distinct from the ten original commands. | Missing or duplicate case evidence is explicitly unknown; no inferred pass rate for live commands or unmeasured metrics. |

### Additional typed, private, and reviewed bindings

| ID | Integrated behavior and regression evidence | Remaining boundary |
|---|---|---|
| 1–2 | An explicitly requested, bounded extractive summary can consume the actual verified quote output. The original document, heading and excerpt digest must still match. The local model can select only distinct sentence indices from those excerpts; it cannot invent replacement sentences or use cloud inference. Tested by `extractive-summary.spec.ts` and authority/output contracts. | This supports a reusable quote-to-summary chain, not arbitrary qualitative summary grading or model-authored browser actions. |
| 6 | Same-subject receipt previews can be distinguished by exact thread, different visible sender labels and observed inbox positions. Each review rechecks that identity and can open only the specifically approved message; a stale body with the same subject does not prove the result. See `open-mail-evidence.spec.ts` and Gmail DOM coverage. | Sender text is not employer evidence and is not exported. Gmail-native candidate narrowing and mailbox-wide completeness remain unimplemented. |
| 7 | Two exact quoted tab titles can resolve to the existing verified two-document heading comparison. Each title must identify one distinct visible-to-the-extension tab after permission, route and document rechecks; changed/duplicate labels stop without switching. Tested in `tab-comparison.spec.ts` and its unit cases. | No fuzzy historical substitution, URL replay or authority to access a private or ungranted tab. |
| 8 | The application finder records verified tab allocation and landing under its own effect scope, rechecks the source chosen in review, and pins the form document before the draft handoff. An uncertain dispatch stops without replay. Tested in `application-dispatch.spec.ts`. | This does not grant automatic form submission or change the existing separately approved field-fill behavior. The universal audit is still partial. |

### Follow-through changes on this branch

The previous independently verified baseline was `61bbd6146c169b687ce190ec69ed7988040423ee` ([PR CI](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47270923479), [push CI](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47270919674)): 140 Chromium fixtures and 538 unit/contract tests. The following entries update the partial statuses above; the [latest head checks](https://github.com/sachinsiddhu112/Browser-Assistant/pull/29/checks) are separate evidence.

| ID | Newly integrated behavior and verification | Remaining boundary |
|---|---|---|
| 1 | `explicit-sequence.ts` feeds exact quoted operands and ordered, contiguous numbered or spoken steps into the existing Run task authority binder. Focused unit and Chromium fixtures reject malformed/conditional sequences without running a supported prefix. | No general predicate execution or model-issued permission for arbitrary effects. |
| 2, 7 | `tab-comparison.ts` binds exactly two different permitted tab documents by current position, revalidates route, permission and repeated heading evidence, and uses explicit two-parent `ObjectiveOutputStore` references before comparing the local payloads. It does not activate a tab, call a provider, or retain heading text. | This comparison is a local read capability. It does not yet compose arbitrary historical resources and effects across tabs. |
| 3 | `session-read-resume.ts` recognizes “retry only the failed step” and permits one further explicit attempt after an effect-free, still-pinned page discovery yielded no verified content. It keeps the original deadline and receipt scope, and cannot retry navigation or a possible effect. The journal stays partial when other original steps remain. | General restoration of pending graphs and recovery of writes are not implemented. |
| 4 | `named-discovery.ts` uses a bounded prefix and the exact nested viewport to attempt one lazy expansion without moving the outer page. Replaced/reordered anchors or replaced, competing scroll containers fail closed. The Run task one-shot scroll remains ledgered. | Generic Load More clicks and arbitrary virtualized ordering or ranking remain unsupported. |
| 5 | `scripted-site-search.ts` recognizes the eligible single live search input/status pattern. The scoped same-origin Run task path reserves one input event, retains GET form priority, checks fresh exact-query results, and never falls back to public search or retries uncertainty. | Arbitrary autocomplete, button/keyboard-only interfaces, route-changing search and unsupported result semantics stop rather than guessing. |
| 6 | Local Gmail review uses up to three ambiguous candidates from its bounded preview scan. It reopens only uniquely pinned mailbox routes, checks thread and preview evidence again, requires per-message approval, and stops on drift. | A SPA that reuses a route does not authorize replay of an earlier page. Native candidate narrowing and on-device body interpretation are still not general; bounded coverage is not mailbox-wide coverage. |
| 8 | Reviewed background playback checks its original results document and revalidates the chosen video; it reserves watch navigation and the single playback attempt before dispatch. Lost responses and cancellation cannot trigger a second playback mutation. | Guided legacy form, scroll, expansion, link/navigation and other standalone actions still do not all use the same ledger. |
| 9 | Five BA-1 tab fixtures measure expected/actual Chrome effects, target mismatches, model/provider calls, historical clarification and elapsed time. The CI runner includes allowlisted measurements from passing instrumented attempts only. | Uninstrumented cases and suite-wide rates remain unknown, not zero. |
| 10 | Added Run task and failure-injection fixtures for sequencing, nested discovery, live search, cross-tab comparison, Gmail review, read continuation and stale/uncertain playback. | The exact-head checks establish fixture behavior only. The live ten-command benchmark and real provider tests still require authorized isolated accounts/profile and a commit-matched staging service. |

### Bounded orchestration and recovery follow-through

The previous tested baseline was `00d63206d55053a7683cc6d079a1fcb735307a04` ([Actions](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47277056199)): 148 Chromium fixtures and 562 unit/contract tests. See [latest-head Actions](https://github.com/sachinsiddhu112/Browser-Assistant/pull/29/checks) for this batch; that earlier certification is not inherited.

- **Intent and conditional reads (1):** `conditional-read.ts` and `section-evidence.ts` support a verified current-document heading predicate and bounded literal paragraph quotes. The Run task path requires two matching captures of the same public document. Definite bounded absence, ambiguous/unstable evidence, and a verified predicate with insufficient content have distinct outcomes. It remains read-only and uses no model. Arbitrary conditional effects, alternate branches, and cross-page or private predicates are unsupported.
- **Typed cross-tab composition (2, 7):** `numbered-tab-read.ts` binds an explicit numbered-tab activation to the existing standalone find, list, or summary objective via the verified page output. It rejects stale routes/documents, permissions changes, numbered targets that move, and write tails. General historical/multi-tab graph routing remains partial.
- **Selective recovery (3):** `session-read-resume.ts` may pin one uniquely dependent current-document lookup before its pure-read predecessor succeeds. On a later explicit continuation request it consumes only the next eligible read, with the original document, expiry and inherited receipts still valid. Both history modes preserve earlier effects; no effect or interrupted write is replayed. This does not persist arbitrary pending graph tails.
- **Website-native discovery (5):** Explicit site-suggestion requests can inspect a supported ARIA search combobox and listbox. One journaled input interaction produces verified scoped suggestions for the exact query. Nothing is selected or submitted, and suggestions do not satisfy a request to search. Arbitrary autocomplete semantics and unsupported controls still fail closed.
- **Gmail evidence (6):** Structured local body evidence can verify an employer from a titled application-details section with explicit receipt status and independently verified date. Conflicting fields, linked/quoted values and unrelated summaries do not confer employer evidence. Existing exact-thread approval remains required; no new provider or mailbox permissions.
- **Browser effects (8):** Guided scroll, expand, fills and reviewed links now use the session dispatch contract with fresh document checks, one reservation, separated pre-dispatch failure and possible effect, and no replay after response loss. The guided worker ledger cannot overwrite the unified Run task ledger. Standalone router lanes and arbitrary nested effects remain subject to further audit.
- **Measured acceptance (9, 10):** All original BA-01–10 controlled command paths publish separately scoped execution-evidence samples in their existing Chromium fixtures. BA-06's uncertain paging and BA-07's unverified response criteria are not counted as completed. Unknown coverage or metrics remain unknown. The historical ledger is unchanged. Live BA-1, real providers and unobserved behaviors are not certified.

### Conversational current-catalog rank selection

`structured-rank.ts` decomposes sufficiently clear requests into independently checked action, target kind, rank, and collection scope. "Play video number four", "put on the fourth one from these video results", and "start playing the video in position four" use the existing current-catalog discovery and playback verification path. The parser rejects alternatives, different positions/quantities, conflicting scopes, additional actions, and unsupported placement. The Run task route does not load historical candidates or start a planner for this current-catalog lane, and still verifies the actual item and seeks the normal playback approval. The existing unqualified legacy follow-up and saved-list contracts are retained. Arbitrary ordinal semantics outside those independently verified slots remain unsupported.

### Delayed effects, response criteria, and safe expansion

The previous exact-head baseline `ef10eb9373f21b8b69e45858dfb756d040fd909e` passed 154 Chromium fixtures and 611 unit/contract tests ([Actions](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47280776586)). Its controlled primary BA-01–10 samples contained eight completed, one uncertain and one partial outcome. Do not inherit those results for newer heads; see the [current PR checks](https://github.com/sachinsiddhu112/Browser-Assistant/pull/29/checks).

| Requirement | New runtime and test evidence | What it does not establish |
|---|---|---|
| 2 · Counted composition | `objective-authority.ts` expands one source-grounded `zoom in/out twice` after a typed page producer into two separately verified objectives. Later steps wait for both, and an intervening page or zoom change stops progression. Run task Chromium fixture checks the two real increments and following setting. | Unpinned settings, generic repeated effects and arbitrary multi-tab pipelines do not gain authority. |
| 3 · Resume pins | `session-read-resume.ts`, `session-relationships.ts`, and IndexedDB now require a saved checkpoint to match its exact revision and current execution lineage; durable claims also check the active turn and conversation. Controlled corrections reject stale pins even with a fresh content fingerprint. | This does not persist arbitrary unfinished graphs or replay uncertain effects. |
| 4 · Load More | `catalog-load-more.ts` supports one explicitly reviewed expansion of a uniquely bound native control and its same-origin catalog. It observes a stable ordered prefix and rebinds only the exact requested appended link; it stops after a changed/uncertain effect. Run task fixtures cover approved append and reorder. | Untrusted, ambiguous, scripted-navigation, recycled, or unrelated lists are not silently substituted. |
| 6 · BA-06 Gmail | [Delayed-pagination evidence](BA06-DELAYED-PAGINATION.md): the same tab, mailbox route and document must prove an exact adjacent range and changed rows. One bounded read-only reconciliation can settle a possible Older click; it never clicks again. The separate positive fixture verifies two pages. | The original unverified paging injection remains uncertain. A completed bounded scan is not a claim about every message or application submission date. |
| 7, 8 · Legacy effects and history | Registered standalone router effects use the session dispatch contract. Legacy return reopens only an exact, freshly revalidated, same-tab predecessor of a verified public navigation. It does not call Chrome Back, guess an address or restore a stale document. Actual trusted entrypoint fixtures preserve possible effects and reject old approval on reload. | All legacy or nested effects are not universally migrated; arbitrary browser history remains manual. |
| 9, 10 · BA-07 and failure measurements | `response-criteria.ts` can verify explicit observable criteria on the newly generated response after one approved send and two matching observations. Plain ASCII character limits and an explicitly requested exact literal can be tested locally; no raw response text enters the metrics. CI additionally records selected fault-path effects separately from BA scores. | Length alone does not verify a post's meaning, quality or X-weighted length. BA-07's morning post still requires criteria review. Fixture verdicts cannot certify live providers or sites. |

### Runtime boundaries

The existing runtime is canonical: structured turn scope → deterministic or policy-eligible model proposal → local source/argument binding → validated objective graph → verified typed input resolution → registered browser tool → dispatch and browser-effect evidence → receipt or truthful incomplete outcome. Revised producer evidence invalidates transitive dependents; only explicitly allowed consumers can rebind. Page-derived content is untrusted. Section traversal, discovery movement, native-search polling, and Gmail review are individually bounded. Temporary continuation shares the ordinary session ledger; durable history stores structural proofs rather than page, mailbox or draft data.

For CI, retain the build- and provider-staging checks plus the complete Chromium suite. To summarize a Playwright JSON fixture report: `node tools/fixture-metrics.mjs playwright.json "$(git rev-parse HEAD)" --require-primary`. That script measures fixture-level timing/verdicts and deliberately distinguishes them from runtime task rates. Use a SHA from the checkout that produced the report, not the previous passing job.

### Further verification hardening

The latest completed baseline inspected, `caabe56a8e69eb71e47f7794607e565de197f43b` ([CI](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47336289301)), passed typecheck, unit/contract tests, fixture metrics tests, offline staging contract fixtures, build, build identity and the high-severity audit. Chromium passed 223/224 tests; BA-41 failed during service-worker setup before exercising correction behavior. The three selective-correction setups now await the exact extension background worker and storage API before setting history mode, retaining the behavioral assertions.

| Plan phase | Integrated change in this batch | Verification and remaining limitation |
|---|---|---|
| 1–2 · Intent and typed composition | Fresh displayed ordinal references require the immediately preceding explicit list producer; “you showed” and “you just showed me” can bind the last item. Historical/user-presented references cannot silently substitute the current task's list. | Authority tests cover fresh and historical references. General historical-resource composition remains partial. |
| 2, 4 · Typed list evidence | The output store rejects incorrect collection quantity or a collection that does not match its typed source page/playback document. The runtime rejects mismatched document/rank evidence before crediting list fulfillment. | Store and runtime tests cover altered source and ranks. General cross-resource graphs and unknown catalogs remain partial. |
| 5 · Summary grounding | The existing counted-summary relevance gate preserves signed numeric evidence instead of treating negative and positive values as equivalent. | Unit regression, not a proof of semantic entailment or general website discovery. |
| 6 · Gmail | Local confirmation extraction rejects explicit non-receipt or unsuccessful/pending submission evidence despite a receipt-shaped subject. | Synthetic mailbox regression. Broader local semantic extraction and comprehensive progressive coverage remain partial. |
| 9 · Metrics | The retained diagnostic report identifies conflicting action identities across objectives/revisions and terminal events without retained reservation evidence. | Diagnostic unit regression; missing retained events are not proof of unauthorized effects. This is not a universal effect audit. |

These changes were pushed on the existing PR branch. Exact-head checks and live/provider acceptance must be assessed separately. The remaining phase boundaries above have not been waived. No merge, deployment or publication was performed.

### Continuation, native search, and dispatch hardening

- **Continuation (3):** A rearmed pure read must match the original saved command. Successor promotion accepts only the exact stored queue suffix, with the original command, identity, revision, fingerprint and independent-read marker. The tests reject substituted criteria and injected successor tails. This does not enable replay of browser writes or arbitrary graph recovery.
- **Native search (5):** The existing isolated-world scripted search adapter also accepts an explicitly marked native text searchbox. It binds the control ID, name, type, role and result-region ID through dispatch and verification, rejects autocomplete controls in this lane and retains the existing single-effect approval and result checks. Unit coverage exercises the new control shape and control drift. Arbitrary autocomplete selection and unsupported SPA routes remain partial.
- **Dispatch accounting (8):** Session ledger dependency checks require current-revision transitive receipts in their original causal order. A locally revised parent cannot be verified by an inherited or older receipt; a fresh parent receipt cannot revive an earlier dependent receipt. Regression tests cover failed revision attempts, stale descendants and re-verification. This strengthens the existing accounting path, not a certification of all legacy effects.

Exact-head CI is pending. The broader phase boundaries and external live/provider prerequisites remain unchanged.

### Catalog identity and cross-tab source verification

- **Item discovery (4):** Named discovery binds the rendered anchor and its eligible description node, not merely its label and destination. That proof is checked before a reveal scroll and again before the final reviewed navigation. Identical cloned nodes do not inherit the proof. Ordinal discovery stops on competing groups or duplicate identities, and a target that appears after the discovery deadline cannot authorize a selection. Coverage: nested-discovery Chromium fixtures and item-discovery unit tests. Arbitrary recycled layouts and unknown pagination remain partial.
- **Typed composition and resource graph (2, 7):** A verified inactive public section source must still bind to the original document after content digest and permission checks, including when a replacement has the same URL. Coverage: section-source-proof unit regression. General cross-resource composition remains partial.

The additional changes need exact-head CI. No live provider or account acceptance is claimed.

### Local semantic effect composition and Gmail candidate discovery

- **Intent and composition (1–2):** The existing source-complete public-effect reflow binder can use the independently grounded semantic ordinal anchor for a current-document clause that is not recognized by the deterministic ordinal parser. This allows a model-segmented search followed by unfamiliar ordinal wording to bind the verified result document. The anchor, not the model, fixes action, rank and scope; mismatched operation, placement, reference or ambiguous rank is rejected. Unit regression added. General semantic planning is still partial.
- **Gmail (6):** Neutral application-specific subjects without sufficient receipt evidence can enter the existing bounded, local, individually approved body-review shortlist. They never count as successful submissions or named employers. Known older messages and explicit failures remain excluded, and changed previews invalidate approval. Missing receipt-status evidence is reported separately from missing date and employer evidence. Chromium regression added. On-device semantic body interpretation and comprehensive progressive coverage remain partial.
- All changes preserve the current privacy and approval boundaries. Exact-head CI and actual live-provider testing are separate requirements.

### Typed read-to-list and item composition

- **Objective composition (2), catalog discovery (4), resource graph (7):** A verified read-page receipt can now bind a later list or item operation to its source document. A subsequent list-to-item chain retains both the collection and read-page receipt. The output store and runtime reject substituted document, tab and source identities; page-discovery receipts also must agree with their own declared page prerequisites. The authority, output-store and runtime regressions cover the new chain, incorrect provenance and transitive invalidation. This is a document-bound extension, not arbitrary cross-resource inference or replay.
- **Verification:** The continuation/native-search/dispatch batch at `e8fc458f1e3424a954b03e93ee8fefffa409aadc` passed [CI run 47342598472](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47342598472). The new batch requires separate exact-head checks. General effect continuation and live acceptance remain outstanding.

### Pinned local paragraph continuation

- **Selective recovery (3):** The bounded saved-read queue can now pin explicit local paragraph extraction under a named heading, as well as current-document lookups. An exact authored command, existing dependency order, document fingerprint, and original expiry remain mandatory. Resumed section extraction may not scroll or navigate to acquire missing content. The queue does not authorize arbitrary summaries, list expansion, or browser writes; an unsuccessful paragraph read is not automatically rearmed.
- Added unit coverage for lookup → paragraph extraction → lookup and a Chromium side-panel reload fixture for the same sequence. The original navigation must not repeat. Exact-head CI is required; general effect continuation remains partial.

### Dependent read provenance hardening

- **Typed composition (2):** The existing Run task runtime and output store now share an exact-document provenance check for dependent heading-to-paragraph and paragraph-to-extractive-summary receipts, in addition to current-document discovery. A substituted tab, window, document or route fingerprint is rejected before a dependent operation can run. The reviewed cross-document section-navigation lane is unchanged. Regression coverage is added in the semantic heading flow and runtime unit suites; exact-head CI is required. General composition remains partial.

### Collection identity and scripted-search result stability

- **Typed composition (2) / discovery (4):** Shared collection receipt validation now rejects duplicate stable identity hashes even when item IDs and ranks differ; the existing output store cannot publish or resolve those ambiguous collections. A regression covers rejection and successful publication of a valid replacement.
- **Website-native search (5):** The existing scripted search verifier now requires two matching observations of query-associated headings, status label and result payload. Conflicting explicit result totals and totals below the rendered item count cannot settle; larger totals remain permitted for paginated results. This is a bounded verification improvement, not support for arbitrary scripted search controls.
- Added unit regressions; exact-head CI remains required.

### Standalone dispatch ledger invariants

- **Execution ledger (8):** The existing shared session ledger now independently enforces single verified dispatch per objective across revisions for router, guided, research, application and address lookup effects. It also refuses unused but out-of-order action IDs. Existing per-lane authorization, target checks and uncertain-effect fencing remain unchanged. Separate explicit objectives and safe pre-dispatch retries with new action IDs remain eligible. Regression tests exercise every newly guarded operation and the ordering check. The effect audit documents the scope; exact-head CI is required.

### Saved-read and resource persistence invariants

- **Selective recovery (3):** Session read pins and promoted successors reapply the original local clause/privacy gate. Successor selection validates the complete ordered objective graph, current requirement and recursively verified ancestor chain before skipping or selecting a saved read. This remains restricted to the supported read-only continuation lane.
- **Resource graph (7):** In-memory historical tombstones now reject observations older than the last known document even after closure. Session persistence rejects a second live resource ID for the same route from concurrent panels and retains the existing unknown privacy classification rather than downgrading it to public.
- Added regression tests for private/substituted pins, invalid graphs, missing ancestors, stale tombstones and competing live IDs. Exact-head CI is required; live acceptance and generalized recovery remain open.

### Four-item verification and interpretation batch

- **Semantic intent (1):** The existing reviewed current-document interpretation lane accepts valid explicit numeric ordinal suffixes without a redundant rank word and additional exact current-document scope phrases. Cardinal quantities, altered model evidence, invalid suffixes and historical scope remain outside the lane.
- **Gmail evidence (6):** The isolated mailbox evidence script independently re-derives the authorized padded calendar day when reviewing date-filtered results or opened bodies. A different date query cannot grant access merely by matching the route. Added Chromium assertions for wrong-day list and body reads.
- **Resource graph (7):** Same-tab catalog restoration receipts with typed selection evidence must match the exact selected rank and item digest in the verified prefix, both on persistence and parsing. Older receipt-less witnesses retain their bounded prefix-only checks.
- **Diagnostics (9):** Retained diagnostic metrics separately count repeated dispatch reservations and reservations following terminal evidence, excluding both from credited dispatch outcomes. Duplicate terminal records remain deduplicated. These counters describe contradictory retained evidence, not measured physical duplicate effects.
- Regression coverage is added for all four items; exact-head CI remains required. These bounded items do not close their entire architectural phases.

### Allocated tab, correction order, catalog and GET evidence batch

- **Typed composition (2):** Page outputs with a declared allocated-tab prerequisite must match that tab and window. The runtime stops subsequent work on a substituted landing, and the output store independently enforces the same invariant.
- **Continuation (3):** Corrected navigation read preparation checks the ordered graph and only accepts an adjacent eligible read or adjacent linear successors. An intervening objective cannot be skipped by a saved correction.
- **Discovery (4):** Ordinal expansion incorporates item kind in its immutable rank witness and permanently stops if a previously observed generic content group vanishes. A recovered or reclassified group cannot silently inherit the old authorization.
- **Native search (5):** GET result verification rejects conflicting explicit totals or totals below the distinct rendered destination count. Repeated links to the same destination do not inflate that count; paginated totals may exceed it.
- Added regression coverage for each scoped item. Broader capabilities and exact-head CI remain outstanding.

### Research dispatch exclusion and primary acceptance evidence

- **Execution ledger (8):** The research and application discovery lanes use one non-waiting window-scoped Web Lock spanning tab allocation, navigation and receipt persistence. Competing panels in either lane cannot replace an active reservation. The existing exact owner/operation reservation is also rechecked after preflight, before dispatch. Regression fixtures exercise concurrent tasks and reservation removal.
- **Acceptance (10):** The controlled original-command benchmark separately retains all valid primary attachments from single-attempt, expected passing fixtures; duplicate primary attachments remain ambiguous even when another fixture contains a clean primary. Flaky and unexpected results do not qualify as original primary acceptance. The general instrumented sample display remains unchanged. Node regression coverage added.
- These changes close the specified concurrency and scoring gaps, not the complete effect inventory or live acceptance. Exact-head CI remains required.

### Expanded same-document composition and continuation

- **Typed composition (2):** Consecutive current-document discovery objectives now consume the preceding verified read-page receipt as a document witness. The existing runtime and output store enforce exact tab, window, document and route identity before a subsequent result can authorize another objective. No prior excerpt becomes a new query or action argument.
- **Selective recovery (3):** Eligible same-document read chains now span the full ten-objective graph limit, rather than stopping after three reads. The checkpoint, correction pin creation and temporary relationship claim paths support the longer chain. Each successor still needs the original dependency receipt and fresh exact-document fingerprint; the 15-minute expiry is not extended by promotion. Added ten-objective unit coverage and five-read reload fixtures for both temporary and durable history.
- This extends actual supported multi-step behavior. General cross-resource composition, arbitrary graph recovery and uncertain/write replay are not certified. Exact-head CI is required.

### Phase 1 — source-complete interpretation of explicitly ordered public requests

- The existing Run task public interpretation lane now handles independently grounded instructions separated by numbered/spoken markers, explicit transitions, semicolons, or sentence/newline boundaries. It no longer requires a particular conversational connective if the complete sequence is independently recognizable. Explicit structures are rechecked against every original clause in order; a missing or altered instruction blocks the entire plan. Deterministically compilable sequences retain the provider-free path.
- Exact repeated authored clauses are bound by ordered occurrence rather than deduplicated by text. Unfamiliar ordinal phrasing can use the same semantic anchor in an explicitly structured compound request. Model proposals cannot split quoted operands or convert whitespace within an opaque search term into another operation.
- Added unit regressions across distinct structures, altered/omitted proposals, literal operands, repeated reads, and a Run task Chromium regression with a rejected incomplete proposal followed by an accepted three-objective sequence. Exact-head CI is required.
- This expands the generic source-validation path, not arbitrary language understanding. Unanchored meanings, private/effectful requests outside existing contracts and generalized conditional branching remain partial.

### Phase 1 stabilization after CI 47354948882

- The prior head passed typecheck but failed two extension unit tests (812 passed, 2 failed). Preserve the existing fail-closed policy for duplicate effect clauses; occurrence-based binding is restricted to exact pure current-page discovery reads. The public reflow classifier now excludes completely deterministic proposals before invoking the local semantic lane.
- Existing regression assertions are preserved and duplicate effect cases added. Build and Chromium were skipped on the failed run; the replacement head requires its own CI evidence.

### Phase 1 stabilization follow-up

- CI 47356248338 passed typecheck and 813 of 814 extension tests. The remaining new duplicate-effect regression exposed case-variant repeated clauses. Reject repeated effect clauses using normalized case and spacing before authority binding, while retaining exact repeated local discovery reads. Earlier deterministic routing and ambiguity tests now passed on that CI run.
- Exact replacement-head verification remains required.

### Phase 1 — reviewed cloud intent fallback

- The source-complete public compound interpreter prefers on-device AI and uses the existing shared objective-plan backend contract only when the on-device model is unavailable and the user explicitly approves the exact request. A malformed or rejected local proposal cannot trigger cloud escalation. No document excerpts, selectors, prior turns, sensitive or redacted operands enter this fallback.
- The Run task path rechecks the original live document before and after provider interpretation, and binds both provider results using the same local capability, source, argument and dependency checks. Approval to disclose the request does not authorize a browser effect.
- Added disclosure-policy tests and a Chromium regression exercising cancellation, an invalid cloud proposal and a complete verified compound. Previous stabilization head 36a0415 passed typecheck, unit tests, fixture collector, staging contract smoke and build; Chromium was in progress when checked. Exact new head checks remain required.
- This closes the missing unavailable-device approved fallback for the supported public compound lane. General semantic reference resolution and unsupported capability combinations remain separate open work; no real cloud provider or private mailbox was used in these fixtures.

### Phase 1 — unified sequence acceptance and capability language normalization

- Replaced the Run task numbered/spoken sequence gate's dependency on a deterministic proposal with independent comparison to the original authored sequence. Both local and provider-assisted graphs must cover every source in order. Repeated reads retain their own source slots; only locally synthesized counted settings collapse to one slot.
- Compound compilation and authority binding now share the existing browser-level capability language normalizer for individually grounded tab settings. Equivalent authored phrases such as quieting the current tab, making the page a little larger, and restoring normal zoom compose with existing verified navigation. This does not introduce a second workflow or allow model-supplied quantities.
- Unit regressions cover provider-assisted numbered plans, omitted/reordered sources, repeated reads, counted settings and alternative phrasing. The existing numbered model-assisted Chromium fixture exercises the final Run task path. Exact-head CI is still required.

### Phase 1 — conditional settings and literal item references

- Run task compiles a supported exact rendered heading predicate into a verified read objective. An explicitly ordered sound and zoom sequence consumes the heading receipt and checks the same heading witness again at each dispatch. Conflicting settings prompt a focused clarification. Unsupported conditions and consequent actions stop before effects.
- Title and descriptive item references bind placement from the authored clause outside the item label. Explicit current-document references stay out of historical selection, even when their quoted title mentions earlier results or an undo. Quoted search operands do not turn an otherwise fresh search into a historical reference. On-device compound proposal lanes share the same request and response validation code. The read-only and mixed compound lanes use the same explicit cloud disclosure review, document revalidation and rejection of unintended escalation after invalid on-device interpretation. Compound reads are routed before standalone page discovery, so the second read cannot disappear into the first read's query.
- `conditional-read.test.ts`, `public-graph-runtime.test.ts`, and `objective-authority.test.ts` cover normalization, conflicting settings, provider-free execution, changed heading evidence and literal labels. The Chromium fixture in `conditional-read.spec.ts` additionally checks actual zoom and mute state. Phase 1 remains partial while broader semantic resource binding and browser acceptance are pending.

### Phase 1 — scoped reference and condition normalization

- Run task chooses deterministic, public effect reflow, or read-only interpretation once. The canonical binder and existing disclosure review still authorize provider-assisted proposals. A deterministically understood request bypasses intent inference.
- The Run task path binds named item actions, reference kind, literal label, current-document or earlier-list scope, and tab placement independently. Title-first and noun-first requests use the same authority. An explicit earlier-list reference requires the existing verified collection and its freshly observed item identity. Missing labels, incompatible placement, and competing scopes prompt focused clarification.
- The same local heading predicate binds supported settings when the condition is written before or after the operation. Provider responses cannot supply either field. Quoted labels remain opaque to the scope and placement parser.
- Focused evidence is in `objective-authority.test.ts`, `context-manager.test.ts`, `conditional-read.test.ts`, and the explicit title variant in `search-followup.spec.ts`. Full browser evidence is recorded in the checks for the commit containing these changes.

## Historical implementation notes

## First implementation batch

- Deterministic progression of validated tab sequences: integrated in `runtime.ts`. The next step is selected from the authorized sequence using verified receipts. Existing dispatch, authorization, and verification gates remain in place. Regression tests exercise zero provider calls and stopping on uncertainty.
- Missing catalog item: the real `chrome-agent.ts` handler returns blocked/INVALID_TARGET rather than a verified terminal result. Runtime regression asserts no playback or verified completion on a failed lookup.
- Self-contained named-site search: the context manager classifies a grounded leading navigation + fresh search as a new task before historical item matching. It reuses existing authority parsers; this is a conservative guard, not a full semantic intent resolver. Regression covers identical historical collections and genuine ambiguity. Exact runtime cause of the reported picker still requires build-matched live reproduction.

## Acceptance register

| Requirement | Status |
|---|---|
| Deterministic tab sequence | Implemented; exact-head CI pending |
| False-success lookup | Implemented; exact-head CI pending |
| Fresh task / history isolation | Extended; exact-head CI pending |
| Full structured intent contract and semantic normalization | Pending |
| Typed objective outputs and resource bindings | Pending |
| Deterministic grounded search progression | Pending |
| Clarification lifecycle and meaningful choices | Pending |
| Navigation provenance and safe restoration | Pending |
| Bounded ordinal discovery | Pending |
| Page / site search distinction and section discovery | Pending |
| Progressive Gmail evidence extraction | Pending |
| Universal dispatch accounting and completion audit | Partial from PR #28; broader audit pending |
| Build revision and privacy-safe diagnostics | Pending |
| Controlled regressions and novel compositions | First tests added; CI not yet verified |
| Real-provider and live acceptance | Not run |

No benchmark expectation changes. Preserve the original BA-1 results ledger. No merge or deployment authorized. Live tests require a matched extension/backend and an authorized reachable browser profile; controlled fixtures are not live-site evidence.


## Second implementation batch

- The unified runtime consumes the active bound search authority (or the existing task-level authorized search) directly, preserving the exact query, engine and placement. No second model decision is needed. The existing handler authorization, dispatch ledger and destination verification remain authoritative. No broader search authority was added. Regression tests cover Google/YouTube, navigation dependency, and uncertainty without replay.
- Fresh self-contained search classification is now shared with the Chrome agent, which excludes historical item/collection references for these commands, and the side panel discards historical ordinal scope for new tasks. Existing explicit historical references and current-page binding are preserved. This is bounded deterministic classification, not full semantic intent parsing or typed objective outputs.
- Corrected the missing `group` field in the first batch's runtime test (first CI typecheck failure); updated the existing grounded-tab test to require zero model calls, consistent with the new execution contract. No benchmark expectations changed.
- Exact-head CI and live-browser verification remain required. Full clarification lifecycle and arbitrary command composition remain pending.


## Third implementation batch: intent and verified outputs

- Shared structured turn-intent schema separates task relationship from reference scope. Context selection and side panel use its validated local projection; fresh task output, current page, historical collection and previous resource are separate. Existing version-1 provider objective schemas remain wire-compatible. Semantic model-based interpretation/typo normalization is **partial/pending**, not claimed complete.
- Shared ordered collection evidence schema is reused by WorkingChat. Bound item objectives immediately following a list now receive a typed objective-output reference. The actual runtime publishes a verified collection from the same task, producer objective, revision and action receipt; a missing output blocks the dependent action. Chrome item selection consumes that verified output and revalidates it against the live source document and item identity. No fallback to arbitrary historical collections. The store is per-run and local-only; no browser handles or URLs are exposed to the planner.
- This is the first typed-output slice (list -> item); other capability output types, general dependency references, correction/revision invalidation and multi-turn output persistence are pending. No new model authority. Unit tests cover cross-task injection, missing verification, wrong revision, defensive copies and intent scopes. Exact-head CI and live acceptance are not verified.


## Fourth implementation batch: navigation provenance

A bounded session-only provenance record binds a verified same-tab item navigation or playback to its exact source public search URL and destination document/URL fingerprint. The supported return-and-select command resolves against that live destination, builds a two-objective restoration/selection graph, uses the ordinary reviewed navigation handler and reobserves the restored catalog. No blind Back or historical collection picker. Incognito, private surfaces, expired/mismatched destinations, extra search parameters and unsafe queries fail closed. Records clear on chat reset/window closure. Unit coverage covers parser, expiry, identity and privacy bounds. This is a first narrow same-tab canonical Google/YouTube search lane; cross-tab restoration, arbitrary resources, filtered search URLs and full navigation-receipt integration are pending. Exact-head CI/live verification pending.


## Fifth implementation batch: bounded ordinal discovery

The unified YouTube catalog now observes up to 24 rendered, eligible video identities including below-viewport entries, rather than assigning fresh ranks to each viewport. The trusted local ordinal discovery controller supports explicit ranks 1–12 on Google/YouTube result pages. It allows at most three normal journaled scroll tools within an eight-second discovery budget, binds to one tab/document/URL, rejects rank drift or competing groups, and never substitutes another rank. A typed collection consumer remains bound to its fixed collection rather than expanding it. Current-page prefix phrases are accepted by the existing ordinal resolver; general typo normalization remains pending. Added controller regressions for expansion, rank drift, missing slots, changed documents and budgets. Arbitrary virtualized catalogs, broader website adapters, and live verification are pending. Prior CI browser fixture regression requires investigation; no exact-head pass claimed.


## Sixth batch: local page discovery

Explicit current-document discovery has separate authority and bounded isolated-world capture of matching rendered headings, links and text with matched terms. It uses the existing verified read objective (currently summary requirement); no web query, click, scroll or model invocation. Public search authority and the actual search handler reject that scope. General website search, cross-page section navigation and dedicated typed receipts remain pending. Fixed missing youtubeResultsQuery import from the preceding batch. Exact-head CI pending.


## Seventh batch: local Gmail preview evidence

Expanded dated receipt extraction to full title/datetime/aria-label stamps, including weekday-prefixed and day-month-year labels, with conflicting dates and bare times treated as ambiguous. Employer evidence can come from explicit confirmation wording in subject or snippet; conflicting names and generic ATS names are rejected. Pagination recognizes additional English labels. Synthetic row regression added. No mail bodies opened, no private cloud inference, no Gmail search or unread-state change. Body inspection and local semantic extraction remain pending. CI/live verification pending.


## Eighth batch: reference review lifecycle and deterministic CI assertions

Historical collection selection is now one-shot, with a per-picker token, abort settlement and stale-button rejection. Choices include collection kind, count, local creation time and tab identity, and unavailable source documents are disabled. Before continuation the panel checks the current chat and turn and rebinds the selected source document; the existing runtime still verifies item identity and permissions. Browser integration coverage for the new lifecycle remains to be run. Updated obsolete model-call assertions in three Chromium fixture files, preserving browser-effect and privacy checks. Prior logs also identify a separate compound-navigation review failure, not fixed here. Exact-head CI pending.


## Ninth batch: diagnostic evidence

Runtime diagnostics now record the current execution graph revision (1), model-decision request count (not all provider calls), observed item count, bound requested rank, and dispatch reservation. The panel adds locally interpreted reference scope and client contract version 1, exports manifest version and retains up to 80 events. No goals, queries, URLs, model replies or page/email text added. Exact build commit, backend-reported version, full terminal dispatch accounting and comprehensive provider metrics remain pending. Previous head passed typecheck, unit tests, build and initial Chromium regression; full exact-head CI pending.


## Tenth batch: scoped search restoration compatibility

General checkedSite continues to reject query strings. A separate local restorationSite conversion admits only the canonical search URL resolved by verified session provenance. The restoration objective has its own authority type; deterministic navigation dispatch rebinds the live destination document and resolves provenance again before the normal reviewed navigation handler. The ordinary URL validator is unchanged. Added regression assertions for canonical query URLs, filtered search, wrong engine and nonstandard ports. Still limited to same-tab canonical public searches; live and exact-head CI pending.


## Eleventh batch: exact same-origin section navigation prerequisite

When an already grounded find/locate-section-and-summarize objective lacks its heading, the local DOM reader may identify one exact rendered same-origin link. The runtime dispatches a single deterministic, reviewed navigate tool under the same summary objective, journals it without marking summary fulfilled, reobserves the new document and requires the original heading/read verification. Exact link revalidation, source document binding and ordinary URL/permission policies remain mandatory. Ambiguous links, cross-origin links, fragments/query URLs and unsupported controls do not navigate. No model-generated URL or blind website-search form submission. Added runtime tests for navigation without summary evidence and successful verified read. Full general website search and semantic section discovery remain pending; exact-head CI/live not verified.


## Twelfth batch: typed tab/page resource outputs

Extended the per-run discriminated objective-output schema with local tab and page evidence. Validated adjacent objective bindings now cover supported new-tab/current-tab, navigation/search-to-page and page-to-read/item/settings dependencies. Runtime captures the resource after a verified action receipt, publishes only matching producer types, and requires live revalidation before the dependent objective. Chrome checks the exact active tab/window and for page outputs the URL fingerprint and document identity. No raw URL or browser reference sent to the model. Existing list-to-item binding preserved. First-slice coverage only: not arbitrary resource graphs, persistent output recovery, or every capability. Fixed preceding typecheck error (readonly availableActions). Added store and runtime regressions. Exact-head CI pending.


## Thirteenth batch: constrained ordinal language normalization

The shared ordinal parser now has conservative one-edit repair for grammar words in explicit current-page item commands. It preserves exact effect words and ranks, requires the complete repaired sentence to pass the original authority parser, and refuses additional effects, historical or new-tab scope and negation. This supports the reported `Cjheck current thab and play 4 vidoe` without authorizing a different rank. Both context classification and actual Chrome item execution use the same parser. For unparsed commands with an explicit current-page scope, one action and one numeric rank, the on-device model may suggest a canonical command; the proposal is locally validated and returned as a clarification only, requiring a newly entered command. No cloud or browser action is used by that fallback. Broader semantic objective graph normalization is still pending. Added unit regressions and repaired the previous composed-tab test fixture to supply verified page evidence, preserving both browser-effect assertions. Exact-head CI pending.


## Fourteenth batch: nonadjacent typed resource dependencies

The authority binder now carries a verified tab, page or collection output across intervening document-preserving mute and zoom operations, adding the producer as an explicit dependency while preserving sequential execution. New tab allocation, navigation and unknown effects remain barriers. Existing runtime output capture and live revalidation continue to apply. Added authority regression tests for page binding across settings and isolation after new-tab allocation. Commits 97557aaae5ac8508bd911836baf22698021df89f and ecca87327ad75d828901c5017865ade6365d82a5. Exact-head CI not yet verified. General arbitrary graph composition and revision-aware persistence remain partial.


## Fifteenth batch: cross-tab search provenance

Verified item navigation can retain a separate source tab and exact source document. The restoration handler can activate that source only after same-window, exact URL/document, permission and origin checks, with fresh verification after activation. Changed or inaccessible source tabs block rather than silently replacing the destination. Regression coverage checks destination identity, scope and expiry. Commits e2d3fb8, 4439313, daee8c2. Exact-head CI and live integration not verified. Arbitrary non-search restoration remains partial.

## Sixteenth batch: descriptive section link discovery

The existing isolated-world section link reader now prioritizes exact labels and otherwise accepts a unique same-origin destination whose rendered label contains the complete normalized requested phrase. Existing review, revalidation, single-navigation budget and section evidence checks remain. Commit 5eb9ec5. General website search and model-assisted semantic discovery remain partial; no exact-head test pass claimed.

## PR #29 follow-through against the owner's remaining-work checklist

Baseline: `a67b06c6c1136ac636ff530f52b562e914edc26d`. The first register above is historical; the matrix below summarizes the integrated behavior and verifies only the stated test scope.

| Requirement | Integrated behavior and remaining gap | Evidence |
|---|---|---|
| A. Semantic intent | **Partial.** Validated turn relation/scope, local compound compilation and conservative ordinal repair are integrated. Model-only suggestions still require explicit restatement; broad conversational normalization and model-assisted graph grounding remain open. | Existing intent tests; ten additional authority compositions cover distinct queries/settings with injected allocation rejected. |
| B. Typed outputs | **Partial.** Tab/page/collection outputs are checked against the active task, receipt, revision and explicitly declared input. An ordinary dependency no longer grants access to a producer's typed output. Other output kinds, persistent rebinding and independent scheduling remain open. | `objective-output-store.test.ts` covers including undeclared outputs, missing prerequisites and stale revisions. |
| C. Continuation and correction | **Partial.** Transitive invalidation and bounded read/draft preservation exist. General runtime resume and rebinding after correction are not established. | Store/runtime/journal fixtures; no live replay claimed. |
| D. Item discovery | **Partial.** Bounded discovery for public results and rendered links/cards preserves rank gaps and stops on drift. Stable identity across arbitrary virtualized lists is not established. | Existing item discovery and catalog fixtures. |
| E. Search and sections | **Partial.** Current-page authority excludes public search. Reviewed same-origin section links and verified section output exist. General website-native search and cross-page discovery remain open. | Existing page/section fixtures and controlled browser tests. |
| F. Gmail evidence | **Partial.** Local-only rendered subject, snippet and date evidence with bounded navigation. No unread mutation, thread-body inspection or semantic extraction claimed. | Existing synthetic mailbox fixtures. |
| G. Provenance | **Partial.** Bound restoration for supported public search resources, including an existing source tab when permitted. Arbitrary resource return and broader history remain open. | Existing navigation provenance unit tests. |
| H. Dispatch | **Partial.** Unified loop accounts for pre-dispatch rejection and uncertain outcomes; not every legacy/nested effect has been audited or migrated. | Existing runtime dispatch tests; not a universal guarantee. |
| I. Diagnostics | **Partial.** Export includes manifest version, client contract and exact SHA for a clean matching checkout; archive/dirty builds show unavailable. Completion events carry a bounded terminal reason. Backend revision and comprehensive provider counters remain open. | Build-identity unit regressions plus BA-07 diagnostic-copy assertions that exclude the raw prompt, page text and response. |

The ten added compound probes exercise local authority binding, not live execution. Local typecheck, 406 unit/contract tests (373 extension, 30 backend, 3 shared), the three provider-smoke contract fixtures, and production builds passed on the working patch. The high-severity audit gate passed (four moderate and one low advisory). Exact commit Chromium CI and real-provider/live acceptance are separate; neither is implied by those local results. No merge, deploy or publication.

### Baseline Chromium failures addressed

The baseline [CI run](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47172299704) passed 99/101 Chromium fixtures. One test still expected a cloud objective proposal for a now fully local command; it now verifies zero cloud requests while retaining completion, no extra tabs, and exact resource assertions. The other exposed a genuine dispatch regression: the local compiler misclassified “open the official website” after a Google search as navigation to a site named “official.” The compiler now binds that clause to the verified search page and the existing reviewed result tool; generic navigation proposals cannot claim it. The fixture retains the fresh review, one search, zero preapproval visits, verified completion, and privacy assertions. Exact-head Chromium results must still be checked after these changes.

### Gmail pagination and dispatch evidence

The live extension handler now reserves each Gmail Older click against the mailbox-read objective before dispatch. It settles as verified only after the same bound document produces a fresh list fingerprint; a stale control can stop before clicking, and a possible click without fresh evidence settles uncertain and is not retried. At most two advances / three pages remain authorized. The browser fixture verifies one confirmed advance and one unresolved advance, with no employer names in the ledger. Message bodies, unread-state handling and generic site-native search remain unimplemented; no private cloud inference was added.

The runtime also validates the ordered objective graph and the producer kind/revision of every declared typed input before observing or dispatching. Cyclic, forward, duplicate and substituted bindings now produce a blocked diagnostic and no browser effect. This is not a claim of general independent objective scheduling or durable graph rebinding.

Planner version trace: the cloud planner advertises contract 1 and its hosting-provided build commit in optional response headers. The extension records only the recognized version, a full hash when available, and a validated request ID, in a separate cloud-response event (including errors). Older backends keep working without metadata. This does not query a new endpoint or attribute an earlier cloud revision to a later on-device or deterministic operation.

### Explicit site-native search

An explicit current-website search now inspects the active HTTPS document for a unique, rendered, simple same-origin GET search form. The extension revalidates the URL and document after reserving and immediately before one navigation to the exact URL-encoded query. It does not click controls, submit forms, use a provider, or fall back to public web search. Verification requires a fresh document at the exact destination plus a rendered results marker. Ambiguous forms, POST and scripted controls, redirects, and unverified results stop without replay. Unit and Chromium fixture coverage added. Custom script-based search, compounds, and cross-page discovery remain partial.

Historical resource selection now requires a matching route fingerprint, exact live document, same tab/window, active permissions and an observation no older than 15 minutes. A same-document route change (including pushState) no longer matches the earlier reference. Session metadata stores the fingerprint, not the URL; legacy unbound records cannot activate a tab. This is for reachable live documents and does not enable arbitrary URL replay or generic return-and-select.

### Ranked recyclable catalogs

Ordinal discovery now supports one currently rendered, document-bound list that publishes valid ARIA positions and a stable set size. Bounded local scrolling can carry verified ranks across recycled rows only when consecutive views retain an identical overlapping rank. It refuses missing ranks, a substituted container, moved or changed item identities, inconsistent counts and uncertain movement. Ordinary catalogs keep their existing path. Lists without trustworthy logical positions or with a scroll parent that cannot be verified remain unsupported; this is not a claim about arbitrary virtualized sites. Unit coverage and a Chromium fixture exercise both the fourth-item flow and a changed overlap.

Gmail preview scanning now counts rejection/closure, recruiting or incomplete-application, and unrelated/unrecognized previews separately from dated confirmed applications. Rejection or follow-up evidence in a snippet outranks receipt wording copied into that later message. Adjacent-page verification uses the ephemeral thread ID, subject, snippet and date attributes so a stale preview cannot authorize Older. The result reports aggregate exclusions and leaves bodies unopened; body review is still a separate open item.

The browser fixture exposed a parser gap: “in this tab” previously fell through to generic inference instead of authorizing local ordinal discovery. Explicit current-tab wording now selects the local route while preserving explicit historical-collection scope. No bound was relaxed and the fixture still requires exactly one visit to the fourth item.

An explicit request to check the currently open Gmail message for an application receipt can now inspect the single expanded body locally on a verified inbox/all thread URL. Only bounded, visible, non-quoted message text contributes employer evidence. The date must come from outside the body; the employer name must come from the body, not a prior subject line. The route never opens a thread, clicks, marks mail read, or sends content to a planner, and does not retain the private result in conversation history. Automatic shortlist-to-thread review and opening unread messages remain unimplemented.

A verified navigation correction now prepares at most one directly dependent, explicitly page-bound read in opt-in execution history. The original tab, exact reached document and route, and any named section must be revalidated before signing the new proof for the corrected revision. The user still has to choose the pending read and issue an equivalent command; old proofs, ambiguous branches and downstream writes are not authorized. Corrected-list consumer rebinding, general graph scheduling, and replay of any browser effect are not enabled by this change.

The second ranked-list CI trace showed that ordinal parsing was working but a concurrent destination heuristic still made the active objective a site navigation. An explicit item reference now stays on the item lane instead of inheriting an unrelated navigation requirement, so the existing bounded scroll authorization remains available.

The explicit “Review one unread Gmail application confirmation” path now asks before opening a message and discloses Gmail may mark it read. Only a single visible unread receipt-like row with an exact same-mailbox thread link qualifies; stale rows, multiple candidates, unsupported markup and other routes stop. The dispatch is reserved before the approved link click and never retried when uncertain. Confirmation evidence is parsed on-device, and neither the review subject nor thread URL enters the execution ledger. Automatic body review across an inbox or shortlist without a unique supported link remains unavailable.

Cross-tab return-and-select now supports an eligible ordinary public catalog when the original source tab is still open. The provenance record stores only its route fingerprint and document binding (not a URL that can be replayed). Resolution rechecks the same window, exact route, document, permission and expiry before switching back and validating the requested ordinal. General same-tab reload/replay is deliberately unavailable.

Explicit “open this permitted website, then search this site” requests now keep navigation and site search as separately journaled dependent actions. The approved initial destination must verify first; only then can the exact rendered same-origin GET route receive the query. A blocked, changed, or uncertain first step prevents any search, and no Google fallback or additional tab is allowed.

### Latest implementation status against the A–I plan

| Plan | Integrated and under test | Still open |
| --- | --- | --- |
| A. Semantic intent | Scoped structured turns, conversational wrappers, exact title and description authority, quote-aware shared source boundaries, literal search operands, guarded local compound compilation, validated provider proposals and ordinal repair | Open-ended natural-language compositions outside supported authority contracts |
| B. Typed composition | Exact tab, page, playback, document-read and collection bindings; typed submitted-turn proof; revision invalidation and explicit revised-page rebinding; same-page independent reads | Rebinding and scheduling across arbitrary browser effects |
| C. Continuation | Explicit pending read/draft continuation and up to three pinned reads after a verified navigation correction | Safe continuation across other kinds of revised effects |
| D. Item discovery | Bounded ranked discovery, title and description matching, one offscreen reveal or bounded lazy append after rechecking prefix identities, and overlap proof for supported recycled lists | Unknown recycled lists without stable identities |
| E. Site/document discovery | Distinct public, current-document and validated same-origin GET flows; exact local heading/landmark summaries and up to two reviewed section links | Deeper and cross-origin discovery, broader summary shapes |
| F. Gmail evidence | Local dated previews, exact Gmail wording, account-bound paging, coverage counts and exact adjacent page ranges, evidence classes, and a separately approved, locally checked unread shortlist | Broader local extraction and scan coverage beyond the bounded visible shortlist |
| G. Provenance | Canonical search restoration, exact retained-document activation, explicit historical-page choice, and reviewed same-tab reopen of bounded public catalogs with a fresh matching rank-prefix proof | Arbitrary or private history replay is not an authorized lane |
| H. Dispatch | Dependency and receipt gates; capped section navigation, Gmail clicks and returns; terminal uncertainty for reviewed browser effects | Legacy adapters remain separate; they do not grant unrestricted dispatch |
| I. Diagnostics | Build/contract identity, separate planner/local counts, step timings, requested/verified counts, and terminal/revision events | Provider-internal execution (outside the client contract) remains outside these diagnostics |
| Acceptance | Chromium suite, workflow matrix, ten novel compound authority/graph contracts and ten corresponding browser fixtures | Exact-head Actions and deferred live acceptance |

CI on `971b2fe` identified two distinct failures: the destination parser left “then” in the follow-up after a comma, and the return fixture counted unrelated asset requests while expecting the new tab's initial request to be intercepted. The parser now consumes the transition and keeps the actual follow-up verbatim. The return fixture counts committed navigations on the original tab and still verifies the URL of both tabs. Neither change removes an authorization or runtime assertion.

Native search now requires the rendered results to echo the bound query, or an unambiguous rendered search field to reflect it alongside a generic results marker. A stale result header for a different query does not count as success, even at the expected URL; the dispatch is retained as uncertain and never repeated. Added unit and Chromium fixture coverage.

### Journaled discovery scrolls
The list-expansion and semantic-section adapters now reserve each nested scroll under its active objective before issuing it, and verify movement on the same tab and document. The scroll has a distinct action ID and cannot satisfy the read. An uncertain scroll is recorded as such and blocks the next read or scroll; corrections and saved read-only continuations do not use this path. The bound is two attempts per objective, with no model dispatch. Existing lazy list and section browser fixtures now assert these receipts; other legacy effects still require separate accounting.

For approved unread review, the body read now binds to the reviewed, untruncated subject as well as the exact thread route. An already expanded preview pane is not eligible, and a stale message body on a just-changed route cannot supply the employer. The opened-message-only command remains separately authorized and local.

### Typed playback-page dependency
A verified play objective can now publish a local `playback_page` result bound to the exact document on which the approved player clock advanced. A dependent visible-page read or tab setting must consume that exact verified producer and revalidate its tab, route and document. Autoplay denial, an uncertain clock, or a changed document never authorizes the next objective. The read covers visible page content only; it does not transcribe video or send playback evidence to a provider. This does not enable independent scheduling or replay of playback.

Legacy document scrolls distinguish a proven pre-dispatch stop (no space, inactive document or modal) from a possible effect without valid directed movement. Ranked and ordinary scrolls retain uncertainty if Chrome loses the response or the page changes after dispatch. Playback likewise retains uncertainty if document or tab confirmation fails after issuing the navigation; no dependent action or automatic replay follows.

### Exact landing evidence
Dependent objectives now consume a page document pinned when the authorized navigation or public search was verified, rather than capturing whichever document exists later in the same tab. An identical-URL replacement, unavailable original document or changed active tab blocks dependent work. Retained-source restoration and public search projection use the same pinned proof. A failed Chrome call or verification after dispatch leaves navigation/search uncertain without a replay.

### Typed current-document reads
Verified rendered matches, paragraph excerpts, and local or explicitly approved summaries can publish a local `read_page` output for a dependent tab setting. It carries the exact read observation, document and route fingerprint, evidence kind and count, never matched text. A missing match, missing proof or same-URL document replacement blocks the setting. This evidence does not authorize navigation, sends or transferring page text to a planner.

### Requested workflow coverage (fixtures and contracts)
These entries point to relevant checked-in tests, not live website acceptance. A close analog or contract-only test is listed as such; it is not end-to-end evidence for that workflow.

| # | Scenario | Coverage |
| --- | --- | --- |
| 1 | Mute and zoom once | Chromium: `context-journal.spec.ts` |
| 2 | Revert preceding settings | Chromium: `context-journal.spec.ts` |
| 3 | Separate tab and search Agents-Kart | Chromium: `context-journal.spec.ts` |
| 4 | Return and select third result | Exact wording in `public-page-return.spec.ts`, including accepted reviewed same-tab reopen and rejection when the prior rank prefix changed |
| 5 | YouTube event loop and first video | Chromium: `visible-items.spec.ts` verifies on-page advancing playback and approval |
| 6 | Fourth video below initial viewport | Exact lazy fourth-video fixture in `visible-items.spec.ts`; recycled article overlaps separately covered in `virtualized-items.spec.ts` |
| 7 | Typo-heavy fourth-video request | Exact spelling in `ordinal-language.test.ts` and exact late-rendered playback with approval in `visible-items.spec.ts` |
| 8 | Gmail companies applied to today | Chromium dated-local-preview flow in `intent-reliability.spec.ts`; separately approved body evidence in `open-mail-evidence.spec.ts`; no full progressive body scan |
| 9 | NestJS search, list three, open second | Chromium: `reviewed-search-objective.spec.ts` |
| 10 | Open previously presented item | Chromium: `search-followup.spec.ts`, including DOM reordering |
| 11 | Repeat from unrelated starting sites | `extension.spec.ts` repeats the same reviewed navigation and verified summary from two unrelated sites; `native-search.spec.ts` repeats document discovery across origins |
| 12 | React official docs, useEffect, exactly five points | Chromium: `section-summary.spec.ts`; summary provider mocked |
| 13 | Search current page without public search | Exact utterance across two origins in Chromium `native-search.spec.ts`; also local `page-discovery.test.ts` |
| 14 | Nonexistent rank stays incomplete | Chromium: `search-followup.spec.ts` |
| 15 | Competing historical collections clarify | Chromium: `search-followup.spec.ts` |
| 16 | ChatGPT draft, approve, submit and verify associated response | Chromium: `destination-continuity.spec.ts`, with fixture AI responses |
| 17 | GitHub repository comparison | Chromium: `repository-benchmark.spec.ts` |
| 18 | Correct short list and reference a newly verified item | Chromium targeted retry and subsequent reference paths in `search-followup.spec.ts` |
| 19 | Invalidate upstream receipt and reject stale downstream | `objective-output-store.test.ts` plus Chromium journal transaction in `context-journal-migration.spec.ts`; no generic corrected consumer rebind |
| 20 | Cancel after dispatch and preserve uncertainty | Exact runtime and Chromium regression in `cancel-after-dispatch.spec.ts`; restart/no-replay also covered in `interrupted-history.spec.ts` |

Ten additional compound requests in `objective-authority.test.ts` exercise exact typed producer and consumer bindings, order and source spans. They are contract tests, not ten browser executions. The four-step search/play/read/zoom path in `visible-items.spec.ts` exercises a composed chain in Chromium.

### Dated Gmail scan coverage
The coordinated request “Check Gmail and tell me which companies I applied to today” now reuses the active Gmail mailbox, or opens the exact reviewed Gmail destination in a separate tab. A generic “check my emails” request reads only an already active Gmail list; it does not guess a provider. The scan stays within the same Gmail account, list view and document, distinguishes receipt rows dated today from other dates, deduplicates employers, and reports rendered rows that had no readable subject as uninspected. It does not advance an incomplete list past such a row. Browser fixtures cover both the named and generic wording, unreadable rows, and no planner calls. Progressive review of more than one message body remains unimplemented.


### Sparse video ranks and lazy playback
The dynamic YouTube adapter uses recognized result-card positions rather than numbering only valid links. A visible result slot with an ineligible or duplicate destination no longer renumbers later videos. The existing bounded discovery scroll can surface an appended fourth card, then must verify its exact position and obtain the ordinary playback approval. The Chromium fixture exercises the normal and typo-heavy fourth-video requests, and verifies that an off-site second card does not fall through to the third.


### Missing document-action results
Send, draft, select and expand distinguish an explicit same-document pre-dispatch refusal from a missing, changed-document or failed Chrome result after invocation. A possibly completed send remains uncertain and can only be checked read-only, including when continuing a saved draft. The Chromium ChatGPT fixture performs the real synthetic click, drops the returned dispatch result, and verifies the later receipt without a second send.

Tab settings now revalidate a typed document dependency immediately before the browser call, not just during objective selection. If zoom settings could have changed before a stale document or error is detected, the step remains uncertain and cannot be replayed. A Chromium regression replaces the read document at the same URL during zoom preflight and requires that zoom never dispatch.

Exact CI on `148bb7e` exposed two failures. A legacy “describe the page” command depended on an unverified planner completion; the phrase now binds to the existing verified summary capability. Its fixture exercises the same reviewed navigation and local evidence read starting on two unrelated sites. The fourth-video fixture now proves its initial scroll range on a standards-mode page and loads the fourth card upon movement; the no-play-before-approval and exact destination assertions remain.

Runtime diagnostics now separate planner requests and deterministic decisions, time observation and dispatch, emit requested versus observed list counts, and fill terminal states for interruptions and handoffs. The added test checks that structural diagnostics do not contain page text or the original request. This does not yet cover every early adapter exit.


Return-and-select now consumes the same typed page proof as other dependent actions. The recorded item-navigation destination must be the actual pinned landing or verified playback document, never a later replacement at the same URL. The public catalog fixture also rejects returning to a retained tab that was reloaded at the same URL.

Exact CI on `0c9f962` verified the earlier describe-page, lazy-video, Gmail and dispatch regressions (109 of 110 fixtures passed). The remaining fixture correctly rejected the reloaded catalog but expected the old search-only wording. The refusal now identifies the original page and says that no item was opened; the fixture still requires no navigation or tab creation.

### Progressive Gmail body review
Explicit requests for two or three unread receipts freeze a bounded visible shortlist. Each body requires its own approval of the exact subject and thread; the assistant verifies and records the same-account return before reviewing the next item. Declining, losing the document, or an uncertain click stops the sequence. Bodies and thread identities stay out of planner inputs and diagnostics. The report distinguishes requested, opened and unverified receipts. This is not unrestricted mailbox scanning.

A corrected navigation can now rebind a pending current-document find as well as a list or summary. The continuation requires a fresh explicit current-document query and verifies the exact saved criteria and document; a different topic or web-search wording cannot claim it. No navigation is repeated during the read.

Explicit exact-title links and videos can now be composed with navigation or catalog search through a typed, locally authorized objective. Conversational wrappers do not change the copied request span or grant effects. Only one eligible exact title can be selected; ambiguous titles ask for a position or section. This does not yet claim discovery of titles outside rendered observations.

A verified correction can prebind up to three consecutive, explicit read-only objectives on the corrected document. When the user resumes, each read needs its own matching command and fresh proof, and only the next pending objective is eligible. Rebinding stops before another effect, conflicting dependency, unstable page or unverified section.

Section discovery may now follow up to two individually reviewed, uniquely grounded same-origin links when the requested heading is absent. Each hop pins the verified document, rejects revisits, and preserves the parent resource proof only for the same section-read objective. Another objective cannot inherit an intermediate page. The checked-in Chromium fixture verifies the two reviews and the exact final excerpts.

Exact-title link discovery now handles an already-rendered item outside the viewport. A bounded local census rejects duplicate titles across the rendered page. It may reveal one exact link with one journaled scroll, then reobserve and recheck the title, URL and document before opening. It does not guess through unrendered virtualized titles.

The remaining legacy explicit Gmail “next page” lane now preserves uncertainty when Chrome loses the click result, verifies the same account and list before accepting the page (a new document requires an exact next-page route), and does not retry a possible click. The GitHub repository-search adapter similarly pins its result document at landing and retains uncertainty after a browser call.

A verified submission now yields a local typed receipt for the exact rendered user turn, bound to the task, observation, tab, route and document. The response check will not adopt a replacement node with identical prompt text. A send can still be verified independently when a site's response renderer does not provide that structure. The receipt grants no new effect and contains no raw transcript.

Explicit descriptions now use the same local discovery lane, but a unique phrase match still requires a separate destination review before navigation. Duplicate descriptive matches stop for clarification.

Competing historical page resources now surface explicit local choices, like competing result lists. Closed, private, disallowed or stale documents cannot be selected. Selection does not grant a URL replay; the eventual tab activation still rechecks the exact route and document.

CI identified an overly broad duplicate-action guard for the second section hop, and an overly strict UI assertion for the first resumed read in a chain. Section hops now reserve a distinct bounded operation that cannot credit summary completion. The continuation fixture asserts the remaining saved step instead of reporting the whole task complete early.

An explicitly separate same-document read may run after an earlier independent read misses, provided both consume the original verified page and no physical action may have happened in the failed read. The original miss stays failed, the two reads retain their written attempt order, and dependencies around browser effects are unchanged.

Historical page choices use the verified live browser tab title and tab number. This keeps independent pages on the same site distinguishable even when stored user commands have redacted URLs.


### Review batch before 10:00 IST
- A corrected navigation publishes a new typed page receipt. Only its original read-only consumer can rebind; stale references and previously used action IDs remain invalid. Continued reads retain the exact document and matching reissued criteria.
- Named discovery expands the rendered catalog at most once for a lazy append, and verifies the earlier ordered identities before opening. Replaced anchors or ambiguous titles stop without opening an item.
- Local Gmail evidence counts uninspected and conflicting rows, binds typed application criteria, and validates adjacent Gmail ranges where present. Each unread body still requires separate approval. The legacy flow does not accept another account or an arbitrary new page as the next page.
- Same-tab public catalog return requires an exact previously observed safe source, live destination proof, explicit site review and a fresh match for the observed ordinal prefix. It does not execute Chrome Back or replay private, ambiguous or unbound URLs.
- Session accounting independently caps nested effects and blocks duplicate writes across revisions. Exported diagnostics validate a structural allowlist; transcript text and arbitrary tool payloads are excluded.
- Exact Chromium workflows include a verified third-result return and a drifting counterpart, named lazy discovery with a stable/replaced anchor, the ten novel compound fixture cases, and stopping a real synthetic navigation after dispatch while retaining an uncertain durable attempt.

The integrated browser run passed all new fixture cases. One existing undo fixture initially reached the worker before its extension storage API was ready. It now waits for the extension background and that API before setting up the test; its behavioral assertions are unchanged.
