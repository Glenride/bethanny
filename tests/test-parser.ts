/** Bethanny — frontmatter parser tests. */
import assert from "node:assert";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSkills, parseFrontmatter } from "../src/skills.js";

let passed = 0;
function check(label: string, fn: () => void): void {
  fn();
  passed++;
  console.log(`ok ${passed} - ${label}`);
}

check("double-quoted description with colons inside", () => {
  const { meta, body } = parseFrontmatter(
    '---\nname: copywriting\ndescription: "Write copy: headlines, pages, offers."\nmetadata:\n  version: 2.3.5\n---\n\n# Copywriting\n',
  );
  assert.equal(meta["name"], "copywriting");
  assert.equal(meta["description"], "Write copy: headlines, pages, offers.");
  assert.equal(meta["metadata.version"], "2.3.5");
  assert.ok(body.startsWith("# Copywriting"));
});

check("plain scalar description", () => {
  const { meta } = parseFrontmatter("---\nname: seo\ndescription: Audit a site\n---\nbody");
  assert.equal(meta["description"], "Audit a site");
});

check("folded block description", () => {
  const { meta } = parseFrontmatter(
    "---\nname: x\ndescription: >\n  First line\n  second line\n---\nbody",
  );
  assert.equal(meta["description"], "First line second line");
});

check("literal block description keeps newlines", () => {
  const { meta } = parseFrontmatter(
    "---\nname: x\ndescription: |\n  First line\n  second line\n---\nbody",
  );
  assert.equal(meta["description"], "First line\nsecond line");
});

check("no frontmatter returns whole file as body", () => {
  const { meta, body } = parseFrontmatter("# Just a heading\ntext");
  assert.deepEqual(meta, {});
  assert.equal(body, "# Just a heading\ntext");
});

check("missing name falls back to directory name; files listed", () => {
  const dir = mkdtempSync(join(tmpdir(), "bethanny-parser-"));
  mkdirSync(join(dir, "no-name-skill", "references"), { recursive: true });
  writeFileSync(
    join(dir, "no-name-skill", "SKILL.md"),
    "---\ndescription: Has no name field\n---\nBody text",
  );
  writeFileSync(join(dir, "no-name-skill", "references", "checklist.md"), "check");
  const skills = loadSkills(dir);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].name, "no-name-skill");
  assert.equal(skills[0].dirName, "no-name-skill");
  assert.deepEqual(skills[0].files, ["references/checklist.md"]);
});

check("directories without SKILL.md are skipped", () => {
  const dir = mkdtempSync(join(tmpdir(), "bethanny-skip-"));
  mkdirSync(join(dir, "empty"), { recursive: true });
  mkdirSync(join(dir, "real"), { recursive: true });
  writeFileSync(join(dir, "real", "SKILL.md"), "---\nname: real\n---\nB");
  const skills = loadSkills(dir);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].name, "real");
});

console.log(`\ntest-parser: ${passed} passed`);
