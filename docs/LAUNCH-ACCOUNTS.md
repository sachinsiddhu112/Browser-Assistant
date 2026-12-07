# Launch accounts and cloud quota

Apply `apps/backend/sql/001-launch-accounts.sql` to the dedicated Supabase project before enabling account mode. NestJS uses the Supabase PostgREST RPC interface. It does not require a direct Postgres connection string. The migration grants the RPCs only to the server's service role and puts underlying tables in a private schema.

Set the following in Railway:

| Variable | Purpose |
| --- | --- |
| `PLANNER_ACCOUNT_MODE=true` | Require individual accounts. Overrides legacy anonymous and shared-token modes. |
| `ACCOUNT_PUBLIC_ORIGIN` | Exact HTTPS origin of this backend. |
| `PLANNER_EXTENSION_ORIGIN` | Exact release extension origin, `chrome-extension://<id>`. Stage the same flow with a separate extension ID and backend if needed. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Web application OAuth client. Register `ACCOUNT_PUBLIC_ORIGIN/accounts/google/callback` as its redirect. |
| `ACCOUNT_STATE_SECRET` | Stable high-entropy server secret, at least 32 characters. Changing it also changes the pseudonymous account identifiers. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Project HTTPS origin and server-only service-role credential. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Dedicated provider credentials and server-chosen model. |
| `PLANNER_DAILY_CALL_CAP` | Global admitted-call ceiling per UTC day. Set this according to the launch budget. |
| `PLANNER_CLOUD_DISABLED=true` | Emergency toggle for inference. |

Build the extension with the intended backend origin. Use a Google External consent screen and a test user during staging. Do not ship the backend in legacy planner mode. The extension has no provider, OAuth client, or database secret.

The extension launches the backend's Google flow with a challenge. The backend binds the Google exchange to signed expiring state and Google PKCE. A short-lived one-time ticket can only be redeemed by the extension instance holding the corresponding verifier. Supabase stores opaque session hashes. Sessions expire after seven days, and sign-out revokes the current session. Account deletion revokes all sessions and pending tickets. Pseudonymous reservations remain briefly so deleting and recreating an account cannot reset its quota.

All account-mode planner operations use the existing strict request and response schemas. Admission is atomic before upstream dispatch. Each account receives 100 calls per UTC date and at most ten per minute. The service also caps calls per network and total daily calls. Duplicate request IDs are rejected before dispatch. A deliberately new request ID is a new quota attempt. The service does not store prompt text or model output in the quota ledger.

A Chrome extension is a public client. Origin checks are defense in depth. Account authentication, the fixed planner protocol, and shared quotas are the trust boundary. Natural-language ambiguity can still require a model call, and an allowed action carrying user text is not proof of user intent.

Before rollout, apply the migration to staging and exercise Google sign-in, revocation, the 100th and 101st requests, overlapping admissions, duplicate request IDs, and local commands at quota. The launch call cap is an admission count, not a dollar amount. Configure provider spend limits independently.
