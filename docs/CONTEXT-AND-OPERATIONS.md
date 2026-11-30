# Context and browser operations

Natural language is input, not a browser command. Treat the system as two layers with a narrow typed interface.

## 1. Context for decisions

- **User goal:** the latest command and a pending clarification only if the user is answering it.
- **Verified history:** bounded per-window turns with actual outcomes (for example, search results opened, reviewed destination opened, or video playback verified), not planned work or claimed success. Separate the immediate task's verified progress from older turns.
- **Current observation:** an ordered inventory of eligible visible items on the active permitted document, including titles and capabilities. Generic pages use visible semantic links and main content; site adapters improve evidence for specialized results. Recent site state is not a substitute for observing the current page.
- URLs, tab and document IDs, and approval data stay local. The model uses titles, positions and indices. Page labels are untrusted evidence. If the intended item isn't in view or is ambiguous, ask rather than guessing.
- Bind the plan to the observed document and ordered catalog. Refresh after browser changes and navigation; do not reuse old indices.

## 2. Browser execution

- The model proposes a typed action from a finite contract, such as scroll, propose opening link N, or propose playing a supported video N. It cannot supply arbitrary script, a CSS selector, or its own target URL.
- The extension resolves the index, validates the current tab, document, target and capability, then presents consequential destinations for approval. Revalidate against the page after approval. Verify the actual outcome and record it for the next step.
- Standards-based links work without a site-specific policy. A site adapter is appropriate when semantics differ (such as a YouTube result versus an arbitrary site's Play button), not to match alternate phrasings.
- Permissions and user approval remain separate. Do not extend the model's authority to payments, submissions or arbitrary custom controls.
- Tests should cover the same operation requested by title and ordinal, current versus historical references, stale or missing targets, approval and actual results. Site fixtures verify the contract and executor; exercise live priority sites separately.

### Navigation completion

Open-link is a terminal navigation action. It does not trigger inference on the destination. Follow-link can continue on a reviewed, verified destination only once per command when the user requested work beyond opening. Tab placement is explicit, and a verified exact title or ordinal skips internal review only when Chrome has already shared the destination. Browser permissions cannot be bypassed.
