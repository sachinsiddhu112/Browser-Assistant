# Staging provider smoke check

This opt-in check makes real inference calls through an already deployed, approved **staging** Browser Assistant backend. It does not deploy anything, open a browser, submit a draft, read user content, or test production. Run only with explicit authorization for the exact staging service and provider spend. Do not point it at an arbitrary or untrusted hostname.

From the repository root, after installing workspace dependencies:

```sh
pnpm --filter @browser-assistant/backend exec node --import tsx ../../tools/staging-provider-smoke.ts \
  --staging-url https://browser-assistant-staging.example.com \
  --revision "$(git rev-parse HEAD)" \
  --approved-staging
```

Replace the hostname with the approved service and ensure the command's revision is the full lowercase commit expected **on staging**, not an unrelated local branch. The host must include a distinct `staging` or `preview` label and must not include `prod` or `production`. The URL must be a bare HTTPS origin. If that service requires its planner bearer token, provide `BROWSER_ASSISTANT_SMOKE_TOKEN` through the local secret environment; do not put it in the command or use a production token. The runner does not need an OpenAI API key.

The check requires `/health` to identify the service and return the exact revision from the hosting platform. The Railway backend adds `revision` only if `RAILWAY_GIT_COMMIT_SHA` is available as a full lowercase commit SHA. Older builds, deployments without a platform SHA, and mismatches stop before inference. An approved infrastructure-supplied `X-Browser-Assistant-Revision` response header can also attest the revision; if both exist, both must match. Do not run across an active staging rollout.

There are at most two model calls, with no retries: a synthetic objective-graph request and a synthetic snapshot-bound next-action request. Both must conform to the shared validators and produce the expected harmless proposal. Outputs are JSON lines with probe names, pass/fail, finite codes, HTTP statuses, latency and validated correlation IDs. Raw requests, responses, errors, origin and bearer tokens are never printed. An incomplete, rejected or invalid probe returns a nonzero exit status.

Run the offline fixture tests without any network or provider calls:

```sh
pnpm --filter @browser-assistant/backend exec node --import tsx --test ../../tools/staging-provider-smoke.test.ts
```

A passing staging check verifies these two backend-to-provider contract paths. It is not an end-to-end Chrome test and does not establish correctness on live websites or with private data.
