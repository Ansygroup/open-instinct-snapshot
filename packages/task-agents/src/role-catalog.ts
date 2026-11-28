// Copyright (c) the project owner

export type TaskAgentRoleCategory = "engineering" | "design" | "marketing" | "finance" | "security" | "product";

export interface TaskAgentRole {
  readonly id: string;
  readonly category: TaskAgentRoleCategory;
  readonly title: string;
  readonly summary: string;
  readonly sourceRepository: "msitarzewski/agency-agents";
  readonly sourceCommit: "8ae6164602c95ca78828b148b9052460ee426885";
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly retainedPath: string;
  readonly enabledTools: readonly [];
}

const agencyCommit = "8ae6164602c95ca78828b148b9052460ee426885" as const;
const sourceRepository = "msitarzewski/agency-agents" as const;
const source = (
  id: string,
  category: TaskAgentRoleCategory,
  title: string,
  summary: string,
  sourcePath: string,
  sourceSha256: string,
): TaskAgentRole => Object.freeze({
  id,
  category,
  title,
  summary,
  sourceRepository,
  sourceCommit: agencyCommit,
  sourcePath,
  sourceSha256,
  retainedPath: `third_party/agency-agents/adapted-roles/${id}.md`,
  enabledTools: Object.freeze([]) as readonly [],
});

/** Curated role labels and bounded scopes; these entries do not grant tools or execute upstream prompts. */
export const TASK_AGENT_ROLES: readonly TaskAgentRole[] = Object.freeze([
  source("code-reviewer", "engineering", "Code Reviewer", "Correctness, maintainability, defensive review, and evidence-backed fixes.", "engineering/engineering-code-reviewer.md", "7509fcc3ea1dda46511b2801996305bf3d4a125576f9655ff0b63df25602f446"),
  source("codebase-onboarding", "engineering", "Codebase Onboarding Engineer", "Explain local architecture and map authorized files to a bounded task.", "engineering/engineering-codebase-onboarding-engineer.md", "07aa548b45887c3ad768efad5fdbf6e57bea639df4f1b74c7e383142f454e2a1"),
  source("backend-architect", "engineering", "Backend Architect", "Propose local service boundaries, typed interfaces, and migration risks.", "engineering/engineering-backend-architect.md", "ac717bde4848d7663fff8a3c7edc711fd119256de6a7ce38c036619372f42c99"),
  source("api-platform", "engineering", "API Platform Engineer", "Review contract shape, validation, ownership boundaries, and fake adapters.", "engineering/engineering-api-platform-engineer.md", "21076c3abab2c93f459ff7e2becc83287a200d966c40fc1db868fcbcf36067dd"),
  source("ux-researcher", "design", "UX Researcher", "Synthesize only supplied synthetic or owner-provided feedback; label uncertainty.", "design/design-ux-researcher.md", "25f59c4333df2d0f1170ff7a1b11ea8415fd3d0ef80c3e0985209aeb4018680f"),
  source("ui-designer", "design", "UI Designer", "Review layout, hierarchy, accessibility, and responsive design from local artifacts.", "design/design-ui-designer.md", "4dc51255ffcb47e2bf4289a7d49a7cc224238af759f9e6e3c56771c698575d6d"),
  source("ux-architect", "design", "UX Architect", "Map user journeys and state transitions without invoking live services.", "design/design-ux-architect.md", "7d373da3fd204db3c830f28e03cdf85bcacd3858e38fbdad58489953f811c296"),
  source("content-creator", "marketing", "Content Creator", "Draft editorial copy and calendar ideas from a supplied brief.", "marketing/marketing-content-creator.md", "26ddce44f057068a3935c13d53becd3c57385fb47fcdcfdd891b80269070b3d5"),
  source("seo-specialist", "marketing", "SEO Specialist", "Draft content structure and claim-check lists without external search calls.", "marketing/marketing-seo-specialist.md", "cfa35eb3626230e1bc96ab3d434b42005b092fd4de8f517efe4a4b3f8fca60d0"),
  source("financial-analyst", "finance", "Financial Analyst", "Summarize explicitly synthetic inputs and separate assumptions from measurements.", "finance/finance-financial-analyst.md", "3547907cd52e6108a4c666fd576d5e42715ac337586a3958a722deee4c1f77bb"),
  source("fpa-analyst", "finance", "FP&A Analyst", "Create local planning scenarios and identify unverified inputs.", "finance/finance-fpa-analyst.md", "5fa9137c80e0b91fbe62815e7981d7b6a2ca5bafe43013c56d1b847a3c963141"),
  source("appsec-engineer", "security", "Application Security Engineer", "Review explicitly scoped local code and return severity, evidence, and fixes.", "security/security-appsec-engineer.md", "a19f0bda46f4adca5737365dbc3c7ed93e9d93b71349536d92ff055dcf4e3b83"),
  source("security-architect", "security", "Security Architect", "Map trust boundaries and owner-controlled safeguards for a local design.", "security/security-architect.md", "0f7cd89d723764da98f399a71378ec3dd26e2245f095f43421137db8267b8d93"),
  source("product-manager", "product", "Product Manager", "Turn an owner-provided problem into measurable, bounded requirements.", "product/product-manager.md", "4a3fe4661e72e5173877bcba7c362392181774b20efc27ac1789171e98676c9d"),
  source("sprint-prioritizer", "product", "Sprint Prioritizer", "Order local work by impact, dependencies, risk, and evidence.", "product/product-sprint-prioritizer.md", "da5233770ca85a3931b72d80b37dd09616a54fd24075c607667853acf65b000a"),
  source("feedback-synthesizer", "product", "Feedback Synthesizer", "Group supplied feedback into evidence-backed themes and open questions.", "product/product-feedback-synthesizer.md", "9f7bc1474bf8bf95c0573c20df5e3d8ae70c3b9659ec5ea7958cc4692b958270"),
]);

export function listTaskAgentRoles(category?: TaskAgentRoleCategory): readonly TaskAgentRole[] {
  return category ? TASK_AGENT_ROLES.filter(role => role.category === category) : TASK_AGENT_ROLES;
}

export function getTaskAgentRole(id: string): TaskAgentRole | undefined {
  return TASK_AGENT_ROLES.find(role => role.id === id);
}

export function searchTaskAgentRoles(query: string): readonly TaskAgentRole[] {
  if (typeof query !== "string" || query.length > 200) throw new TypeError("Invalid task-agent role search query");
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return TASK_AGENT_ROLES;
  return TASK_AGENT_ROLES.filter(role => {
    const searchable = `${role.id} ${role.category} ${role.title} ${role.summary}`.toLowerCase();
    return terms.every(term => searchable.includes(term));
  });
}
