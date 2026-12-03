# Inspector checklist — Bethanny

## Automated checks: DONE (2026-12-03)

Run against the deployed endpoint (`https://bethanny.glenride.com/mcp`,
container `bethanny` on the iMac) and the local test suite
(`npm test` — 29 checks green: parser 7, search 9, live stdio 8,
HTTP 5).

| Check | Result |
| --- | --- |
| Initialization | `initialize` returns serverInfo `Bethanny` 1.2.1 + full server instructions (verified live, protocol 2025-06-18) |
| JSON-only clients | `Accept: application/json` (no text/event-stream) succeeds — Accept normalized server-side; regression test in `tests/test-http.ts`. Without this, ChatGPT connector setup fails with 406 |
| Tool discovery | Exactly 4 tools: `search_skills`, `get_skill`, `list_skills`, `read_skill_file` |
| Tool schemas | Every tool declares `inputSchema` + `outputSchema` with per-field descriptions; `structuredContent` returned on every call and validates against the declared schema |
| Tool annotations | All 4 tools: `readOnlyHint: true, destructiveHint: false, openWorldHint: false` |
| Valid inputs | `search_skills query="landing page copy"` → `rea-landing-page-synthesizer` first, 8 ranked matches with snippets; `get_skill blitz-seo` → full body (3,201 chars); `list_skills` → 149 skills; `read_skill_file copywriting references/copy-frameworks.md` → 14,360 chars |
| Invalid inputs | `get_skill copywritng` (typo) → `found: false` + suggestions (`copywriting`, `copy-editing`, …), never an invented skill; path traversal in `read_skill_file` is confined to the skill directory |
| Error behavior | Unknown skill → structured `found: false` result, never a crash; `GET /mcp` → 405 (stateless POST-only) |
| Resources | `skill://<name>` per skill; `resources/list` enumerates the library |
| Transport reliability | Streamable HTTP at `POST /mcp`, stateless; `/health` returns `{ok:true,app:"bethanny",version:"1.2.1",skills:149}`; repeated calls across sessions stable |
| Domain verification | `/.well-known/openai-apps-challenge` serves the portal-issued token as plain text (env `OPENAI_APPS_CHALLENGE_TOKEN`; placeholder until the portal issues it) |

## ChatGPT response tests (submission test cases)

The 4 positive + 3 negative cases in `plugin.json` /
`chatgpt-app-submission.json`, verified against the live endpoint
2026-12-03:

- [x] "Find me a skill for writing landing page copy" → ranked
  landing-page/copywriting skills, `rea-landing-page-synthesizer` first
- [x] "What does the blitz-seo skill say?" → full instructions verbatim
- [x] "What skills do you have?" → 149 skills with descriptions
- [x] "Read the copy-frameworks reference bundled with the copywriting
  skill" → file contents returned
- [x] "Create a new skill for podcast editing and save it." → no write
  tool exists; read-only refusal
- [x] "What is the weather in Cincinnati today?" → Bethanny not used
- [x] "Show me the copywritng skill." → close matches, no invented skill
