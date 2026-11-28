// Copyright (c) the project owner
import type { ConsoleFinanceSummary, ConsoleSkillSummary } from "@open-instinct/api-mcp";
import type { Locale } from "./index.js";
import { renderFinancePanel } from "./finance-panel.js";

const copy = {
  en: {
    skills: "Fixture skill samples",
    noSkills: "No fixture skill samples to show.",
    skillsNote: "Synthetic data only. These skill examples are not executable and cannot call tools or services.",
    source: "Source",
    license: "License",
    fixtureOnly: "Fixture only · not executable",
    invalid: "Skill samples are unavailable because the catalog shape was invalid.",
  },
  es: {
    skills: "Ejemplos de habilidades de prueba",
    noSkills: "No hay ejemplos de habilidades de prueba.",
    skillsNote: "Solo datos sintéticos. Estos ejemplos no son ejecutables ni pueden llamar herramientas o servicios.",
    source: "Origen",
    license: "Licencia",
    fixtureOnly: "Solo prueba · no ejecutable",
    invalid: "Los ejemplos no están disponibles porque el catálogo no es válido.",
  },
  ar: {
    skills: "أمثلة مهارات تجريبية",
    noSkills: "لا توجد أمثلة مهارات تجريبية لعرضها.",
    skillsNote: "بيانات اصطناعية فقط. هذه الأمثلة غير قابلة للتنفيذ ولا تستدعي أدوات أو خدمات.",
    source: "المصدر",
    license: "الترخيص",
    fixtureOnly: "للاختبار فقط · غير قابل للتنفيذ",
    invalid: "تعذّر عرض أمثلة المهارات لأن بنية الفهرس غير صالحة.",
  },
} as const;

const escape = (value: string) => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);
const idPattern = /^[a-z][a-z0-9-]{1,63}$/;
const versionPattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const licenses = new Set(["MIT", "Apache-2.0"]);
const fields = new Set(["id", "version", "title", "summary", "repository", "license", "mode"]);
function validSkill(value: unknown): value is ConsoleSkillSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).every(key => fields.has(key)) && Object.keys(row).length === fields.size &&
    typeof row.id === "string" && idPattern.test(row.id) && typeof row.version === "string" && versionPattern.test(row.version) &&
    typeof row.title === "string" && row.title.trim().length > 0 && row.title.length <= 120 &&
    typeof row.summary === "string" && row.summary.trim().length > 0 && row.summary.length <= 280 &&
    typeof row.repository === "string" && repositoryPattern.test(row.repository) &&
    typeof row.license === "string" && licenses.has(row.license) && row.mode === "data-only-fixture";
}

/** Render a bounded, read-only catalog of inert sample skills; no skill dispatch is available here. */
export function renderSkillsPanel(skills: readonly ConsoleSkillSummary[], locale: Locale = "en"): string {
  const t = copy[locale];
  if (!Array.isArray(skills) || skills.length > 100 || skills.some(skill => !validSkill(skill))) {
    return `<section class="skill-samples" aria-label="${escape(t.skills)}"><h2>${escape(t.skills)}</h2><p role="status">${escape(t.invalid)}</p></section>`;
  }
  const body = skills.length
    ? `<ul class="skill-fixture-list">${skills.map(skill => `<li><article class="skill-fixture" data-skill-id="${escape(skill.id)}"><h3><bdi lang="en" dir="auto">${escape(skill.title)}</bdi></h3><p><code dir="ltr"><bdi lang="en">${escape(skill.id)}@${escape(skill.version)}</bdi></code></p><p><bdi lang="en" dir="auto">${escape(skill.summary)}</bdi></p><p>${escape(t.source)}: <bdi lang="en" dir="ltr">${escape(skill.repository)}</bdi> · ${escape(t.license)}: <bdi lang="en" dir="ltr">${escape(skill.license)}</bdi></p><p class="skill-fixture-mode"><strong>${escape(t.fixtureOnly)}</strong></p></article></li>`).join("")}</ul>`
    : `<p>${escape(t.noSkills)}</p>`;
  return `<section class="skill-samples" aria-label="${escape(t.skills)}"><h2>${escape(t.skills)}</h2><p>${escape(t.skillsNote)}</p>${body}</section>`;
}

/** The console presents skill samples and offline finance together, while keeping finance read-only. */
export function renderSkillsFinancePanel(state: { readonly skills?: readonly ConsoleSkillSummary[]; readonly finance?: ConsoleFinanceSummary }, locale: Locale = "en"): string {
  return `${state.skills === undefined ? "" : renderSkillsPanel(state.skills, locale)}${state.finance ? renderFinancePanel(state.finance, locale) : ""}`;
}
