// Copyright (c) the project owner
import type { ConsoleFinanceSummary } from "@open-instinct/api-mcp";
import type { Locale } from "./index.js";

const labels = {
  en: { title: "Offline finance summary", note: "Synthetic-only · not a live account, broker view, or financial advice.", fixture: "Fixture", status: "Backtest", completed: "Completed", cash: "Final cash", equity: "Final equity", drawdown: "Max drawdown", sharpe: "Sharpe (per step)", sortino: "Sortino (per step)", var: "Historical VaR", cvar: "Historical CVaR", gates: "Risk gates", passed: "Passed", blocked: "Blocked", positions: "Paper positions", empty: "No open paper positions.", na: "n/a" },
  es: { title: "Resumen financiero sin conexión", note: "Solo datos sintéticos · no es una cuenta, vista de bróker ni asesoramiento financiero.", fixture: "Fixture", status: "Backtest", completed: "Completado", cash: "Efectivo final", equity: "Capital final", drawdown: "Caída máxima", sharpe: "Sharpe (por paso)", sortino: "Sortino (por paso)", var: "VaR histórico", cvar: "CVaR histórico", gates: "Límites de riesgo", passed: "Aprobados", blocked: "Bloqueados", positions: "Posiciones de papel", empty: "No hay posiciones de papel abiertas.", na: "n/d" },
  ar: { title: "ملخص مالي غير متصل", note: "بيانات اصطناعية فقط · ليست حساباً حقيقياً أو عرض وسيط أو نصيحة مالية.", fixture: "مجموعة الاختبار", status: "اختبار رجعي", completed: "مكتمل", cash: "النقد النهائي", equity: "القيمة النهائية", drawdown: "أقصى تراجع", sharpe: "شارب (لكل خطوة)", sortino: "سورتينو (لكل خطوة)", var: "القيمة المعرضة للخطر التاريخية", cvar: "القيمة الشرطية التاريخية", gates: "بوابات المخاطر", passed: "اجتازت", blocked: "محجوبة", positions: "المراكز الورقية", empty: "لا توجد مراكز ورقية مفتوحة.", na: "غير متاح" },
} as const;

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const FIXTURE_IDS = new Set(["ohlcv-trend-pullback", "ohlcv-gap-and-fade", "ohlcv-volatility-burst", "ohlcv-stale-zero-volume", "ohlcv-sparse-steps"]);
const FINANCE_FIELDS = new Set(["provenance", "unit", "fixtureId", "backtestStatus", "finalCash", "finalEquity", "maxDrawdown", "sharpe", "sortino", "historicalVaR", "historicalCVaR", "riskGatesPassed", "positions"]);
function boundedNumber(value: unknown, min: number, max: number, nullable = false): boolean {
  return value === undefined || (nullable && value === null) || (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max);
}
function format(value: number | null | undefined, locale: Locale, percent = false): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return labels[locale].na;
  const localeName = locale === "ar" ? "ar-EG" : locale === "es" ? "es-ES" : "en-US";
  const output = new Intl.NumberFormat(localeName, { maximumFractionDigits: percent ? 2 : 4, minimumFractionDigits: percent ? 2 : 0 }).format(percent ? value * 100 : value);
  return percent ? `${output}%` : output;
}

/** Render a validated synthetic-only summary with escaped fixture/asset labels. */
export function renderFinancePanel(summary: ConsoleFinanceSummary, locale: Locale = "en"): string {
  const t = labels[locale];
  if (!summary || typeof summary !== "object" || Array.isArray(summary) || (Object.getPrototypeOf(summary) !== Object.prototype && Object.getPrototypeOf(summary) !== null) ||
      Object.keys(summary).some(key => !FINANCE_FIELDS.has(key)) || summary.provenance !== "synthetic-fixture" || summary.unit !== "synthetic-unit" ||
      (summary.fixtureId !== undefined && !FIXTURE_IDS.has(summary.fixtureId)) ||
      (summary.backtestStatus !== undefined && summary.backtestStatus !== "completed" && summary.backtestStatus !== "blocked") ||
      !boundedNumber(summary.finalCash, 0, 1e15) || !boundedNumber(summary.finalEquity, 0, 1e15) || !boundedNumber(summary.maxDrawdown, 0, 1) ||
      !boundedNumber(summary.sharpe, -100, 100, true) || !boundedNumber(summary.sortino, -100, 100, true) ||
      !boundedNumber(summary.historicalVaR, 0, 1, true) || !boundedNumber(summary.historicalCVaR, 0, 1, true) ||
      (summary.riskGatesPassed !== undefined && typeof summary.riskGatesPassed !== "boolean")) return "";
  if (summary.positions !== undefined && (!Array.isArray(summary.positions) || summary.positions.length > 100 || summary.positions.some(position =>
    !position || typeof position !== "object" || Object.keys(position).some(key => key !== "assetId" && key !== "quantity") ||
    typeof position.assetId !== "string" || !/^SIM-[A-Z0-9-]{1,31}$/.test(position.assetId) ||
    !Number.isSafeInteger(position.quantity) || position.quantity < 1 || position.quantity > 1_000_000))) return "";
  const metric = (label: string, value: string) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const positions = summary.positions?.length
    ? `<ul>${summary.positions.map(position => `<li><bdi>${escape(position.assetId)}</bdi>: ${format(position.quantity, locale)}</li>`).join("")}</ul>`
    : `<p>${t.empty}</p>`;
  const status = summary.backtestStatus === "completed" ? t.completed : summary.backtestStatus === "blocked" ? t.blocked : t.na;
  const gateStatus = summary.riskGatesPassed === undefined ? t.na : summary.riskGatesPassed ? t.passed : t.blocked;
  const rows = [
    ...(summary.fixtureId ? [metric(t.fixture, `<bdi>${escape(summary.fixtureId)}</bdi>`)] : []),
    ...(summary.backtestStatus ? [metric(t.status, status)] : []),
    ...(summary.finalCash !== undefined ? [metric(t.cash, format(summary.finalCash, locale))] : []),
    ...(summary.finalEquity !== undefined ? [metric(t.equity, format(summary.finalEquity, locale))] : []),
    ...(summary.maxDrawdown !== undefined ? [metric(t.drawdown, format(summary.maxDrawdown, locale, true))] : []),
    ...(summary.sharpe !== undefined ? [metric(t.sharpe, format(summary.sharpe, locale))] : []),
    ...(summary.sortino !== undefined ? [metric(t.sortino, format(summary.sortino, locale))] : []),
    ...(summary.historicalVaR !== undefined ? [metric(t.var, format(summary.historicalVaR, locale, true))] : []),
    ...(summary.historicalCVaR !== undefined ? [metric(t.cvar, format(summary.historicalCVaR, locale, true))] : []),
    ...(summary.riskGatesPassed !== undefined ? [metric(t.gates, gateStatus)] : []),
  ].join("");
  return `<section class="finance-summary" aria-label="${escape(t.title)}"><h2>${escape(t.title)}</h2><p>${escape(t.note)}</p><dl>${rows}</dl><h3>${escape(t.positions)}</h3>${positions}</section>`;
}
