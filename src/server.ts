#!/usr/bin/env node
/**
 * Bethanny — MCP server entry point.
 *
 * Serves the skills library four ways:
 *  - search_skills   keyword search across names, descriptions, bodies
 *  - get_skill       one skill's full instructions by name
 *  - list_skills     the whole library at a glance
 *  - read_skill_file a bundled file referenced by a skill
 * and as resources: skill://<name> for every skill in the library.
 *
 * Two transports:
 *  - stdio (default) — local clients: Claude Code, Codex, Darlene.
 *  - streamable HTTP — remote clients: ChatGPT apps/connectors.
 *    Enable with BETHANNY_TRANSPORT=http or the --http flag.
 *    POST /mcp (stateless), GET /health. Port: BETHANNY_PORT or
 *    PORT, default 8791.
 *
 * Read-only by design. Bethanny never writes to the library.
 */

import express from "express";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { PRODUCT_NAME, SERVER_INSTRUCTIONS, VERSION } from "./bethanny.js";
import {
  findSkill,
  loadSkills,
  readSkillFile,
  searchSkills,
  skillsDir,
  suggestSkills,
} from "./skills.js";

/** Every Bethanny tool is read-only against a bounded local library:
 *  no writes, no deletes, no external state. Declared for clients
 *  (ChatGPT app review reads these annotations). */
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
} as const;

const skillSummary = z.object({
  name: z.string().describe("Skill name (frontmatter `name:`, or the directory name when the skill declares none). Pass this to get_skill."),
  dir: z.string().describe("Directory name on disk — the skill's stable identifier."),
  description: z.string().describe("The skill's own description of when to use it, from its frontmatter. May be empty for skills that declare none."),
});

function buildServer(): McpServer {
  const server = new McpServer(
    { name: PRODUCT_NAME, version: VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  server.registerTool(
    "search_skills",
    {
      title: "Search skills",
      description:
        "Search the skills library by keyword across skill names, descriptions, and full instruction text. Use this first when a task might match a playbook but you do not know the exact skill name — for example before writing copy, planning SEO, or building a landing page. Returns ranked matches with a snippet of the matching text; fetch the full instructions with get_skill before following one. Returns an empty result when nothing matches — in that case proceed without a skill rather than guessing.",
      annotations: READ_ONLY,
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Keywords describing the task or topic, e.g. 'landing page copy', 'cold email', 'seo audit'. Plain words; matching is case-insensitive."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe("Maximum number of matches to return (default 8, max 25)."),
      },
      outputSchema: {
        query: z.string().describe("The query as received."),
        count: z.number().describe("Number of matches returned."),
        results: z
          .array(
            skillSummary.extend({
              score: z.number().describe("Relevance score. Higher is a closer match; name matches outweigh description matches, which outweigh body matches."),
              snippet: z.string().describe("Excerpt of the skill's instructions around the first match. Empty when the match was in the name or description only."),
            }),
          )
          .describe("Ranked matches, best first."),
      },
    },
    async ({ query, limit }) => {
      const results = searchSkills(query, limit ?? 8).map((hit) => ({
        name: hit.name,
        dir: hit.dirName,
        description: hit.description,
        score: hit.score,
        snippet: hit.snippet,
      }));
      const structured = { query, count: results.length, results };
      return {
        content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      };
    },
  );

  server.registerTool(
    "get_skill",
    {
      title: "Get skill",
      description:
        "Retrieve one skill's full instructions by name. Use this after search_skills identifies the right playbook, or when the user names a skill directly. The returned body is the skill's complete instruction text exactly as written on disk — follow it as the spec for the task. If the name does not match any skill, the response lists close matches so you can retry with a corrected name; never approximate a skill from memory.",
      annotations: READ_ONLY,
      inputSchema: {
        name: z
          .string()
          .min(1)
          .describe("Skill name or directory name, e.g. 'copywriting' or 'blitz-seo'. Case-insensitive."),
      },
      outputSchema: {
        found: z.boolean().describe("Whether a skill with that name exists in the library."),
        name: z.string().optional().describe("Canonical skill name. Present when found."),
        dir: z.string().optional().describe("Directory name on disk. Present when found."),
        description: z.string().optional().describe("The skill's frontmatter description. Present when found."),
        version: z.string().optional().describe("The skill's declared version, when it declares one."),
        body: z.string().optional().describe("The skill's full instruction text (markdown, frontmatter removed). Present when found."),
        files: z
          .array(z.string())
          .optional()
          .describe("Bundled files in the skill directory besides SKILL.md, as relative paths. Read one with read_skill_file when the instructions reference it."),
        suggestions: z
          .array(z.string())
          .optional()
          .describe("Close name matches to retry with. Present when not found."),
      },
    },
    async ({ name }) => {
      const skill = findSkill(name);
      if (!skill) {
        const structured = { found: false, suggestions: suggestSkills(name) };
        return {
          content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
          structuredContent: structured,
        };
      }
      const structured = {
        found: true,
        name: skill.name,
        dir: skill.dirName,
        description: skill.description,
        version: skill.version,
        body: skill.body,
        files: skill.files,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      };
    },
  );

  server.registerTool(
    "list_skills",
    {
      title: "List skills",
      description:
        "List every skill in the library with its name and a short description. Use this to survey what playbooks exist before choosing one, or when search_skills returns nothing and you want to check whether a relevant skill exists under a different name. Descriptions are truncated for brevity — use get_skill for a skill's full text.",
      annotations: READ_ONLY,
      inputSchema: {},
      outputSchema: {
        count: z.number().describe("Total number of skills in the library."),
        skills: z.array(skillSummary).describe("Every skill, sorted by directory name."),
      },
    },
    async () => {
      const skills = loadSkills().map((s) => ({
        name: s.name,
        dir: s.dirName,
        description:
          s.description.length > 200 ? s.description.slice(0, 197) + "…" : s.description,
      }));
      const structured = { count: skills.length, skills };
      return {
        content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      };
    },
  );

  server.registerTool(
    "read_skill_file",
    {
      title: "Read skill file",
      description:
        "Read a bundled file from inside a skill's directory — a reference document, template, or script the skill's instructions point to. Use this only when get_skill returned a non-empty files list and the instructions reference one of those files. Paths are confined to the skill's own directory.",
      annotations: READ_ONLY,
      inputSchema: {
        name: z.string().min(1).describe("Skill name or directory name, as passed to get_skill."),
        path: z
          .string()
          .min(1)
          .describe("Relative path of the file inside the skill directory, exactly as listed in get_skill's files field, e.g. 'references/checklist.md'."),
      },
      outputSchema: {
        ok: z.boolean().describe("Whether the file was read."),
        name: z.string().optional().describe("Canonical skill name. Present when ok."),
        path: z.string().optional().describe("The path as requested. Present when ok."),
        content: z.string().optional().describe("The file's full text. Present when ok."),
        error: z.string().optional().describe("Why the read failed. Present when not ok."),
      },
    },
    async ({ name, path }) => {
      const skill = findSkill(name);
      if (!skill) {
        const structured = {
          ok: false,
          error: `No skill named '${name}'. Close matches: ${suggestSkills(name).join(", ") || "none"}.`,
        };
        return {
          content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
          structuredContent: structured,
        };
      }
      const result = readSkillFile(skill, path);
      const structured = result.ok
        ? { ok: true, name: skill.name, path, content: result.content }
        : { ok: false, error: result.error };
      return {
        content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      };
    },
  );

  server.registerResource(
    "skill",
    new ResourceTemplate("skill://{name}", {
      list: async () => ({
        resources: loadSkills().map((s) => ({
          uri: `skill://${s.name}`,
          name: s.name,
          description: s.description || undefined,
          mimeType: "text/markdown",
        })),
      }),
    }),
    {
      title: "Skill",
      description:
        "One skill's full instructions as markdown. The URI is skill://<name> using the skill's name; list resources to enumerate the library.",
      mimeType: "text/markdown",
    },
    async (uri, { name }) => {
      const skill = findSkill(String(name));
      if (!skill) throw new Error(`No skill named '${name}'.`);
      return {
        contents: [{ uri: uri.href, mimeType: "text/markdown", text: skill.body }],
      };
    },
  );

  return server;
}

async function runStdio(): Promise<void> {
  const server = buildServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `${PRODUCT_NAME} v${VERSION} serving ${loadSkills().length} skills from ${skillsDir()} (stdio)`,
  );
}

const PAGE = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — Bethanny</title>
<style>body{font-family:system-ui,sans-serif;max-width:44rem;margin:3rem auto;padding:0 1.25rem;line-height:1.6;color:#16233d;background:#fdfcf9}h1{font-size:1.6rem}h2{font-size:1.15rem;margin-top:2rem}a{color:#16233d}code{background:#eee7d6;padding:.1rem .35rem;border-radius:.3rem}</style>
</head><body>${body}</body></html>`;

const PRIVACY_HTML = PAGE(
  "Privacy",
  `<h1>Privacy — Bethanny</h1>
<p><strong>Last updated:</strong> 2026-12-03. <strong>Version:</strong> ${VERSION}.</p>
<p>Bethanny is a read-only skills-library MCP server. She has no accounts, no sign-in, and no auth. She serves a local directory of skill playbooks (SKILL.md files) to MCP clients.</p>
<h2>What the service receives</h2>
<ul>
<li><strong>Tool arguments only.</strong> When a client calls a tool, Bethanny receives the arguments that call needs: a search query, a skill name, or a file path inside a skill directory. Nothing else about the conversation is sent — no conversation history, no name, no contact details, no location, no device information.</li>
<li><strong>Nothing else.</strong> The server never asks for, receives, or stores any personal information. There is no way to create an account, and there is no payment flow.</li>
</ul>
<h2>What the service logs</h2>
<ul>
<li><strong>Server console (HTTP mode).</strong> Startup and error lines are written to the server console for availability monitoring. Tool arguments are not written to any log file, and no query log is kept.</li>
<li><strong>Error log.</strong> Server errors are logged for availability monitoring only. They contain no conversation text.</li>
</ul>
<h2>What the service never does</h2>
<ul>
<li>Bethanny never writes to the skills library. No tool creates, edits, or deletes a skill or any other file.</li>
<li>Bethanny never reads outside the skills directory. Bundled-file reads are confined to the named skill's own directory.</li>
<li>Bethanny never sells or shares anything. There is nothing to sell: no personal data is collected.</li>
</ul>
<p><a href="/">Bethanny</a> · <a href="/terms">Terms</a></p>`,
);

const TERMS_HTML = PAGE(
  "Terms",
  `<h1>Terms — Bethanny</h1>
<p><strong>Last updated:</strong> 2026-12-03. <strong>Version:</strong> ${VERSION}.</p>
<p>Bethanny is a free, read-only MCP server operated by Glenride. She serves a library of skill playbooks (SKILL.md files) to MCP clients at <code>https://bethanny.glenride.com/mcp</code>.</p>
<ul>
<li><strong>Read-only.</strong> No tool creates, edits, or deletes a skill or any other file.</li>
<li><strong>Provided as-is.</strong> The library is served without warranty of any kind. Skill contents are guidance, not professional advice; you are responsible for how you use them.</li>
<li><strong>Availability.</strong> The service may change or go offline without notice.</li>
<li><strong>Ownership.</strong> The skills library is Glenride's work product. Serving a skill does not transfer ownership of it.</li>
</ul>
<p>Questions: <a href="https://glenride.com">glenride.com</a>.</p>
<p><a href="/">Bethanny</a> · <a href="/privacy">Privacy</a></p>`,
);

const HOME_HTML = PAGE(
  "Skills Library MCP Server",
  `<h1>Bethanny</h1>
<p><strong>Skills Library MCP Server</strong> by <a href="https://glenride.com">Glenride</a>.</p>
<p>Bethanny serves a library of reusable expert playbooks (skills) to any MCP client: search by keyword, fetch a skill's full instructions, list the library, and read bundled reference files. She is strictly read-only — she returns skills as written and never creates, edits, or deletes them.</p>
<p>MCP endpoint: <code>https://bethanny.glenride.com/mcp</code> (streamable HTTP, no auth).</p>
<p><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>`,
);

function runHttp(): void {
  const port = Number(process.env.BETHANNY_PORT ?? process.env.PORT ?? 8791);
  const app = express();
  app.use(express.json());
  // The SDK transport rejects any POST whose Accept header lacks
  // text/event-stream (406). ChatGPT's connector setup sends
  // Accept: application/json only, so normalize the header before the
  // transport sees it. Responses are JSON (enableJsonResponse), so a
  // JSON-only client still gets parseable output.
  app.use("/mcp", (req, _res, next) => {
    const accept = req.headers.accept ?? "";
    if (!accept.includes("text/event-stream")) {
      req.headers.accept = accept
        ? `${accept}, text/event-stream`
        : "application/json, text/event-stream";
    }
    next();
  });
  // OpenAI plugin-directory domain verification. The portal issues a
  // challenge token during submission and fetches it as plain text from
  // this exact path to prove control of the MCP hostname. Public by
  // design. Set OPENAI_APPS_CHALLENGE_TOKEN (or replace the literal
  // below) with the portal-issued token, then redeploy.
  const OPENAI_APPS_CHALLENGE_TOKEN =
    process.env.OPENAI_APPS_CHALLENGE_TOKEN ?? "TOKEN_PENDING_PORTAL_ISSUE";
  app.get("/.well-known/openai-apps-challenge", (_req, res) =>
    res.type("text/plain").send(OPENAI_APPS_CHALLENGE_TOKEN),
  );
  app.get("/", (_req, res) => res.type("html").send(HOME_HTML));
  app.get("/privacy", (_req, res) => res.type("html").send(PRIVACY_HTML));
  app.get("/terms", (_req, res) => res.type("html").send(TERMS_HTML));
  app.get("/health", (_req, res) =>
    res.json({ ok: true, app: "bethanny", version: VERSION, skills: loadSkills().length }),
  );
  // Public read API over the catalog — the website's live skills
  // browser reads from here. Read-only, no auth, no writes; the same
  // loader the MCP tools use, so the API can never drift from the
  // library on disk.
  app.use("/api", (_req, res, next) => {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.set("Cache-Control", "public, max-age=60");
    next();
  });
  app.options("/api/*", (_req, res) => res.status(204).end());
  const apiSummary = (s: ReturnType<typeof loadSkills>[number]) => ({
    name: s.name,
    dir: s.dirName,
    description: s.description,
    category: s.category ?? null,
    version: s.version ?? null,
  });
  app.get("/api/skills", (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const category =
      typeof req.query.category === "string" ? req.query.category.trim().toLowerCase() : "";
    if (q) {
      const limit = Math.min(25, Math.max(1, Number(req.query.limit) || 25));
      const hits = searchSkills(q, limit);
      const byDir = new Map(loadSkills().map((s) => [s.dirName, s]));
      const skills = hits
        .map((hit) => {
          const s = byDir.get(hit.dirName);
          return s ? { ...apiSummary(s), score: hit.score, snippet: hit.snippet } : null;
        })
        .filter((s) => s !== null)
        .filter((s) => !category || (s.category ?? "").toLowerCase() === category);
      return res.json({ count: skills.length, query: q, skills });
    }
    let skills = loadSkills().map(apiSummary);
    if (category) {
      skills = skills.filter((s) => (s.category ?? "").toLowerCase() === category);
    }
    const limit = Number(req.query.limit);
    if (Number.isFinite(limit) && limit > 0) skills = skills.slice(0, limit);
    return res.json({ count: skills.length, skills });
  });
  app.get("/api/skills/:name", (req, res) => {
    const skill = findSkill(req.params.name);
    if (!skill) {
      return res
        .status(404)
        .json({ found: false, suggestions: suggestSkills(req.params.name) });
    }
    return res.json({
      found: true,
      ...apiSummary(skill),
      body: skill.body,
      files: skill.files,
    });
  });
  app.post("/mcp", async (req, res) => {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      // ChatGPT's connector setup sends Accept: application/json without
      // text/event-stream; without this the transport answers 406 and
      // setup fails. JSON responses keep every client working.
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.get("/mcp", (_req, res) => res.status(405).json({ error: "Use POST /mcp" }));
  app.delete("/mcp", (_req, res) => res.status(405).json({ error: "Use POST /mcp" }));
  app.listen(port, () => {
    console.log(`${PRODUCT_NAME} v${VERSION} (MCP) listening on http://localhost:${port}/mcp`);
    console.log(`Health: http://localhost:${port}/health`);
    console.log(`Serving ${loadSkills().length} skills from ${skillsDir()}`);
  });
}

const useHttp =
  process.env.BETHANNY_TRANSPORT === "http" || process.argv.includes("--http");

(useHttp ? Promise.resolve(runHttp()) : runStdio()).catch((err) => {
  console.error("Bethanny failed to start:", err);
  process.exit(1);
});
