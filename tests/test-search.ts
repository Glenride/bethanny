/** Bethanny — search, lookup, and file-read tests. */
import assert from "node:assert";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findSkill,
  readSkillFile,
  searchSkills,
  suggestSkills,
} from "../src/skills.js";

const dir = mkdtempSync(join(tmpdir(), "bethanny-search-"));
function skill(name: string, description: string, body: string): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(
    join(dir, name, "SKILL.md"),
    `---\nname: ${name}\ndescription: "${description}"\n---\n${body}`,
  );
}
skill("copywriting", "Write landing page copy", "Headlines and offers for pages.");
skill("seo-audit", "Audit a site for search", "Covers copywriting basics in passing.");
skill("cold-email", "Write outbound email", "Subject lines and follow-ups.");

let passed = 0;
function check(label: string, fn: () => void): void {
  fn();
  passed++;
  console.log(`ok ${passed} - ${label}`);
}

check("name match outranks body match", () => {
  const hits = searchSkills("copywriting", 8, dir);
  assert.equal(hits[0].name, "copywriting");
  assert.ok(hits.some((h) => h.name === "seo-audit"));
  assert.ok(hits[0].score > hits[1].score);
});

check("snippet comes from the body around the match", () => {
  const hits = searchSkills("headlines", 8, dir);
  assert.equal(hits[0].name, "copywriting");
  assert.ok(hits[0].snippet.toLowerCase().includes("headlines"));
});

check("limit is respected and capped at 25", () => {
  assert.equal(searchSkills("write", 1, dir).length, 1);
  assert.ok(searchSkills("write", 100, dir).length <= 25);
});

check("no match returns empty", () => {
  assert.deepEqual(searchSkills("zzzznothing", 8, dir), []);
});

check("findSkill is case-insensitive and matches dir names", () => {
  assert.equal(findSkill("COPYWRITING", dir)?.name, "copywriting");
  assert.equal(findSkill("seo-audit", dir)?.name, "seo-audit");
  assert.equal(findSkill("nope", dir), undefined);
});

check("suggestSkills offers close names", () => {
  assert.ok(suggestSkills("copy", dir).includes("copywriting"));
});

check("readSkillFile reads inside the skill dir", () => {
  mkdirSync(join(dir, "copywriting", "references"), { recursive: true });
  writeFileSync(join(dir, "copywriting", "references", "swipe.md"), "swipe file");
  const s = findSkill("copywriting", dir)!;
  const r = readSkillFile(s, "references/swipe.md");
  assert.ok(r.ok && r.content === "swipe file");
});

check("readSkillFile blocks path traversal", () => {
  const s = findSkill("copywriting", dir)!;
  const r = readSkillFile(s, "../../etc/passwd");
  assert.ok(!r.ok);
});

check("readSkillFile reports missing files", () => {
  const s = findSkill("copywriting", dir)!;
  const r = readSkillFile(s, "references/missing.md");
  assert.ok(!r.ok);
});

console.log(`\ntest-search: ${passed} passed`);
