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

function runHttp(): void {
  const port = Number(process.env.BETHANNY_PORT ?? process.env.PORT ?? 8791);
  const app = express();
  app.use(express.json());
  app.get("/health", (_req, res) =>
    res.json({ ok: true, app: "bethanny", version: VERSION, skills: loadSkills().length }),
  );
  app.post("/mcp", async (req, res) => {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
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
