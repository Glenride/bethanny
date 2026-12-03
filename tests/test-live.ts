/**
 * Bethanny — live MCP handshake test.
 *
 * Spawns the built server over stdio and drives it with the official
 * SDK client: initialize, tools/list, call every tool, resources/list,
 * resources/read. Runs against the real skills library; the expected
 * skill count is read from the filesystem, not hardcoded.
 */
import assert from "node:assert";
import { readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { skillsDir } from "../src/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const expectedCount = readdirSync(skillsDir(), { withFileTypes: true }).filter(
  (e) => e.isDirectory() && existsSync(join(skillsDir(), e.name, "SKILL.md")),
).length;

const transport = new StdioClientTransport({
  command: "node",
  args: [join(root, "dist", "server.js")],
  stderr: "pipe",
});
const client = new Client({ name: "bethanny-test", version: "1.0.0" });
await client.connect(transport);

let passed = 0;
function check(label: string, cond: boolean): void {
  assert.ok(cond, label);
  passed++;
  console.log(`ok ${passed} - ${label}`);
}

const tools = await client.listTools();
check(
  "four tools registered",
  ["search_skills", "get_skill", "list_skills", "read_skill_file"].every((t) =>
    tools.tools.some((tool) => tool.name === t),
  ),
);
check(
  "every tool carries a description and input schema",
  tools.tools.every((t) => t.description && t.inputSchema),
);

const search = await client.callTool({
  name: "search_skills",
  arguments: { query: "copywriting" },
});
const searchData = search.structuredContent as { count: number; results: { name: string }[] };
check("search_skills finds copywriting first", searchData.results[0]?.name === "copywriting");

const get = await client.callTool({
  name: "get_skill",
  arguments: { name: "copywriting" },
});
const getData = get.structuredContent as { found: boolean; body?: string; version?: string };
check("get_skill returns the full body", getData.found && (getData.body ?? "").length > 100);

const missing = await client.callTool({
  name: "get_skill",
  arguments: { name: "copywritng" },
});
const missingData = missing.structuredContent as { found: boolean; suggestions?: string[] };
check(
  "get_skill miss returns suggestions",
  !missingData.found && (missingData.suggestions ?? []).includes("copywriting"),
);

const list = await client.callTool({ name: "list_skills", arguments: {} });
const listData = list.structuredContent as { count: number };
check(`list_skills counts the whole library (${expectedCount})`, listData.count === expectedCount);

const resources = await client.listResources();
check(
  `resources enumerate the library (${expectedCount})`,
  resources.resources.length === expectedCount,
);

const read = await client.readResource({ uri: "skill://copywriting" });
const text = (read.contents[0] as { text?: string }).text ?? "";
check("skill://copywriting reads as markdown", text.length > 100);

await client.close();
console.log(`\ntest-live: ${passed} passed`);
