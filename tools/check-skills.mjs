// Copyright (c) the project owner

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOFT_LINE_TARGET = 120;
const HARD_LINE_LIMIT = 160;
const MAX_SKILL_BYTES = 64 * 1024;
const SKILL_SLUG = /^[a-z][a-z0-9-]{0,63}$/;
const FRONTMATTER_KEY = /^[a-z][a-z0-9-]*$/;

function record(target, file, rule) {
  target.push({ file, rule });
}

function parseScalar(value) {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed[0] === trimmed.at(-1) && (trimmed[0] === "\"" || trimmed[0] === "'")) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function readFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) return { fields: {}, body: "", error: "missing or malformed YAML frontmatter" };
  const fields = Object.create(null);
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const separator = line.indexOf(":");
    if (separator < 1) return { fields, body: markdown.slice(match[0].length), error: "malformed frontmatter field" };
    const key = line.slice(0, separator).trim();
    if (!FRONTMATTER_KEY.test(key)) return { fields, body: markdown.slice(match[0].length), error: "invalid frontmatter key" };
    if (Object.hasOwn(fields, key)) return { fields, body: markdown.slice(match[0].length), error: `duplicate frontmatter field: ${key}` };
    fields[key] = parseScalar(line.slice(separator + 1));
  }
  return { fields, body: markdown.slice(match[0].length), error: undefined };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Read-only structural and taxonomy gate. Returns diagnostics without echoing skill text. */
export function checkSkills(root = ROOT) {
  const errors = [];
  const warnings = [];
  const skillsDir = path.join(root, "skills");
  const taxonomyPath = path.join(skillsDir, "taxonomy.json");
  let taxonomy;
  try {
    taxonomy = JSON.parse(fs.readFileSync(taxonomyPath, "utf8"));
  } catch {
    record(errors, "skills/taxonomy.json", "taxonomy is missing or invalid JSON");
    return { skillCount: 0, errors, warnings };
  }
  if (!isPlainObject(taxonomy) || taxonomy.version !== 1 || !isPlainObject(taxonomy.categories) || !isPlainObject(taxonomy.skills)) {
    record(errors, "skills/taxonomy.json", "expected version 1 with categories and skills objects");
    return { skillCount: 0, errors, warnings };
  }

  const categoryIds = new Set(Object.keys(taxonomy.categories));
  for (const [id, description] of Object.entries(taxonomy.categories)) {
    if (!SKILL_SLUG.test(id) || typeof description !== "string" || !description.trim() || description.length > 280) {
      record(errors, "skills/taxonomy.json", `invalid category definition: ${id}`);
    }
  }

  let entries;
  try {
    entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  } catch {
    record(errors, "skills", "skills directory is unavailable");
    return { skillCount: 0, errors, warnings };
  }
  const directories = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      record(errors, `skills/${entry.name}`, "symlinks are not followed by the skills gate");
    } else if (entry.isDirectory()) {
      directories.push(entry.name);
    }
  }
  directories.sort();
  const directorySet = new Set(directories);
  const mapped = Object.keys(taxonomy.skills).sort();
  for (const name of mapped) {
    if (!directorySet.has(name)) record(errors, "skills/taxonomy.json", `taxonomy entry has no skill directory: ${name}`);
  }
  for (const name of directories) {
    if (!Object.hasOwn(taxonomy.skills, name)) record(errors, `skills/${name}`, "skill directory is missing from taxonomy.json");
  }

  for (const directory of directories) {
    const rel = `skills/${directory}/SKILL.md`;
    if (!SKILL_SLUG.test(directory)) record(errors, `skills/${directory}`, "directory name must be a lowercase hyphenated slug");
    const category = taxonomy.skills[directory];
    if (typeof category !== "string" || !categoryIds.has(category)) record(errors, rel, "skill maps to an unknown taxonomy category");

    const skillPath = path.join(skillsDir, directory, "SKILL.md");
    let stat;
    try {
      stat = fs.lstatSync(skillPath);
    } catch {
      record(errors, rel, "SKILL.md is missing");
      continue;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      record(errors, rel, "SKILL.md must be a regular file, not a symlink");
      continue;
    }
    if (stat.size > MAX_SKILL_BYTES) record(errors, rel, "file exceeds the 64 KiB loader limit");
    const markdown = fs.readFileSync(skillPath, "utf8");
    const lineCount = markdown.trimEnd().split(/\r?\n/).length;
    if (lineCount > HARD_LINE_LIMIT) record(errors, rel, `file exceeds the ${HARD_LINE_LIMIT}-line hard limit`);
    else if (lineCount >= SOFT_LINE_TARGET) record(warnings, rel, `file has ${lineCount} lines; target is under ${SOFT_LINE_TARGET}`);

    const parsed = readFrontmatter(markdown);
    if (parsed.error) record(errors, rel, parsed.error);
    const { name, description } = parsed.fields;
    if (typeof name !== "string" || !name) record(errors, rel, "frontmatter requires a name");
    else {
      if (!SKILL_SLUG.test(name)) record(errors, rel, "frontmatter name must be a lowercase hyphenated slug");
      if (name !== directory) record(errors, rel, "frontmatter name must match the skill directory");
    }
    if (typeof description !== "string" || !description.trim()) record(errors, rel, "frontmatter requires a non-empty description");
    else if (description.length > 1024) record(errors, rel, "description exceeds the 1024-character loader limit");
    if (!/^\s*#\s+\S/m.test(parsed.body)) record(errors, rel, "skill body requires a top-level Markdown heading");
    if (!/^##\s+Do not\s*$/im.test(parsed.body)) record(errors, rel, "skill body requires a ## Do not safety section");
  }

  if (directories.length === 0) record(errors, "skills", "no skill directories found");
  return { skillCount: directories.length, errors, warnings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkSkills();
  for (const warning of result.warnings) console.warn(`WARN ${warning.file}: ${warning.rule}`);
  for (const error of result.errors) console.error(`ERROR ${error.file}: ${error.rule}`);
  console.log(`Skill quality gate: ${result.skillCount} skills, ${result.errors.length} errors, ${result.warnings.length} warnings.`);
  if (result.errors.length) process.exitCode = 1;
}
