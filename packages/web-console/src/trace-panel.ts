// Copyright (c) the project owner
import type { ConsoleTraceNode } from "./index.js";

const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const safeText = (value: unknown, maxLength: number) => typeof value === "string" ? value.slice(0, maxLength) : "";
const capNodes = 2_000;
const capDepth = 64;

/** Render only a pre-replayed local trace projection; never executes event payloads. */
export function renderTracePanel(state: { readonly traceTree?: readonly ConsoleTraceNode[] }, locale: "en" | "es" | "ar" = "en"): string {
  const labels = locale === "en"
    ? { title: "Replayable run trace", empty: "No span records to show.", capped: "Trace display capped for safety." }
    : locale === "es"
      ? { title: "Traza de ejecución reproducible", empty: "No hay registros de intervalos.", capped: "La vista de la traza se limitó por seguridad." }
      : { title: "أثر التشغيل القابل لإعادة العرض", empty: "لا توجد سجلات للأجزاء.", capped: "تم تحديد عرض الأثر لأسباب تتعلق بالسلامة." };
  let count = 0;
  let capped = false;
  const render = (nodes: unknown, depth: number): string => {
    if (!Array.isArray(nodes)) { capped = true; return ""; }
    if (depth > capDepth) { capped = true; return ""; }
    const pieces: string[] = [];
    for (const candidate of nodes) {
      if (count >= capNodes) { capped = true; break; }
      count++;
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { capped = true; continue; }
      const node = candidate as ConsoleTraceNode;
      const spanId = escape(safeText(node.spanId, 200));
      const name = escape(safeText(node.name, 500));
      const kind = escape(safeText(node.kind, 32));
      const status = escape(safeText(node.status, 16));
      const duration = typeof node.durationMs === "number" && Number.isFinite(node.durationMs) && node.durationMs >= 0
        ? ` <span data-duration>${Math.round(node.durationMs * 100) / 100} ms</span>` : "";
      const branchId = safeText(node.branchId, 200);
      const agentId = safeText(node.agentId, 200);
      const branch = branchId ? ` <bdi data-branch>${escape(branchId)}</bdi>` : "";
      const agent = agentId ? ` <bdi data-agent>${escape(agentId)}</bdi>` : "";
      const children = Array.isArray(node.children) ? node.children : [];
      pieces.push(`<li data-span-id="${spanId}" data-kind="${kind}" data-status="${status}"><bdi>${name}</bdi> <span data-span-kind>${kind}</span> <span data-span-status>${status}</span>${duration}${branch}${agent}${children.length ? render(children, depth + 1) : ""}</li>`);
    }
    return pieces.length ? `<ul>${pieces.join("")}</ul>` : "";
  };
  const rootTree = Array.isArray(state.traceTree) ? state.traceTree : [];
  const body = rootTree.length ? render(rootTree, 0) : `<p>${labels.empty}</p>`;
  return `<section aria-label="${labels.title}" data-trace-panel><h2>${labels.title}</h2>${body}${capped ? `<p role="status">${labels.capped}</p>` : ""}</section>`;
}
