/**
 * Bethanny — streamable HTTP transport test.
 *
 * Spawns the built server in HTTP mode on a test port and drives it
 * with the official SDK client over StreamableHTTP: initialize,
 * tools/list, one tool call, plus a raw /health check. This is the
 * transport ChatGPT apps/connectors use.
 */
import assert from "node:assert";
import { spawn, type ChildProcess } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8799;
const base = `http://localhost:${PORT}`;

const proc: ChildProcess = spawn("node", [join(root, "dist", "server.js")], {
  env: { ...process.env, BETHANNY_TRANSPORT: "http", BETHANNY_PORT: String(PORT) },
  stdio: ["ignore", "pipe", "pipe"],
});

async function waitForHealth(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("server did not come up on /health");
}

let passed = 0;
function check(label: string, cond: boolean): void {
  assert.ok(cond, label);
  passed++;
  console.log(`ok ${passed} - ${label}`);
}

try {
  await waitForHealth();
  const health = (await (await fetch(`${base}/health`)).json()) as {
    ok: boolean;
    app: string;
    skills: number;
  };
  check("/health reports ok with a skill count", health.ok && health.app === "bethanny" && health.skills > 0);

  const client = new Client({ name: "bethanny-http-test", version: "1.1.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));

  const tools = await client.listTools();
  check("tools/list over HTTP returns four tools", tools.tools.length === 4);
  check(
    "tools carry read-only annotations",
    tools.tools.every((t) => t.annotations?.readOnlyHint === true),
  );

  const search = await client.callTool({
    name: "search_skills",
    arguments: { query: "cold email" },
  });
  const data = search.structuredContent as { count: number; results: { name: string }[] };
  check("search_skills over HTTP finds cold-email", data.results[0]?.name === "cold-email");

  await client.close();

  // Regression: ChatGPT's connector setup sends Accept: application/json
  // only. The SDK transport 406s that; the server must normalize it and
  // answer with plain JSON.
  const rawInit = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "json-only-test", version: "1.0" },
      },
    }),
  });
  const rawBody = (await rawInit.json()) as { result?: { serverInfo?: { name?: string } } };
  check(
    "initialize with Accept: application/json only succeeds (ChatGPT setup)",
    rawInit.ok && rawBody.result?.serverInfo?.name === "Bethanny MCP Server",
  );
} finally {
  proc.kill();
}

console.log(`\ntest-http: ${passed} passed`);
