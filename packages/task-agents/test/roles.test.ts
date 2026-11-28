import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { TASK_AGENT_ROLES, getTaskAgentRole, listTaskAgentRoles, searchTaskAgentRoles } from "../src/role-catalog.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

it("curates 16 roles across the six requested domains", () => {
  expect(TASK_AGENT_ROLES).toHaveLength(16);
  expect(new Set(TASK_AGENT_ROLES.map(role => role.category))).toEqual(new Set(["engineering", "design", "marketing", "finance", "security", "product"]));
  for (const category of ["engineering", "design", "marketing", "finance", "security", "product"] as const) {
    expect(listTaskAgentRoles(category).length).toBeGreaterThan(0);
  }
});

it.each(TASK_AGENT_ROLES.map(role => role.id))("binds %s to a pinned, attributed, tool-free adaptation", (id) => {
  const role = getTaskAgentRole(id)!;
  const retained = readFileSync(join(repo, role.retainedPath), "utf8");
  const sourceRecord = readFileSync(join(repo, "third_party/agency-agents/SOURCE.md"), "utf8");
  expect(retained).toContain("Modified for open-instinct");
  expect(retained).toContain(role.sourcePath);
  expect(sourceRecord).toContain(role.sourceSha256);
  expect(role.sourceCommit).toBe("8ae6164602c95ca78828b148b9052460ee426885");
  expect(role.enabledTools).toEqual([]);
});

it("searches role names and scope summaries without granting capabilities", () => {
  expect(searchTaskAgentRoles("security review").map(role => role.id)).toContain("appsec-engineer");
  expect(searchTaskAgentRoles("finance synthetic").map(role => role.id)).toContain("financial-analyst");
  expect(searchTaskAgentRoles("unknown-role")).toEqual([]);
});
