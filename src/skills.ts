/**
 * Bethanny — skills library loader.
 *
 * Reads a directory of skills (one folder per skill, each holding a
 * SKILL.md with YAML frontmatter) fresh on every call. The library is
 * small (hundreds of small files), so live reads beat caching: a new
 * skill folder is served on the next request with no restart.
 *
 * The frontmatter parser is deliberately small — it handles the
 * shapes actually used in this library: plain scalars, single- and
 * double-quoted scalars, folded/literal block scalars (`>` / `|`),
 * and one nested level (`metadata.version`). A skill whose
 * frontmatter has no `name:` falls back to its directory name.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";

export interface Skill {
  /** Frontmatter `name:`, or the directory name when absent. */
  name: string;
  /** Directory name — the stable identifier on disk. */
  dirName: string;
  /** Frontmatter `description:` ("" when absent). */
  description: string;
  /** Frontmatter `metadata.version` when present. */
  version?: string;
  /** Frontmatter `category:` (or `metadata.category`) when present. */
  category?: string;
  /** Markdown body after the frontmatter block. */
  body: string;
  /** Absolute path of the skill directory. */
  dir: string;
  /** Relative paths of the skill's other files (everything but SKILL.md). */
  files: string[];
}

export interface SearchHit {
  name: string;
  dirName: string;
  description: string;
  score: number;
  snippet: string;
}

export function skillsDir(): string {
  return (
    process.env.BETHANNY_SKILLS_DIR ??
    join(homedir(), "workspace", "custom-skills")
  );
}

/** Parse the YAML frontmatter block of a SKILL.md. Returns the flat
 *  metadata map (nested keys dotted, e.g. "metadata.version") and the
 *  markdown body. A file with no frontmatter returns an empty map and
 *  the whole file as body. */
export function parseFrontmatter(raw: string): {
  meta: Record<string, string>;
  body: string;
} {
  if (!raw.startsWith("---")) return { meta: {}, body: raw };
  const end = raw.indexOf("\n---", 3);
  if (end === -1) return { meta: {}, body: raw };
  const block = raw.slice(3, end);
  const body = raw.slice(end + 4).replace(/^(\r?\n)+/, "");

  const meta: Record<string, string> = {};
  const lines = block.split(/\r?\n/);
  let parentKey = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    const m = line.trim().match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    const [, key, rest] = m;
    const fullKey = indent > 0 && parentKey ? `${parentKey}.${key}` : key;
    if (indent === 0) parentKey = rest === "" ? key : "";

    if (rest === ">" || rest === "|" || rest === ">-" || rest === "|-") {
      const collected: string[] = [];
      while (
        i + 1 < lines.length &&
        (lines[i + 1].startsWith(" ") || lines[i + 1].startsWith("\t") || !lines[i + 1].trim())
      ) {
        i++;
        collected.push(lines[i].trim());
      }
      meta[fullKey] = collected.filter(Boolean).join(rest.startsWith(">") ? " " : "\n");
      continue;
    }
    if (rest === "") continue; // parent key for a nested block
    meta[fullKey] = unquote(rest.trim());
  }
  return { meta, body };
}

function unquote(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else if (entry.isFile()) out.push(full.slice(base.length + 1));
  }
  return out.sort();
}

/** Load every skill in the library. Directories without a SKILL.md
 *  are skipped. Sorted by directory name. */
export function loadSkills(dir: string = skillsDir()): Skill[] {
  if (!existsSync(dir)) return [];
  const skills: Skill[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillDir = join(dir, entry.name);
    const skillFile = join(skillDir, "SKILL.md");
    if (!existsSync(skillFile)) continue;
    const raw = readFileSync(skillFile, "utf8");
    const { meta, body } = parseFrontmatter(raw);
    skills.push({
      name: meta["name"] || entry.name,
      dirName: entry.name,
      description: meta["description"] ?? "",
      version: meta["metadata.version"] || meta["version"] || undefined,
      category: meta["category"] || meta["metadata.category"] || undefined,
      body,
      dir: skillDir,
      files: listFiles(skillDir).filter((f) => f !== "SKILL.md"),
    });
  }
  return skills.sort((a, b) => a.dirName.localeCompare(b.dirName));
}

/** Find one skill by frontmatter name or directory name,
 *  case-insensitive. */
export function findSkill(name: string, dir: string = skillsDir()): Skill | undefined {
  const needle = name.trim().toLowerCase();
  return loadSkills(dir).find(
    (s) => s.name.toLowerCase() === needle || s.dirName.toLowerCase() === needle,
  );
}

/** Close matches for a name that did not resolve — used in the
 *  not-found response so the caller can correct itself. Scores
 *  substring hits, shared prefixes, and edit distance so a typo
 *  like "copywritng" still finds "copywriting". */
export function suggestSkills(name: string, dir: string = skillsDir(), limit = 5): string[] {
  const needle = name.trim().toLowerCase();
  const tokens = needle.split(/[^a-z0-9]+/).filter(Boolean);
  return loadSkills(dir)
    .map((s) => {
      const hay = `${s.name} ${s.dirName}`.toLowerCase();
      let score = 0;
      if (hay.includes(needle)) score += 10;
      for (const t of tokens) if (hay.includes(t)) score += 3;
      for (const candidate of [s.name.toLowerCase(), s.dirName.toLowerCase()]) {
        let prefix = 0;
        while (
          prefix < needle.length &&
          prefix < candidate.length &&
          needle[prefix] === candidate[prefix]
        ) {
          prefix++;
        }
        score += prefix;
        const dist = levenshtein(needle, candidate);
        const similarity = 1 - dist / Math.max(needle.length, candidate.length);
        if (similarity >= 0.6) score += Math.round(similarity * 10);
      }
      return { name: s.name, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.name);
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/** Keyword search over name, description, and body. Name matches
 *  outweigh description matches, which outweigh body matches; an
 *  exact phrase match earns a bonus. */
export function searchSkills(
  query: string,
  limit = 8,
  dir: string = skillsDir(),
): SearchHit[] {
  const phrase = query.trim().toLowerCase();
  const tokens = phrase.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const skill of loadSkills(dir)) {
    const nameHay = `${skill.name} ${skill.dirName}`.toLowerCase();
    const descHay = skill.description.toLowerCase();
    const bodyHay = skill.body.toLowerCase();
    let score = 0;
    if (nameHay.includes(phrase)) score += 20;
    if (descHay.includes(phrase)) score += 8;
    for (const token of tokens) {
      if (nameHay.includes(token)) score += 10;
      if (descHay.includes(token)) score += 4;
      if (bodyHay.includes(token)) score += 1;
    }
    if (score === 0) continue;
    hits.push({
      name: skill.name,
      dirName: skill.dirName,
      description: skill.description,
      score,
      snippet: snippet(skill.body, tokens),
    });
  }
  return hits
    .sort((a, b) => b.score - a.score || a.dirName.localeCompare(b.dirName))
    .slice(0, Math.max(1, Math.min(limit, 25)));
}

function snippet(body: string, tokens: string[]): string {
  const hay = body.toLowerCase();
  let at = -1;
  for (const token of tokens) {
    const idx = hay.indexOf(token);
    if (idx !== -1 && (at === -1 || idx < at)) at = idx;
  }
  if (at === -1) return "";
  const start = Math.max(0, at - 80);
  const end = Math.min(body.length, at + 120);
  return (start > 0 ? "…" : "") + body.slice(start, end).replace(/\s+/g, " ").trim() + (end < body.length ? "…" : "");
}

/** Read a bundled file from inside a skill directory. Paths that
 *  escape the skill directory are rejected. */
export function readSkillFile(
  skill: Skill,
  relPath: string,
): { ok: true; content: string } | { ok: false; error: string } {
  const target = resolve(join(skill.dir, relPath));
  if (target !== skill.dir && !target.startsWith(skill.dir + sep)) {
    return { ok: false, error: `Path escapes the skill directory: ${relPath}` };
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    return { ok: false, error: `No such file in skill ${skill.name}: ${relPath}` };
  }
  return { ok: true, content: readFileSync(target, "utf8") };
}
