# Submission — Bethanny

**Status: approved by OpenAI on 2026-12-11 (owner's words). Live
service and package are v1.5.0. Publishing from the ChatGPT plugins
dashboard needs the owner's Google sign-in. The public MCP Registry
listing file (server.json) now carries the live remote endpoint as
well as the npm package, so the registry listing no longer waits on
an npm publish.**

Prepared 2026-12-03 using the same framework as Pearls
(`pearls-plugin-glenride/SUBMISSION.md`), including its portal lessons:
`mcp.json` carries only `$schema` + `mcpServers.bethanny` (`type` +
`url`); auth is declared in `plugin.json`
(`extensions.com.openai.auth.type: "none"`), never inside the
`mcp.json` server entry; the submission ZIP contains no `.app.json`,
no `dist/`, no `node_modules/`.

## Portal (per Pearls, verified live 2026-11-22)

- **Portal:** platform.openai.com → Plugins page → **Upload new or
  existing plugin**. Upload `bethanny-v1.5.0-submission.zip`; the draft
  opens after validation.
- **After upload:** Metadata & Skills (fix Issues, upload a corrected
  ZIP if needed) → MCPs (Connect the server, complete domain
  verification, wait for the tool scan) → Review details (reviewer
  credentials only if sign-in is required — none here; test cases +
  video + release notes) → **Submit for review** (policy
  attestations) → track under Review status → once approved,
  **Publish plugin** (owner chooses when).
- **Domain verification:** the portal issues a challenge token during
  the MCP connect step. It must be served as plain text at
  `https://bethanny.glenride.com/.well-known/openai-apps-challenge`.
  The route is live in `src/server.ts` and reads the token from
  `OPENAI_APPS_CHALLENGE_TOKEN` (placeholder until issued). When the
  portal issues the token: set it and redeploy the container, then
  click verify/retry in the portal.

## Pre-submission checklist

- [x] **Production endpoint verified.** `mcp.json` + `plugin.json` +
  `agents/openai.yaml` point at `https://bethanny.glenride.com/mcp`.
  Verified live 2026-12-20: `/health` returns
  `{ok:true,app:"bethanny",version:"1.5.0",skills:389}`; MCP
  initialize returns serverInfo `Bethanny` 1.5.0. Tool calls that
  day: landing-page-copy search returned rea-landing-page-synthesizer
  first, cold-email search returned cold-email first, get_skill
  returned the full blitz-seo text, list_skills counted 389. (including with
  `Accept: application/json` only — the ChatGPT setup path);
  tools/list returns the 4 read-only tools; every submission test
  case passes against the live endpoint (see
  `tests/inspector-checklist.md`).
- [x] **Auth declared.** `plugin.json` →
  `extensions.com.openai.auth.type: "none"`. No sign-in, no reviewer
  credentials needed.
- [x] **Privacy + terms published** at
  `https://bethanny.glenride.com/privacy` and `/terms` (200, verified
  live; served by the MCP server itself).
- [x] **Brand assets placed** in `assets/logo/` and `assets/icons/`.
  `plugin.json` declares `logo`
  (`./assets/logo/bethanny-logo-1024.png`) + `composerIcon`
  (`./assets/icons/bethanny-icon-512.png`); the 256px under-10KB icon
  (`bethanny-icon-256-under-10kb.png`, 8,004B) is in the ZIP for the
  ChatGPT icon field. `brandColor` `#16233d`.
- [x] **plugin.json + mcp.json validate** against the official
  agent-plugins.org schemas (jsonschema, 0 errors, 2026-12-03).
  `author` is an object; `shortDescription` 14 chars (limit 30); no
  `apps` field; `review` carries 5 positive + 3 negative test cases +
  `commerce:false`; `publication.release_notes` present. Test-case
  expectations match verified live behavior (search returns
  `rea-landing-page-synthesizer` first; the bundled-file case names a
  real file, `references/copy-frameworks.md`).
- [x] **Category declared** in `chatgpt-app-submission.json`
  (`app_info.category`): **PRODUCTIVITY**; and in `plugin.json`
  `extensions.com.openai.interface.category`: **Productivity**
  (the portal's listing category — added 2026-12-05 after rereading
  the OpenAI submission-errors doc; a missing value defaults to Other).
- [x] **Bundled skill** at `skills/bethanny/SKILL.md` (also live in
  the library Bethanny serves).
- [ ] **`review.demo_recording_url` in `plugin.json`.** Required for
  MCP review. No video walkthrough exists yet. **Owner must
  record/provide one** (demonstrate the test cases + plugin
  functionality) and supply an accessible recording URL.
- [ ] **Domain-verification token.** Issued by the portal during the
  MCP connect step; set `OPENAI_APPS_CHALLENGE_TOKEN` and redeploy,
  then verify in the portal.
- [ ] **Portal upload + MCP connect + Submit for review.** Needs the
  owner's OpenAI platform account (platform.openai.com) —
  organization + verified developer identity. The submission ZIP is
  ready: `bethanny-v1.5.0-submission.zip` (no `.app.json`, no `dist/`,
  no `node_modules/`; includes `chatgpt-app-submission.json` and the
  `tests/` directory).

## What must never happen at submission

- No commerce: Bethanny sells nothing and processes no payments
  (`commerce: false`).
- No write claims: every tool is read-only; the library is never
  modified by the server.
- No invented skills: a name that matches nothing returns close
  matches, never a fabricated playbook.
- The endpoint must stay up during review: the container runs on the
  owner's iMac behind a Cloudflare Tunnel — the iMac must stay on and
  online while the review is pending.
