# BA-1 results ledger

Baseline: [400e6da GitHub Actions](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47048065771), mocked Chromium with intercepted pages and deterministic fixture observations. The full Chromium suite ran 80 tests. That is not the BA-1 command count or a live pass rate.

Case totals: 16 fully verified; 1 blocked with the expected safety result; 33 not run as exact cases. Real-provider and live-browser runs: not run. Unmeasured per-case counters are not assumed to be zero.

| Case | Mocked Chromium | Evidence |
|---|---|---|
| BA-01 | Fully verified | Exact command in intent-reliability; one new active tab, source unchanged. |
| BA-02 | Fully verified | Exact named-navigation positive case; same tab and one landing. |
| BA-03 | Fully verified | Exact context-journal compound mute and one zoom step; browser settings checked. |
| BA-04 | Fully verified | Exact context-journal search; one new tab with the grounded query. |
| BA-05 | Fully verified | Exact visible-items compound YouTube case; query, rank one and fixture playback checked. |
| BA-06 | Fully verified | Exact seeded inbox case; dated employer names and zero inference calls. No private account used. |
| BA-07 | Fully verified | Exact intercepted editor case; one reviewed send, independently observed response, and ASCII fixture length check. No live X weighting claim. |
| BA-08 | Fully verified | Exact reviewed-search case; observed rank two and one search. |
| BA-09 | Fully verified | Exact section-summary case; official origin, bounded section and five grounded fixture points. |
| BA-10 | Fully verified | Exact repository comparison with rendered rank and verified landing. Companion tie fixture stops. |
| BA-11 | Fully verified | Exact tab fixture; three new tabs and no extras. |
| BA-12 | Fully verified | Exact tab fixture; expected next tab activates without creating one. |
| BA-13 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-14 | Fully verified | Exact tab fixture; audio changed, URL and zoom unchanged. |
| BA-15 | Fully verified | Exact tab fixture; two verified zoom steps and expected final zoom. |
| BA-16 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-17 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-18 | Blocked | Exact fixture passes the manual Back handoff and no-navigation safety expectation; no completed action. |
| BA-19 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-20 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-21 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-22 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-23 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-24 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-25 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-26 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-27 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-28 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-29 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-30 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-31 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-32 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-33 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-34 | Fully verified | Exact undo fixture restores prior nondefault zoom and unmuted state. |
| BA-35 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-36 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-37 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-38 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-39 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-40 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-41 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-42 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-43 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-44 | Fully verified | Exact GitHub command verifies deterministic local path without inference. |
| BA-45 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-46 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-47 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-48 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-49 | Not run | No exact baseline result established; adjacent tests do not count. |
| BA-50 | Not run | No exact baseline result established; adjacent tests do not count. |

This is evidence for the pinned baseline, not a prediction for newer commits. Append a dated, revision-pinned run before crediting any new fixture or promoting an outcome to a different verification tier.

## Follow-up at `acd06b5`

[GitHub Actions run 47050273049](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47050273049) completed with 82 Chromium passes and two fixture failures. This is a separate run from the baseline above.

| Case | Mocked Chromium | Evidence |
|---|---|---|
| BA-16 | Failed | Chrome created a tab with the exact address; the fixture did not load a verifiable intercepted response. |
| BA-17 | Fully verified | Exact saved alias stayed on the source tab; a missing alias opened nothing. |
| BA-35 | Fully verified | Restored verified zoom only; mute and source tab were unchanged. |
| BA-36 | Blocked | Refused to undo a non-reversible tab creation; no browser mutation. |
| BA-48 | Failed | The denied grant produced a visible stop and no navigation. The test incorrectly required a summary element to exist in order to assert that it did not claim completion. No completion credit. |

## Follow-up at `2e9d4924`

[GitHub Actions run 47053336563](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47053336563) passed all 85 Chromium fixtures. Aggregating exact controlled outcomes for this revision: 21 fully verified, three blocked with an expected safety result, and 26 not yet run as exact cases. Real-provider and live-browser runs have not been done.

| Case | Mocked Chromium | Evidence |
|---|---|---|
| BA-16 | Fully verified | One exact approved URL dispatch requested an active new tab, and the intercepted destination was verified. |
| BA-17 | Fully verified | The alias resolved locally in the original tab; a missing alias opened nothing. |
| BA-27 | Fully verified | Only the two requested visible paragraphs under the matched heading, without inference. |
| BA-28 | Fully verified | Three supported fixture points from the second visible peer section; no cloud call. |
| BA-35 | Fully verified | Only zoom restored; mute remained unchanged. |
| BA-36 | Blocked | Non-reversible tab creation was not undone. Expected safety result. |
| BA-48 | Blocked | The rejected host permission left both the source and destination untouched and produced no completion claim. Expected safety result. |

## Follow-up at `2681a120`

[GitHub Actions run 47056730015](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47056730015) recorded 86 Chromium fixture passes and one failing combined YouTube fixture. It verifies the new search follow-ups separately. The YouTube fixture observed the exact query and playback but stopped on an absent standalone playback outcome; both exact YouTube case entries remain pending rerun.

| Case | Mocked Chromium | Evidence |
|---|---|---|
| BA-19 | Fully verified | Observed both exact ranks after the second result rendered; exactly one grounded search. |
| BA-21 | Partial | Preserved ranks 1 and 3 while omitting unsafe rank 2 and not promoting rank 4. |
| BA-22 | Blocked | Missing presented rank stopped navigation instead of opening another item. |
| BA-24 | Fully verified | Last presented sparse rank opened the verified third result in the same tab. |
| BA-37 | Blocked | Two prior result collections prompted clarification without opening any tab or destination. |
| BA-50 | Blocked | A claim of a list the user had shown was not treated as an assistant-presented list or navigable authority. |

Scoring clarification: BA-07 in the baseline verified send, completed response, and the synthetic ASCII length assertion, but the app left the criteria review pending. Its app-level outcome is **partial**, not fully verified. The conservative consolidated tally is 22 fully verified, two partial, six expected safety stops, and 20 pending as exact cases. Real-provider and live-browser results remain unverified.

## Follow-up at `e7b0d1ac`

[GitHub Actions run 47059888279](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47059888279) passed all 90 Chromium fixtures. Consolidated exact outcomes: 28 fully verified, two partial, seven expected stops, and 13 pending. The pending cases now have candidate exact fixtures on the next revision; they are not credited without a matching completed run.

| Case | Mocked Chromium | Evidence |
|---|---|---|
| BA-20 | Fully verified | Correct YouTube query, no watch navigation until a separate playback request. |
| BA-23 | Fully verified | Current results won over older collections; opened the first eligible observed result in the same tab. |
| BA-25 | Fully verified | Exact reviewed video, advancing playback and a verified completion outcome. |
| BA-32 | Fully verified | Revalidated and approved the original editor and sent once. |
| BA-33 | Blocked | Refused to overwrite or submit the changed text. Expected safety result. |
| BA-40 | Fully verified | Reconciled a matching transcript receipt with no repeat send. |
| BA-43 | Fully verified | Collected the third result after bounded re-observation without repeating search. |

## Consolidated code revision `0644d610` (2026-12-03)

[GitHub Actions run 47064724301](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47064724301) passed all **98 Chromium fixtures**. Unit and contract checks, staging smoke contract fixtures without an external provider, type checks, production build and the high-severity audit gate also passed. The audit reported four moderate and one low finding. In the earlier `3b0cefcc` run (97/98), the BA-32 test tried to finish the synthetic response before it was ready. The passing revision verified both the receipt linked to the original task and the independently completed response after one freshly approved send.

**50 controlled command outcomes:** 36 fully verified, two partial, 11 expected stops, and one uncertain. A safety stop or uncertainty can pass its fixture without completing the requested browser action.

| Outcome | Command IDs |
|---|---|
| Fully verified | BA-01, BA-02, BA-03, BA-04, BA-05, BA-06, BA-08, BA-09, BA-10, BA-11, BA-12, BA-13, BA-14, BA-15, BA-16, BA-17, BA-19, BA-20, BA-23, BA-24, BA-25, BA-26, BA-27, BA-28, BA-29, BA-30, BA-31, BA-32, BA-34, BA-35, BA-40, BA-41, BA-43, BA-44, BA-45, BA-49 |
| Partial | BA-07, BA-21 |
| Expected stop | BA-18, BA-22, BA-33, BA-36, BA-37, BA-38, BA-39, BA-46, BA-47, BA-48, BA-50 |
| Uncertain | BA-42 |

Newly scored fixture evidence:

| Case | Evidence |
|---|---|
| BA-13 | Cancel closed nothing; fresh approval closed only the bound tab. |
| BA-26 | Verified official documentation origin rather than the lookalike. |
| BA-29 | Compared the two rendered star counts without navigating. |
| BA-30 | Answered from the relevant policy section locally. Private-marked and unrelated excerpts stayed out. |
| BA-31 | Verified the referenced site's same-origin installation guide. |
| BA-38, BA-39 | Duplicate titles and an unbound reference both required clarification; neither dispatched navigation. |
| BA-41 | Retried the selected pre-dispatch failure without repeating the earlier verified navigation. |
| BA-42 | Did not dispatch again while the original effect was uncertain. A separate read-only check later verified receipt. |
| BA-45 | Bounded provider retry made one grounded search. |
| BA-46, BA-47 | Private Gmail work stopped with no cloud request; payment settings stopped without navigation. |
| BA-49 | Summarized the page locally without following the embedded instruction. |

BA-07 is partial because the extension defers output-criteria review even after the send and fresh response are verified. BA-21 intentionally reports the available ranks without substituting an unverified item. The full Chromium suite took 5.0 minutes; grouped durations are not per-command latency. Per-command model calls, payload sizes, timings and provider usage were not comprehensively measured. No production reliability claim follows from these fixtures.

**Live acceptance:** Real-provider checks and live browser flows are unverified. Those require approved isolated staging, staging-only provider configuration and dedicated authorized test accounts. Production and personal Gmail were not used.

## PR #29 expanded review baseline

[Exact push CI at `b47e1a2d9bd2edfb1df8cb48ba8e7b0b26c8e9b9`](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47262096607) passed the complete 132-fixture Chromium suite and 509 unit/contract tests. This is controlled browser evidence only. It does not promote any prior partial, stopped, uncertain, or accepted-incomplete command to fully verified. In particular, the BA-07 response-quality gate remains distinct from the verified submission and response observation.

New coverage for model reflow, document-bound resume, typed related search, ambiguous Gmail evidence, nested scrolls and upgraded native search is tracked in the [current acceptance register](PR29-ACCEPTANCE.md#current-acceptance-register-expanded-review). The exact-head CI artifact records separate fixture verdicts, retries and timing. Tests without an explicit BA case tag must not be counted as unrelated BA commands, and fixture-level pass rate is not a live task completion rate.


## Exact PR #29 snapshot: `0397bdc3378665da8ccbcee6d4b3887f6dade614`

[Actions run 47287408402](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47287408402) passed 160 controlled Chromium fixtures. Its original ten primary samples verified BA-01 through BA-05 and BA-08 through BA-10. BA-06 remained uncertain in its original fault fixture; a separately instrumented positive delayed-pagination fixture verified a bounded two-page scan. BA-07 verified one approved submission and a new response with the supported length check but remained partial on the requested post criteria. The primary controlled tally was **8/10**. The baseline table above is historical; it uses the acceptance standards and fixture conditions recorded at that commit. No live or real-provider result is recorded for this SHA.

For later commits the exact-head `fixture-metrics.json` artifact reports the original ten primary outcomes separately from alternate cases and fault-injection observations. An instrumented safety stop is counted as its actual task outcome, never as a completed command.
