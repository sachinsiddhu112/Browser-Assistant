# Browser Assistant

A Chrome MV3 preview for local browser tasks. Use typed commands or, on
compatible installations, on-device English dictation and intent suggestions.
The extension can search, scroll, inspect pages, navigate tabs, and let you
choose a YouTube result to open. Guided tasks can continue after approved
same-site links. Form drafts can be reviewed and filled locally; the extension
does not submit forms. Use `Research …` or `Compare …` to review and compare up
to three public sources, and **Speak results** to hear answers through an
installed device voice.

Requires Node.js 22 and pnpm 10. Run `corepack enable`, then
`pnpm install --frozen-lockfile` and `pnpm build`. Load the generated
`apps/extension/.output/chrome-mv3` folder via **Load unpacked** in
`chrome://extensions`.

[Chrome setup and optional backend deployment](docs/DEPLOYMENT.md) ·
[Architecture](docs/ARCHITECTURE.md) · [Progress](docs/PROGRESS.md)

The extension’s built-in commands and explicit form drafts do not require a
backend. Free-form tasks prefer on-device processing and fall back automatically to the
online planner after you run a task. Use public pages and non-confidential commands. The optional NestJS service provides the bounded planner and its
health endpoint. See [the public cloud pilot](docs/PUBLIC-CLOUD-PILOT.md) for
budget and deployment settings. Do not commit credentials.

### Offline voice (extension)

The extension packages an offline English fallback voice, built with CMU [Flite](https://github.com/festvox/flite/tree/6c9f20dc915b17f5619340069889db0aa007fcdc) (SLT and RMS) and wasi-sdk 25.0. On Linux x86_64 the first pnpm extension build, zip, test, or dev command downloads and verifies the pinned source and compiler archives. Later builds reuse the generated asset. Other build hosts can set `FLITE` to the pinned checkout and `WASI_SDK` to the extracted SDK directory, then run `bash tools/prepare-assistant-voice.sh`. The extension ZIP includes the Flite license notices. End users do not need a compiler, network access, or an account to speak results.
