// Copyright (c) the project owner
import { createHash } from "node:crypto";
import type { SkillRecord } from "@open-instinct/skill-lab";
import type { AssistantSnapshot, StandingInstructionRecord, StandingInstructionScope } from "./types.js";

const MAX_TIMESTAMP = 8_640_000_000_000_000;
const SCHEMA_VERSION = "open-instinct.owner-console.v1" as const;

type OwnerConsoleSnapshot = Pick<AssistantSnapshot, "wakes" | "standingInstructions" | "ownerMemory">;

export interface OwnerConsoleInput {
  readonly snapshot: OwnerConsoleSnapshot;
  readonly activeSkills: readonly SkillRecord[];
  /** Explicit clock makes the projection stable and testable. */
  readonly asOfMs: number;
}

export interface OwnerConsoleWake {
  readonly id: string;
  readonly kind: "once" | "interval" | "cron";
  readonly purpose: "scheduled" | "follow_up" | "watcher" | "proactive";
  readonly nextAtMs: number;
  readonly due: boolean;
  readonly action?: "daily_briefing";
  readonly todoId?: string;
  readonly eventId?: string;
}

export interface OwnerConsoleStandingInstruction {
  readonly id: string;
  readonly key: string;
  readonly value: string;
  readonly scope: string;
  readonly expiresAtMs?: number;
}

export interface OwnerConsoleConflict {
  readonly key: string;
  readonly ruleCount: number;
  readonly instructionIds: readonly string[];
}

export interface OwnerConsoleCommitment {
  readonly id: string;
  readonly key: string;
  readonly value: string;
  readonly dueAtMs: number;
  readonly overdue: boolean;
}

export interface OwnerConsoleSkill {
  readonly skillId: string;
  readonly version: number;
  readonly title: string;
  readonly summary: string;
  readonly tags: readonly string[];
}

/** Local read-only projection; the returned summary is not persisted and makes no provider calls. */
export interface OwnerConsoleSummary {
  readonly schemaVersion: "open-instinct.owner-console.v1";
  readonly asOfMs: number;
  readonly upcomingWakes: readonly OwnerConsoleWake[];
  readonly activeStandingInstructions: readonly OwnerConsoleStandingInstruction[];
  readonly standingInstructionConflicts: readonly OwnerConsoleConflict[];
  readonly memoryCommitmentsDue: readonly OwnerConsoleCommitment[];
  readonly activeSkills: readonly OwnerConsoleSkill[];
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function validateTimestamp(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_TIMESTAMP) throw new TypeError("Invalid owner-console timestamp");
  return value;
}

function enumValue<const T extends readonly string[]>(value: unknown, allowed: T, label: string): T[number] {
  if (typeof value !== "string" || !allowed.includes(value)) throw new TypeError(`Invalid owner-console ${label}`);
  return value as T[number];
}

function booleanValue(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`Invalid owner-console ${label}`);
  return value;
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`Invalid owner-console ${label}`);
  return value;
}

function formatScope(scope: StandingInstructionScope): string {
  if (scope.kind === "owner") return "owner";
  if (scope.kind === "todo") return `todo:${scope.todoId}`;
  return `channel:${scope.channel}`;
}

function scopesOverlap(left: StandingInstructionScope, right: StandingInstructionScope): boolean {
  if (left.kind === "owner" || right.kind === "owner") return true;
  if (left.kind === "todo" && right.kind === "todo") return left.todoId === right.todoId;
  if (left.kind === "channel" && right.kind === "channel") return left.channel === right.channel;
  // A use context may contain both a todo ID and a channel, so these scopes can apply together.
  return true;
}

function compareInstructions(left: StandingInstructionRecord, right: StandingInstructionRecord): number {
  return compareText(left.key, right.key) || compareText(formatScope(left.scope), formatScope(right.scope)) || compareText(left.id, right.id);
}

function findConflicts(instructions: readonly StandingInstructionRecord[]): readonly OwnerConsoleConflict[] {
  const byKey = new Map<string, StandingInstructionRecord[]>();
  for (const instruction of instructions) {
    const group = byKey.get(instruction.key) ?? [];
    group.push(instruction);
    byKey.set(instruction.key, group);
  }

  const conflicts: OwnerConsoleConflict[] = [];
  for (const [key, rules] of byKey) {
    const involved = new Set<string>();
    for (let leftIndex = 0; leftIndex < rules.length; leftIndex += 1) {
      const left = rules[leftIndex]!;
      for (let rightIndex = leftIndex + 1; rightIndex < rules.length; rightIndex += 1) {
        const right = rules[rightIndex]!;
        if (left.value !== right.value && scopesOverlap(left.scope, right.scope)) {
          involved.add(left.id);
          involved.add(right.id);
        }
      }
    }
    if (involved.size > 0) {
      const instructionIds = Object.freeze([...involved].sort(compareText));
      conflicts.push(Object.freeze({ key, ruleCount: instructionIds.length, instructionIds }));
    }
  }
  return Object.freeze(conflicts.sort((left, right) => compareText(left.key, right.key)));
}

function freezeSummary(summary: OwnerConsoleSummary): OwnerConsoleSummary {
  return Object.freeze({
    schemaVersion: summary.schemaVersion,
    asOfMs: summary.asOfMs,
    upcomingWakes: Object.freeze(summary.upcomingWakes.map(wake => Object.freeze({
      id: wake.id, kind: wake.kind, purpose: wake.purpose, nextAtMs: wake.nextAtMs, due: wake.due,
      ...(wake.action === undefined ? {} : { action: wake.action }),
      ...(wake.todoId === undefined ? {} : { todoId: wake.todoId }),
      ...(wake.eventId === undefined ? {} : { eventId: wake.eventId }),
    }))),
    activeStandingInstructions: Object.freeze(summary.activeStandingInstructions.map(instruction => Object.freeze({
      id: instruction.id, key: instruction.key, value: instruction.value, scope: instruction.scope,
      ...(instruction.expiresAtMs === undefined ? {} : { expiresAtMs: instruction.expiresAtMs }),
    }))),
    standingInstructionConflicts: Object.freeze(summary.standingInstructionConflicts.map(conflict => Object.freeze({
      key: conflict.key, ruleCount: conflict.ruleCount, instructionIds: Object.freeze([...conflict.instructionIds]),
    }))),
    memoryCommitmentsDue: Object.freeze(summary.memoryCommitmentsDue.map(commitment => Object.freeze({
      id: commitment.id, key: commitment.key, value: commitment.value, dueAtMs: commitment.dueAtMs, overdue: commitment.overdue,
    }))),
    activeSkills: Object.freeze(summary.activeSkills.map(skill => Object.freeze({
      skillId: skill.skillId, version: skill.version, title: skill.title, summary: skill.summary, tags: Object.freeze([...skill.tags]),
    }))),
  });
}

/** Build a deterministic view from local snapshot data and the active records in the local skill catalog. */
export function createOwnerConsoleSummary(input: OwnerConsoleInput): OwnerConsoleSummary {
  const asOfMs = validateTimestamp(input.asOfMs);
  const upcomingWakes = input.snapshot.wakes
    .filter(wake => wake.status === "scheduled" && wake.nextAtMs !== undefined)
    .map(wake => Object.freeze({
      id: wake.id,
      kind: wake.kind,
      purpose: wake.purpose,
      nextAtMs: wake.nextAtMs!,
      due: wake.nextAtMs! <= asOfMs,
      ...(wake.action === undefined ? {} : { action: wake.action }),
      ...(wake.todoId === undefined ? {} : { todoId: wake.todoId }),
      ...(wake.eventId === undefined ? {} : { eventId: wake.eventId }),
    }))
    .sort((left, right) => left.nextAtMs - right.nextAtMs || compareText(left.id, right.id));

  const activeRecords = input.snapshot.standingInstructions
    .filter(instruction => instruction.revokedAtMs === undefined && (instruction.expiresAtMs === undefined || asOfMs < instruction.expiresAtMs))
    .sort(compareInstructions);
  const activeStandingInstructions = activeRecords.map(instruction => Object.freeze({
    id: instruction.id,
    key: instruction.key,
    value: instruction.value,
    scope: formatScope(instruction.scope),
    ...(instruction.expiresAtMs === undefined ? {} : { expiresAtMs: instruction.expiresAtMs }),
  }));

  const memoryCommitmentsDue = input.snapshot.ownerMemory
    .filter(entry => entry.kind === "commitment" && entry.status === "active" && entry.dueAtMs !== undefined && entry.dueAtMs <= asOfMs &&
      (entry.expiresAtMs === undefined || asOfMs < entry.expiresAtMs))
    .map(entry => Object.freeze({
      id: entry.id,
      key: entry.key,
      value: entry.value,
      dueAtMs: entry.dueAtMs!,
      overdue: entry.dueAtMs! < asOfMs,
    }))
    .sort((left, right) => left.dueAtMs - right.dueAtMs || compareText(left.id, right.id));

  const activeSkills = input.activeSkills
    .filter(skill => skill.state === "active")
    .map(skill => Object.freeze({ skillId: skill.skillId, version: skill.version, title: skill.title, summary: skill.summary, tags: Object.freeze([...skill.tags]) }))
    .sort((left, right) => compareText(left.skillId, right.skillId) || right.version - left.version);

  return freezeSummary({
    schemaVersion: SCHEMA_VERSION,
    asOfMs,
    upcomingWakes: upcomingWakes as OwnerConsoleWake[],
    activeStandingInstructions,
    standingInstructionConflicts: findConflicts(activeRecords),
    memoryCommitmentsDue,
    activeSkills,
  });
}

function redactText(value: string, label: string): string {
  const digest = createHash("sha256").update(value).digest("hex").slice(0, 16);
  return `[REDACTED PRIVATE ${label}; sha256=${digest}; chars=${value.length}]`;
}

/** Return a redacted copy suitable for export; the in-memory summary is left unchanged. */
export function redactOwnerConsoleSummary(summary: OwnerConsoleSummary): OwnerConsoleSummary {
  if (summary.schemaVersion !== SCHEMA_VERSION) throw new TypeError("Invalid owner-console summary schema");
  return freezeSummary({
    schemaVersion: SCHEMA_VERSION,
    asOfMs: validateTimestamp(summary.asOfMs),
    upcomingWakes: summary.upcomingWakes.map(wake => ({
      id: redactText(wake.id, "WAKE ID"),
      kind: enumValue(wake.kind, ["once", "interval", "cron"] as const, "wake kind"),
      purpose: enumValue(wake.purpose, ["scheduled", "follow_up", "watcher", "proactive"] as const, "wake purpose"),
      nextAtMs: validateTimestamp(wake.nextAtMs),
      due: booleanValue(wake.due, "wake due state"),
      ...(wake.action === undefined ? {} : { action: enumValue(wake.action, ["daily_briefing"] as const, "wake action") }),
      ...(wake.todoId === undefined ? {} : { todoId: redactText(wake.todoId, "TODO ID") }),
      ...(wake.eventId === undefined ? {} : { eventId: redactText(wake.eventId, "EVENT ID") }),
    })),
    activeStandingInstructions: summary.activeStandingInstructions.map(instruction => ({
      id: redactText(instruction.id, "STANDING-INSTRUCTION ID"),
      key: redactText(instruction.key, "STANDING-INSTRUCTION KEY"),
      value: redactText(instruction.value, "STANDING-INSTRUCTION VALUE"),
      scope: redactText(instruction.scope, "STANDING-INSTRUCTION SCOPE"),
      ...(instruction.expiresAtMs === undefined ? {} : { expiresAtMs: validateTimestamp(instruction.expiresAtMs) }),
    })),
    standingInstructionConflicts: summary.standingInstructionConflicts.map(conflict => ({
      key: redactText(conflict.key, "STANDING-INSTRUCTION KEY"),
      ruleCount: positiveInteger(conflict.ruleCount, "conflict rule count"),
      instructionIds: conflict.instructionIds.map(id => redactText(id, "STANDING-INSTRUCTION ID"))
    })),
    memoryCommitmentsDue: summary.memoryCommitmentsDue.map(commitment => ({
      id: redactText(commitment.id, "OWNER-MEMORY ID"),
      key: redactText(commitment.key, "OWNER-MEMORY KEY"),
      value: redactText(commitment.value, "OWNER-MEMORY VALUE"),
      dueAtMs: validateTimestamp(commitment.dueAtMs),
      overdue: booleanValue(commitment.overdue, "commitment overdue state"),
    })),
    activeSkills: summary.activeSkills.map(skill => ({
      skillId: redactText(skill.skillId, "SKILL ID"),
      version: positiveInteger(skill.version, "skill version"),
      title: redactText(skill.title, "SKILL TITLE"),
      summary: redactText(skill.summary, "SKILL SUMMARY"),
      tags: skill.tags.map(tag => redactText(tag, "SKILL TAG")),
    })),
  });
}

/** Stable JSON export. Private identifiers and free text are redacted before serialization. */
export function renderOwnerConsoleJson(summary: OwnerConsoleSummary): string {
  return `${JSON.stringify(redactOwnerConsoleSummary(summary), null, 2)}\n`;
}

/** Stable, human-readable export with the same privacy projection as the JSON exporter. */
export function renderOwnerConsoleText(summary: OwnerConsoleSummary): string {
  const safe = redactOwnerConsoleSummary(summary);
  const lines = [`Owner console as of ${new Date(safe.asOfMs).toISOString()}`, ""];
  lines.push(`Upcoming wakes (${safe.upcomingWakes.length})`);
  if (safe.upcomingWakes.length === 0) lines.push("- None");
  else for (const wake of safe.upcomingWakes) {
    lines.push(`- ${wake.id} · ${wake.kind}/${wake.purpose} · ${new Date(wake.nextAtMs).toISOString()} · ${wake.due ? "due" : "upcoming"}`);
  }
  lines.push("", `Active standing instructions (${safe.activeStandingInstructions.length})`);
  if (safe.activeStandingInstructions.length === 0) lines.push("- None");
  else for (const instruction of safe.activeStandingInstructions) {
    lines.push(`- ${instruction.key} = ${instruction.value} · ${instruction.scope}`);
  }
  lines.push("", `Standing-instruction conflicts (${safe.standingInstructionConflicts.length})`);
  if (safe.standingInstructionConflicts.length === 0) lines.push("- None");
  else for (const conflict of safe.standingInstructionConflicts) {
    lines.push(`- ${conflict.key} · ${conflict.ruleCount} overlapping rules`);
  }
  lines.push("", `Memory commitments due (${safe.memoryCommitmentsDue.length})`);
  if (safe.memoryCommitmentsDue.length === 0) lines.push("- None");
  else for (const commitment of safe.memoryCommitmentsDue) {
    lines.push(`- ${commitment.key} = ${commitment.value} · due ${new Date(commitment.dueAtMs).toISOString()} · ${commitment.overdue ? "overdue" : "due"}`);
  }
  lines.push("", `Active skills (${safe.activeSkills.length})`);
  if (safe.activeSkills.length === 0) lines.push("- None");
  else for (const skill of safe.activeSkills) {
    lines.push(`- ${skill.skillId} v${skill.version} · ${skill.title} · ${skill.summary}`);
  }
  return `${lines.join("\n")}\n`;
}
