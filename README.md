# Browser Assistant

A Chrome MV3 conversational browser assistant. Sign in and open the side panel
to ask questions, perform reviewed browser operations, and follow up in one
conversation. Browser context and optional debugger screenshots work on
permitted foreground or background tabs. Use on-device English dictation to
compose your message and local speech to hear the streaming response.

Requires Node.js 22, pnpm 10, Chrome 116 or newer, and the configured
authenticated NestJS conversation backend. Run `corepack enable`, then
`pnpm install --frozen-lockfile` and `pnpm build`. Load the generated
`apps/extension/.output/chrome-mv3` folder via **Load unpacked** in
`chrome://extensions`.

[Conversation architecture and rollout](docs/CONVERSATIONAL-AGENT.md) ·
[Chrome setup and deployment](docs/DEPLOYMENT.md) · [Progress](docs/PROGRESS.md)

The extension communicates with the backend via authenticated WebSocket for
reasoning and task execution; the account and health routes use HTTP.
The former command mode and HTTP planner are retired. Coordinate backend
and extension upgrades and validate the release candidate before deployment.
Do not commit credentials or use confidential material in cloud testing.

### Offline voice (extension)

The extension packages an offline English fallback voice, built with CMU [Flite](https://github.com/festvox/flite/tree/6c9f20dc915b17f5619340069889db0aa007fcdc) (SLT and RMS) and wasi-sdk 25.0. On Linux x86_64 the first pnpm extension build, zip, test, or dev command downloads and verifies the pinned source and compiler archives. Later builds reuse the generated asset. Other build hosts can set `FLITE` to the pinned checkout and `WASI_SDK` to the extracted SDK directory, then run `bash tools/prepare-assistant-voice.sh`. The extension ZIP includes the Flite license notices. End users do not need a compiler, network access, or an account to speak results.
