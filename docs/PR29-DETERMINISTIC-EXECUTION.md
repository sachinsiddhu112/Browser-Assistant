# PR #29, original Phase 3: deterministic execution

This is the original deterministic-execution workstream, not row 3
(continuation and recovery) of the expanded acceptance register.

## Run task and verification

The side panel calls `runChromeAgent`, which binds user-authored intent, provides
fresh browser observations and registered handlers, and calls `runBrowserAgent`.
`TaskState` owns the next eligible objective; the runtime resolves and
revalidates declared dependencies through `ObjectiveOutputStore` before choosing
an action. The same `ExecutableToolRegistry` schedules known navigation, tab and
search actions, grounded composer operations, and local candidate decisions.
No missing local input grants a model the capability to invent a replacement.
The scheduler can request bounded observation, explicitly request semantic
resolution, or stop. Reviews are kept in the handlers for the exact resource and
candidate, not inferred from readiness.

Just before a registered browser effect, the runtime validates and prepares its
action, writes the existing dispatch reservation, and checks the typed resource
again. A failed check before invoking the handler is recorded as not dispatched.
An invoked action without verification is uncertain and is not automatically
repeated. Only successful independent capability checks advance the objective or
produce a typed resource for its consumers. Reads, verification, and existing
dedicated adapters use the same browser authorization and journal where applicable;
no new ledger or browser API is exposed to a model.

## Capability-level execution matrix

| Existing capability/tool | Input and deterministic eligibility | Semantic input or unsupported cases | Actual executor and verification | Controlled coverage |
|---|---|---|---|---|
| `resolve`, `resolve_site` | Grounded named destination; unique saved or known binding | Ambiguous/unfamiliar site may need semantic destination resolution; unsafe or unbound address stops | Destination resolver and access review; exact eligible candidate, never raw provider URL authority | named navigation, dynamic agent |
| `navigate` | Declared local candidate, allowed placement and optional verified TabRef | No provider call after candidate binding; rule-bound section discovery may need observation | Registry and BrowserAdapter; check permission and independently verify destination and exact landing document | novel compounds, retained source, section summary |
| `tab` | Source-authorized operation and exact count; verified tab or page when graph declares it | Browser Back remains blocked if the destination cannot be preflighted. A verified switch to an allocated blank tab does not authorize zoom: the page still needs an eligible, observable HTTPS URL. No additional tab or navigation is invented. | BrowserAdapter allocation, activation and settings; pin neighbor, actual tab, zoom/mute and receipt; no replay on uncertain acknowledgment | ordered plan, tab benchmark, novel compounds |
| Close, targeted undo | Explicit supported close or journaled exact reversible settings | No arbitrary document close or fabricated undo history | Existing close approval and reversible handlers; document, settings and outcome rechecked | context journal, router and reversible fixtures |
| `search`, `youtube_search` | Grounded engine, query, addressed tab and placement; typed source and exact disclosure review for eligible derived text | No reconstruction after authority; private content is not a public query | Registered public search handlers; verify landing and query; typed producer for list/item consumers | new tab search, search followup, section summary, novel compounds |
| Website-native search | Exact authorized literal query, pinned public website and eligible unique control | Unsupported or ambiguous controls stop, never fallback to public search | Existing dedicated native/scripted search adapters; review where applicable, one reservation, stable results associated with query | native search, scripted native search |
| List and document read | Exact count or text/heading/section on verified document; bounded evidence | Summary generation or ambiguous semantic evidence may need permitted inference | Run task read path; witness content, rank or count, publish only verified evidence | page discovery, section summary, retained source |
| `resolve_item`, `open_link` | Grounded ordinal/title/description and fresh observed identity, optional exact typed collection | Comparing relevant/official search candidates can need scoped semantic resolution and review; ambiguity stops | Target resolver with bounded discovery and registered open; fresh target and landing verification | visible items, nested discovery, reviewed search objective |
| `play_media` | Verified observed video item and required review | Ambiguous player/item or playback denial stops; landing alone not completion | Media adapter with independent playback and unchanged document evidence | visible items, dynamic agent |
| `draft`, `send_prompt` | Exact literal or separately generated draft; fresh unique controls and exact verified document; separate review for entry and send | Draft generation can require inference; no model needs to select the send control for a verified draft. Uncertain submission uses only read reconciliation. | Registered composer handlers; verify actual text on bound document and associated recorded submission/response | destination continuity, uncertain/lost receipt, deterministic composer |
| `wait`, `scroll`, `expand`, `select_option` | Existing bounded observed controls; no authority from a missing graph input | Some qualified legacy actions may need semantic interpretation or no action is supported | Registered bounded observation/movement/interaction handlers; review as applicable, pin control and actual change | staged catalogs, current-page and dynamic-agent fixtures |
| `mail_preview`, `mail_find`, `mail_next`, application evidence | Original local mailbox and query/approved progression; existing privacy and budgets | Protected surfaces never sent to cloud, unread review stays separately approved | Dedicated bounded mailbox handlers and session ledger; exact account/route/thread and outcome | Gmail native narrowing, open-mail evidence |
| `research`, `youtube_play`, `application_lookup` | Grounded legacy handoff | Not a verified browser mutation or task fulfillment | Registered handoff tools and existing review; no objective credit for a handoff acknowledgment | runtime and dynamic agent |
| Unsupported graph capability | No registered/eligible input | Stop without model-supplied effect or fallback | Registry readiness and task outcome evaluator | unsupported and stale-resource tests |

## Test interpretation and provider policy

Structural inference reasons mark interpretation, reference and destination
resolution, draft generation, summarization, bounded replanning and the legacy
semantic lane. These metadata cannot contain user text, page content, credentials
or URLs. Deterministic dispatch counts are separate from provider calls. For
Chrome, network and on-device responses in the regression suite are controlled
fixtures, not live-provider validation.

The Phase 2 baseline `10dfa317e8f87d37d6425906906d046f8f5d9728` passed [233 Chromium fixtures](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47392463758).
Use the PR check's exact build identity and CI artifacts; a passing prior run
does not certify a later commit. Real-site and real-provider tests require a
commit-matched isolated environment with explicit access.

[The initial Phase 3 run on `4c994b026f95097d2a2807a70eb3039e3866eb7e`](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47395529652)
passed 234/236 Chromium fixtures. Its traces showed that the literal composer test had no
eligible shared composer container and that Chrome did not expose an eligible web-page URL
for the allocated blank tab. The corrected composer fixture uses one exact form and
requires separate approvals, one verified submission and an associated completed response.
The blank-tab regression verifies two distinct allocations, the exact previous-tab switch,
zero zoom dispatches and a truthful 3/4 partial outcome. Zoom on a verified HTTPS tab
remains covered by the positive navigation-and-settings composition. This does not grant
extension-wide tab URL access or try settings on an opaque or privileged origin.

[The follow-up on `9eeeaa7941f9cf3ab420a7cb59d712d94e82fc3e`](https://github.com/sachinsiddhu112/Browser-Assistant/actions/runs/47399026489)
passed 235/236, including the reviewed composer. The remaining fixture exposed a
provider request before scheduling an already-grounded standalone tab sequence.
Run task now checks whole-request tab authority before reaching the generic
objective interpreter. The same regression still requires zero local and cloud
requests, the exact allocated target and no dispatch of unsafe zoom.
