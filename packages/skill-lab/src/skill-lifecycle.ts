// Copyright (c) the project owner

export type SkillRecordState = "draft" | "reviewed" | "active" | "deprecated" | "retired";

export const SKILL_REVIEW_CHECKS = Object.freeze([
  Object.freeze({ id: "purpose", label: "Purpose and scope are clear" }),
  Object.freeze({ id: "steps", label: "Instructions are actionable and ordered" }),
  Object.freeze({ id: "safety", label: "Safety boundaries and escalation are explicit" }),
  Object.freeze({ id: "fixture", label: "At least one fake example or evaluation fixture exists" }),
  Object.freeze({ id: "capabilities", label: "Required capabilities are accurate and minimal" }),
] as const);

export type SkillReviewCheckId = typeof SKILL_REVIEW_CHECKS[number]["id"];

export interface SkillReviewChecklistItem {
  readonly id: SkillReviewCheckId;
  readonly label: string;
  readonly passed: boolean;
  readonly note?: string;
}

export interface SkillDraftInput {
  readonly skillId: string;
  readonly version: number;
  readonly title: string;
  readonly summary: string;
  readonly instructions: string;
  readonly tags: readonly string[];
}

export interface SkillRecord extends SkillDraftInput {
  readonly tags: readonly string[];
  readonly state: SkillRecordState;
  readonly reviewChecklist: readonly SkillReviewChecklistItem[];
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly reviewedAtMs?: number;
  readonly activatedAtMs?: number;
  readonly deprecatedAtMs?: number;
  readonly retiredAtMs?: number;
  readonly lastUsedAtMs?: number;
}

export type SkillLifecycleAction = "drafted" | "check_recorded" | "reviewed" | "activated" | "deprecated" | "retired" | "used";

export interface SkillLifecycleEvent {
  readonly seq: number;
  readonly skillId: string;
  readonly version: number;
  readonly atMs: number;
  readonly action: SkillLifecycleAction;
  readonly checkId?: SkillReviewCheckId;
  readonly passed?: boolean;
  readonly reason?: "manual" | "replaced_by_version";
}

export interface SkillSelection {
  readonly skill: SkillRecord;
  readonly matchedTags: readonly string[];
  readonly recencyAtMs: number;
  readonly score: number;
}

export interface SkillVersionPin {
  readonly skillId: string;
  readonly version: number;
}

export interface SkillTriggerConflict {
  readonly trigger: string;
  /** Claimants are ordered by the same deterministic precedence used to choose the default selection. */
  readonly candidates: readonly SkillVersionPin[];
}

export interface SkillTriggerResolution {
  readonly trigger: string;
  readonly selection?: SkillSelection;
  /** Present whenever more than one active skill claims this exact trigger. */
  readonly conflict?: SkillTriggerConflict;
}

const SKILL_ID = /^[a-z][a-z0-9._-]{0,63}$/;
const TAG = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const MAX_TIMESTAMP = 8_640_000_000_000_000;
const DAY_MS = 86_400_000;
const CHECK_IDS = new Set<string>(SKILL_REVIEW_CHECKS.map(check => check.id));
const MAX_SKILL_VERSION = 1_000_000;

function timestamp(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_TIMESTAMP) throw new TypeError(`Invalid ${label}`);
  return value;
}

function cleanText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength || /\0/.test(value)) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}

function skillKey(skillId: string, version: number): string {
  return `${skillId}@v${version}`;
}

function normalizeSkillId(value: unknown): string {
  const id = cleanText(value, "skill ID", 64).toLowerCase();
  if (!SKILL_ID.test(id)) throw new TypeError("Skill ID must be a stable lowercase slug");
  return id;
}

function normalizeTag(value: unknown): string {
  const tag = cleanText(value, "skill tag", 32).toLowerCase();
  if (!TAG.test(tag)) throw new TypeError("Skill tags must be short lowercase slugs");
  return tag;
}

function parseTags(input: readonly string[]): readonly string[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 32) throw new TypeError("Skills require 1 to 32 tags");
  const tags = input.map(normalizeTag);
  if (new Set(tags).size !== tags.length) throw new TypeError("Skill tags must be unique after normalization");
  return Object.freeze([...tags].sort());
}

function freezeRecord(record: SkillRecord): SkillRecord {
  return Object.freeze({
    ...structuredClone(record),
    tags: Object.freeze([...record.tags]),
    reviewChecklist: Object.freeze(record.reviewChecklist.map(item => Object.freeze({ ...item }))),
  });
}

function freezeEvent(event: SkillLifecycleEvent): SkillLifecycleEvent {
  return Object.freeze({ ...event });
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Local, deterministic skill lifecycle registry. It has no network or telemetry adapters. */
export class SkillLifecycleCatalog {
  readonly #records = new Map<string, SkillRecord>();
  readonly #events: SkillLifecycleEvent[] = [];

  registerDraft(input: SkillDraftInput, atMs: number): SkillRecord {
    const skillId = normalizeSkillId(input.skillId);
    if (!Number.isSafeInteger(input.version) || input.version < 1 || input.version > MAX_SKILL_VERSION) throw new TypeError("Skill version must be a positive safe integer");
    const title = cleanText(input.title, "skill title", 120);
    const summary = cleanText(input.summary, "skill summary", 800);
    const instructions = cleanText(input.instructions, "skill instructions", 8_000);
    const tags = parseTags(input.tags);
    const createdAtMs = timestamp(atMs, "skill draft time");
    const priorVersions = [...this.#records.values()].filter(record => record.skillId === skillId);
    if (priorVersions.some(record => record.version === input.version)) throw new Error("Skill version already exists");
    if (priorVersions.some(record => record.version > input.version)) throw new Error("New skill versions must increase monotonically");
    const reviewChecklist = Object.freeze(SKILL_REVIEW_CHECKS.map(check => Object.freeze({ ...check, passed: false })));
    const record: SkillRecord = freezeRecord({
      skillId, version: input.version, title, summary, instructions, tags,
      state: "draft", reviewChecklist, createdAtMs, updatedAtMs: createdAtMs,
    });
    this.#records.set(skillKey(skillId, input.version), record);
    this.#append({ skillId, version: input.version, atMs: createdAtMs, action: "drafted" });
    return record;
  }

  setReviewCheck(
    skillIdInput: string,
    version: number,
    checkIdInput: SkillReviewCheckId,
    passed: boolean,
    atMs: number,
    note?: string,
  ): SkillRecord {
    const record = this.#require(skillIdInput, version);
    const checkIdText = cleanText(checkIdInput, "review checklist ID", 32);
    if (!CHECK_IDS.has(checkIdText)) throw new TypeError("Unknown skill review checklist item");
    const checkId = checkIdText as SkillReviewCheckId;
    if (typeof passed !== "boolean") throw new TypeError("Review checklist result must be boolean");
    if (record.state !== "draft") throw new Error("Review checklist can only change while the skill is a draft");
    const now = this.#monotonicTime(record, atMs, "skill checklist time");
    const cleanNote = note === undefined ? undefined : cleanText(note, "review checklist note", 500);
    const reviewChecklist = record.reviewChecklist.map(item => item.id === checkId
      ? Object.freeze({ id: item.id, label: item.label, passed, ...(cleanNote === undefined ? {} : { note: cleanNote }) })
      : item);
    const updated = freezeRecord({ ...record, reviewChecklist, updatedAtMs: now });
    this.#records.set(skillKey(record.skillId, record.version), updated);
    this.#append({ skillId: record.skillId, version: record.version, atMs: now, action: "check_recorded", checkId, passed });
    return updated;
  }

  reviewSkill(skillIdInput: string, version: number, atMs: number): SkillRecord {
    const record = this.#require(skillIdInput, version);
    if (record.state !== "draft") throw new Error("Only a draft skill can be reviewed");
    const now = this.#monotonicTime(record, atMs, "skill review time");
    const incomplete = record.reviewChecklist.filter(item => !item.passed).map(item => item.id);
    if (incomplete.length) throw new Error(`Skill review checklist is incomplete: ${incomplete.join(", ")}`);
    const updated = freezeRecord({ ...record, state: "reviewed", reviewedAtMs: now, updatedAtMs: now });
    this.#records.set(skillKey(record.skillId, record.version), updated);
    this.#append({ skillId: record.skillId, version: record.version, atMs: now, action: "reviewed" });
    return updated;
  }

  activateSkill(skillIdInput: string, version: number, atMs: number): SkillRecord {
    const record = this.#require(skillIdInput, version);
    if (record.state !== "reviewed") throw new Error("Only a reviewed skill can be activated");
    const now = this.#monotonicTime(record, atMs, "skill activation time");
    const priorActive = [...this.#records.values()]
      .filter(candidate => candidate.skillId === record.skillId && candidate.state === "active")
      .sort((left, right) => left.version - right.version);
    for (const active of priorActive) this.#monotonicTime(active, now, "skill version replacement time");
    for (const active of priorActive) {
      const retired = freezeRecord({ ...active, state: "retired", retiredAtMs: now, updatedAtMs: now });
      this.#records.set(skillKey(active.skillId, active.version), retired);
      this.#append({ skillId: active.skillId, version: active.version, atMs: now, action: "retired", reason: "replaced_by_version" });
    }
    const updated = freezeRecord({ ...record, state: "active", activatedAtMs: now, updatedAtMs: now });
    this.#records.set(skillKey(record.skillId, record.version), updated);
    this.#append({ skillId: record.skillId, version: record.version, atMs: now, action: "activated" });
    return updated;
  }

  deprecateSkill(skillIdInput: string, version: number, atMs: number): SkillRecord {
    const record = this.#require(skillIdInput, version);
    if (record.state === "deprecated") return record;
    if (record.state !== "active") throw new Error("Only an active skill can be deprecated");
    const now = this.#monotonicTime(record, atMs, "skill deprecation time");
    const updated = freezeRecord({ ...record, state: "deprecated", deprecatedAtMs: now, updatedAtMs: now });
    this.#records.set(skillKey(record.skillId, record.version), updated);
    this.#append({ skillId: record.skillId, version: record.version, atMs: now, action: "deprecated" });
    return updated;
  }

  retireSkill(skillIdInput: string, version: number, atMs: number): SkillRecord {
    const record = this.#require(skillIdInput, version);
    if (record.state === "retired") return record;
    const now = this.#monotonicTime(record, atMs, "skill retirement time");
    const updated = freezeRecord({ ...record, state: "retired", retiredAtMs: now, updatedAtMs: now });
    this.#records.set(skillKey(record.skillId, record.version), updated);
    this.#append({ skillId: record.skillId, version: record.version, atMs: now, action: "retired", reason: "manual" });
    return updated;
  }

  markUsed(skillIdInput: string, version: number, atMs: number): SkillRecord {
    const record = this.#require(skillIdInput, version);
    if (record.state !== "active") throw new Error("Only active skills can be selected or used");
    const now = timestamp(atMs, "skill use time");
    const lowerBound = Math.max(record.activatedAtMs ?? record.createdAtMs, record.lastUsedAtMs ?? 0);
    if (now < lowerBound) throw new TypeError("Skill use time cannot go backwards");
    const updated = freezeRecord({ ...record, lastUsedAtMs: now });
    this.#records.set(skillKey(record.skillId, record.version), updated);
    this.#append({ skillId: record.skillId, version: record.version, atMs: now, action: "used" });
    return updated;
  }

  getSkill(skillIdInput: string, version: number): SkillRecord | undefined {
    const skillId = normalizeSkillId(skillIdInput);
    if (!Number.isSafeInteger(version) || version < 1) throw new TypeError("Invalid skill version");
    return this.#records.get(skillKey(skillId, version));
  }

  listVersions(skillIdInput: string): readonly SkillRecord[] {
    const skillId = normalizeSkillId(skillIdInput);
    return Object.freeze([...this.#records.values()]
      .filter(record => record.skillId === skillId)
      .sort((left, right) => left.version - right.version));
  }

  listActiveSkills(): readonly SkillRecord[] {
    return Object.freeze([...this.#records.values()]
      .filter(record => record.state === "active")
      .sort((left, right) => compareText(left.skillId, right.skillId) || right.version - left.version));
  }

  history(skillIdInput?: string): readonly SkillLifecycleEvent[] {
    const skillId = skillIdInput === undefined ? undefined : normalizeSkillId(skillIdInput);
    return Object.freeze(this.#events.filter(event => skillId === undefined || event.skillId === skillId));
  }

  selectForTask(taskTagsInput: readonly string[], atMs: number, limit = 10): readonly SkillSelection[] {
    if (!Array.isArray(taskTagsInput) || taskTagsInput.length > 32) throw new TypeError("Task tags must be an array of at most 32 values");
    const taskTags = new Set(taskTagsInput.map(normalizeTag));
    const now = timestamp(atMs, "skill selector time");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Skill selector limit must be from 1 through 100");
    if (taskTags.size === 0) return Object.freeze([]);
    return Object.freeze(this.#rankCandidates(taskTags, now).slice(0, limit));
  }

  /**
   * Resolve one exact trigger. Default precedence is selector score, then most recent use/activation,
   * then skill ID ascending and version descending. A multi-claim is always returned as `conflict`.
   * A version pin must name an active claimant; stale or unavailable pins fail closed without fallback.
   */
  resolveTrigger(triggerInput: string, atMs: number, versionPin?: SkillVersionPin): SkillTriggerResolution {
    const trigger = normalizeTag(triggerInput);
    const now = timestamp(atMs, "skill selector time");
    const candidates = this.#rankCandidates(new Set([trigger]), now);
    let selection = candidates[0];
    if (versionPin !== undefined) {
      if (!versionPin || typeof versionPin !== "object" || Array.isArray(versionPin)) throw new TypeError("Invalid skill version pin");
      const skillId = normalizeSkillId(versionPin.skillId);
      const version = versionPin.version;
      if (!Number.isSafeInteger(version) || version < 1 || version > MAX_SKILL_VERSION) throw new TypeError("Invalid pinned skill version");
      const pinned = candidates.find(candidate => candidate.skill.skillId === skillId && candidate.skill.version === version);
      if (!pinned) throw new Error(`Pinned skill version ${skillId}@v${version} is not an active claimant for trigger '${trigger}'`);
      selection = pinned;
    }
    const conflict: SkillTriggerConflict | undefined = candidates.length > 1
      ? Object.freeze({
        trigger,
        candidates: Object.freeze(candidates.map(({ skill }) => Object.freeze({ skillId: skill.skillId, version: skill.version }))),
      })
      : undefined;
    return Object.freeze({
      trigger,
      ...(selection ? { selection } : {}),
      ...(conflict ? { conflict } : {}),
    });
  }

  #rankCandidates(taskTags: ReadonlySet<string>, now: number): SkillSelection[] {
    const candidates: SkillSelection[] = [];
    for (const skill of this.#records.values()) {
      if (skill.state !== "active") continue;
      const matchedTags = skill.tags.filter(tag => taskTags.has(tag));
      if (!matchedTags.length) continue;
      const recencyAtMs = skill.lastUsedAtMs ?? skill.activatedAtMs ?? skill.createdAtMs;
      const ageDays = Math.floor(Math.max(0, now - recencyAtMs) / DAY_MS);
      const recencyScore = Math.max(0, 365 - Math.min(365, ageDays));
      candidates.push(Object.freeze({
        skill, matchedTags: Object.freeze(matchedTags), recencyAtMs,
        score: matchedTags.length * 1_000 + recencyScore,
      }));
    }
    return candidates.sort((left, right) => right.score - left.score || right.recencyAtMs - left.recencyAtMs ||
      compareText(left.skill.skillId, right.skill.skillId) || right.skill.version - left.skill.version);
  }

  #require(skillIdInput: string, version: number): SkillRecord {
    const skill = this.getSkill(skillIdInput, version);
    if (!skill) throw new Error("Unknown skill version");
    return skill;
  }

  #monotonicTime(record: SkillRecord, atMs: number, label: string): number {
    const now = timestamp(atMs, label);
    if (now < record.updatedAtMs) throw new TypeError(`${label} cannot go backwards`);
    return now;
  }

  #append(input: Omit<SkillLifecycleEvent, "seq">): void {
    this.#events.push(freezeEvent({ seq: this.#events.length + 1, ...input }));
  }
}
