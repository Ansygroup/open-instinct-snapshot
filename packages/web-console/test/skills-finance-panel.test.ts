import { expect, it } from "vitest";
import { renderConsole, renderSkillsFinancePanel, renderSkillsPanel, type ConsoleSkillSummary, type ConsoleState } from "../src/index.js";

const skill: ConsoleSkillSummary = {
  id: "ab-test-design",
  version: "1.0.0",
  title: "Synthetic A/B Experiment Plan",
  summary: "Fictional experiment metadata; no calculator, traffic or flag service is used.",
  repository: "Trystan-SA/product-engineer-skills",
  license: "MIT",
  mode: "data-only-fixture",
};
const finance = {
  provenance: "synthetic-fixture" as const,
  unit: "synthetic-unit" as const,
  fixtureId: "ohlcv-trend-pullback",
  backtestStatus: "completed" as const,
  finalCash: 1_000,
  finalEquity: 1_050,
  maxDrawdown: 0.05,
  sharpe: 0.8,
  sortino: null,
  historicalVaR: 0.03,
  historicalCVaR: 0.04,
  riskGatesPassed: true,
  positions: [{ assetId: "SIM-ALPHA", quantity: 2 }],
};

it("renders the skill catalog with visible non-executable provenance and bilingual labels", () => {
  const english = renderSkillsFinancePanel({ skills: [skill], finance }, "en");
  expect(english).toContain("Fixture skill samples");
  expect(english).toContain("Synthetic data only");
  expect(english).toContain("Fixture only · not executable");
  expect(english).toContain("Trystan-SA/product-engineer-skills");
  expect(english).toContain("Offline finance summary");
  expect(english).toContain("Synthetic-only");
  expect(english).toContain('data-skill-id="ab-test-design"');
  expect(english).not.toContain("<button");

  const arabic = renderConsole({ chat: [], agents: [], timeline: [], memory: [], approvals: [], permissions: [], skills: [skill], finance }, "ar");
  expect(arabic).toContain('lang="ar" dir="rtl"');
  expect(arabic).toContain("أمثلة مهارات تجريبية");
  expect(arabic).toContain("للاختبار فقط · غير قابل للتنفيذ");
  expect(arabic).toContain("ملخص مالي غير متصل");
  expect(arabic).toContain('dir="ltr"><bdi lang="en">ab-test-design@1.0.0');
});

it("escapes catalog data and rejects entries that are not bounded data-only fixtures", () => {
  const hostile = { ...skill, title: '<img src="x" onerror="alert(1)">', summary: "safe & synthetic" };
  const rendered = renderSkillsPanel([hostile], "en");
  expect(rendered).toContain("&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;");
  expect(rendered).toContain("safe &amp; synthetic");
  expect(rendered).not.toContain("<img");
  expect(renderSkillsPanel([{ ...skill, mode: "executable" } as unknown as ConsoleSkillSummary], "en")).toContain("catalog shape was invalid");
  expect(renderSkillsPanel([], "ar")).toContain("لا توجد أمثلة مهارات تجريبية");
});

it("keeps the skills-and-finance region optional for hosts that do not supply fixture data", () => {
  expect(renderSkillsFinancePanel({})).toBe("");
  const noSkills: ConsoleState = { chat: [], agents: [], timeline: [], memory: [], approvals: [], permissions: [], skills: [] };
  expect(renderConsole(noSkills, "en")).toContain("No fixture skill samples to show.");
});
