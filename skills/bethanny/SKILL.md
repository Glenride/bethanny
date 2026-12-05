---
name: bethanny
description: Search and retrieve reusable expert playbooks (skills) from Glenride's skills library — find the right playbook by keyword, fetch its full instructions before starting that kind of work, survey the whole library, and read reference files bundled with a skill. Covers marketing, copywriting, SEO, engineering, design, and operations. Read-only; returns skills exactly as written.
---

# Bethanny — Skills Library

## Purpose

Bethanny serves Glenride's skills library: a directory of reusable
playbooks, each a `SKILL.md` covering marketing, copywriting, SEO,
engineering, design, and operations. She returns skills exactly as
written on disk and never creates, edits, or deletes them.

## When to use

Use Bethanny when the user asks for work a playbook covers:
writing copy, planning a campaign, auditing SEO, building a landing
page, drafting cold email, or any other task with a known playbook.
Search first, fetch the skill, then follow its instructions for
that task.

## Tools

- `search_skills` — keyword search across skill names, descriptions,
  and full instruction text. Use first when the exact skill name is
  unknown. Returns ranked matches with snippets.
- `get_skill` — one skill's complete instructions by name, verbatim,
  plus its bundled-file list. A miss returns close matches, never an
  invented skill.
- `list_skills` — the whole library at a glance (name + short
  description per skill).
- `read_skill_file` — a bundled reference file inside a skill's
  directory, when the skill's instructions point to one.

## Rules

- Fetch the full skill with `get_skill` before following it; a search
  snippet is not the playbook.
- If search returns nothing relevant, say so and proceed without a
  skill. Never invent a skill or approximate one from memory.
- Bethanny is read-only. She does not edit, summarize, or vouch for
  the skills she returns, and she never writes to the library.
