// Copyright (c) the project owner
import {
  FINANCE_FLOW_ACTION_PRESETS,
  FinanceFlowActionSession,
  financeFlowActionPreset,
  normalizeFlow,
  runFlow,
  type FlowActionContext,
  type FlowDefinition,
  type FlowMessage,
  type FlowRuntimePorts,
  type FlowScalar,
  type FlowRunResult,
} from "@open-instinct/flows";

type FlowEditorLocale = "en" | "ar";
type ActionDraft = { action: string; inputJson: string };
export interface FlowEditorDraft {
  readonly keywordsText: string;
  readonly actions: Readonly<Record<string, ActionDraft>>;
  readonly testMessage: string;
}
export interface FlowDryRunReport {
  readonly result: FlowRunResult;
  readonly messages: readonly FlowMessage[];
  readonly actions: readonly { action: string; input: Readonly<Record<string, FlowScalar>>; context: FlowActionContext; output?: unknown }[];
}
interface Entry {
  flow: FlowDefinition;
  draft: FlowEditorDraft;
  status: string;
  statusKind: "status" | "alert";
  report?: FlowDryRunReport;
}
export interface FlowsEditorOptions {
  readonly locale?: FlowEditorLocale;
  readonly onSave?: (flow: FlowDefinition) => void;
}

const copy = {
  en: {
    title: "Flows", language: "Language", flowList: "Available flows", nodes: "Nodes", trigger: "Keyword trigger",
    eventTrigger: "Named event trigger (read-only)", keywords: "Keywords (comma or new line separated)",
    keywordHelp: "Enter 1 to 20 keywords. Each keyword can contain at most 100 characters.",
    actions: "Action settings", actionName: "Action name", actionInput: "Action input (JSON object)", financeTool: "Offline finance tool",
    financeHelp: "Finance previews use synthetic fixtures and paper-only ledgers. Loopback requests and owner risk-gate changes are disabled in dry-runs.",
    financeResult: "Fake finance output", eventMessage: "Fake channel message", messageHelp: "Dry runs use an in-memory fake channel and fake actions. Nothing is sent or executed.",
    save: "Save changes", dryRun: "Dry run", saved: "Flow changes saved locally.", invalid: "Flow is invalid:", dryRunComplete: "Fake dry run complete.",
    noFlows: "No flows are available.", nodeTypes: { trigger: "Trigger", message: "Message", delay: "Delay", condition: "Condition", action: "Action", randomizer: "Randomizer", end: "End" },
    report: "Dry-run results", result: "Result", outgoing: "Fake channel messages", actionsRun: "Captured fake actions", noMessages: "No messages sent.", noActions: "No actions captured.",
  },
  ar: {
    title: "التدفقات", language: "اللغة", flowList: "التدفقات المتاحة", nodes: "العُقد", trigger: "محفّز الكلمات المفتاحية",
    eventTrigger: "محفّز حدث مسمّى (للقراءة فقط)", keywords: "الكلمات المفتاحية (افصل بينها بفاصلة أو سطر جديد)",
    keywordHelp: "أدخل من كلمة إلى 20 كلمة مفتاحية. الحد الأقصى لكل كلمة 100 حرف.",
    actions: "إعدادات الإجراء", actionName: "اسم الإجراء", actionInput: "مدخلات الإجراء (كائن JSON)", financeTool: "أداة مالية غير متصلة",
    financeHelp: "تستخدم معاينات التمويل بيانات اصطناعية ودفاتر ورقية فقط. طلبات loopback وتغييرات بوابات المالك معطّلة في التشغيل التجريبي.",
    financeResult: "ناتج مالي وهمي", eventMessage: "رسالة القناة الوهمية", messageHelp: "التشغيل التجريبي يستخدم قناة وإجراءات وهمية داخل الذاكرة. لن تُرسل رسائل أو تُنفذ إجراءات.",
    save: "حفظ التغييرات", dryRun: "تشغيل تجريبي", saved: "حُفظت تغييرات التدفق محلياً.", invalid: "التدفق غير صالح:", dryRunComplete: "اكتمل التشغيل التجريبي الوهمي.",
    noFlows: "لا توجد تدفقات.", nodeTypes: { trigger: "محفّز", message: "رسالة", delay: "تأخير", condition: "شرط", action: "إجراء", randomizer: "اختيار عشوائي", end: "إنهاء" },
    report: "نتائج التشغيل التجريبي", result: "النتيجة", outgoing: "رسائل القناة الوهمية", actionsRun: "الإجراءات الوهمية المسجلة", noMessages: "لم تُرسل رسائل.", noActions: "لم تُسجل إجراءات.",
  },
} as const;

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
function boundedJson(value: unknown, max = 4_000): string {
  let text: string;
  try { text = JSON.stringify(value, null, 2) ?? "null"; } catch { text = "[unserializable fake result]"; }
  return text.length > max ? `${text.slice(0, max)}\\n…[truncated]` : text;
}
const KEYWORD_INPUT_MAX = 20 * 100 + 19;
const ACTION_INPUT_JSON_MAX = 70_000;

function keywordsFromText(value: string): string[] {
  return value.split(/[\n,]/).map((keyword) => keyword.trim()).filter(Boolean);
}

export function createFlowEditorDraft(input: unknown): FlowEditorDraft {
  const flow = normalizeFlow(input);
  const actions = Object.create(null) as Record<string, ActionDraft>;
  for (const node of flow.nodes) {
    if (node.kind === "action") actions[node.id] = { action: node.action, inputJson: JSON.stringify(node.input, null, 2) };
  }
  return Object.freeze({
    keywordsText: flow.trigger.kind === "keyword" ? flow.trigger.keywords.join("\n") : "",
    actions: Object.freeze(actions),
    testMessage: flow.trigger.kind === "keyword" ? flow.trigger.keywords[0] ?? "" : "",
  });
}

/** Apply the visible editor fields and run the flow package's full graph and bound validation. */
export function validateFlowEditorDraft(input: unknown, draft: FlowEditorDraft): FlowDefinition {
  const flow = normalizeFlow(input);
  const trigger = flow.trigger.kind === "keyword"
    ? { kind: "keyword" as const, keywords: keywordsFromText(draft.keywordsText) }
    : flow.trigger;
  const nodes = flow.nodes.map((node) => {
    if (node.kind !== "action") return node;
    const edited = draft.actions[node.id];
    if (!edited) return node;
    let actionInput: unknown;
    try {
      actionInput = JSON.parse(edited.inputJson);
    } catch {
      throw new TypeError(`Action '${node.id}' input must be valid JSON`);
    }
    return { ...node, action: edited.action, input: actionInput };
  });
  return normalizeFlow({ ...flow, trigger, nodes });
}

/** Execute only through in-memory ports; actions and messages are captured, never sent externally. */
export async function dryRunFlow(input: unknown, message: string): Promise<FlowDryRunReport> {
  const flow = normalizeFlow(input);
  const messages: FlowMessage[] = [];
  const actions: Array<{ action: string; input: Readonly<Record<string, FlowScalar>>; context: FlowActionContext; output?: unknown }> = [];
  const finance = new FinanceFlowActionSession();
  const ports: FlowRuntimePorts = {
    channel: { send: (item) => { messages.push(structuredClone(item)); } },
    actions: { execute: async (action, actionInput, context) => {
      const output = action.startsWith("finance.") ? await finance.execute(action, actionInput) : undefined;
      actions.push({ action, input: structuredClone(actionInput), context: structuredClone(context), ...(output === undefined ? {} : { output: structuredClone(output) }) });
    } },
    clock: { sleep: () => undefined },
    random: () => 0,
  };
  const result = await runFlow(flow, { type: "message", text: message }, ports);
  return Object.freeze({ result, messages: Object.freeze(messages), actions: Object.freeze(actions) });
}

function makeEntry(input: unknown): Entry {
  const flow = normalizeFlow(input);
  return { flow, draft: createFlowEditorDraft(flow), status: "", statusKind: "status" };
}

function draftFromForm(form: HTMLFormElement, entry: Entry): FlowEditorDraft {
  const keywordsText = form.querySelector<HTMLTextAreaElement>("[data-keywords]")?.value ?? entry.draft.keywordsText;
  const testMessage = form.querySelector<HTMLTextAreaElement>("[data-test-message]")?.value ?? entry.draft.testMessage;
  const actions = Object.assign(Object.create(null), entry.draft.actions) as Record<string, ActionDraft>;
  for (const fieldset of Array.from(form.querySelectorAll<HTMLElement>("[data-action-node]"))) {
    const nodeId = fieldset.dataset.actionNode;
    if (!nodeId) continue;
    actions[nodeId] = {
      action: fieldset.querySelector<HTMLInputElement>("[data-action-name]")?.value ?? actions[nodeId]?.action ?? "",
      inputJson: fieldset.querySelector<HTMLTextAreaElement>("[data-action-input]")?.value ?? actions[nodeId]?.inputJson ?? "{}",
    };
  }
  return { keywordsText, actions: Object.freeze(actions), testMessage };
}

function renderReport(entry: Entry, t: typeof copy[FlowEditorLocale], locale: FlowEditorLocale): string {
  if (!entry.report) return "";
  const report = entry.report;
  const messages = report.messages.length
    ? `<ul>${report.messages.map((item) => `<li><bdi>${escapeHtml(item.text)}</bdi></li>`).join("")}</ul>`
    : `<p>${t.noMessages}</p>`;
  const actions = report.actions.length
    ? `<ul>${report.actions.map((item) => `<li><bdi>${escapeHtml(item.action)}</bdi>: <code dir="auto">${escapeHtml(boundedJson(item.input))}</code>${item.output === undefined ? "" : `<details><summary>${t.financeResult}</summary><pre dir="auto">${escapeHtml(boundedJson(item.output))}</pre></details>`}</li>`).join("")}</ul>`
    : `<p>${t.noActions}</p>`;
  return `<section class="flows-report" aria-label="${escapeHtml(t.report)}"><h3>${t.report}</h3><p><strong>${t.result}:</strong> <bdi>${escapeHtml(report.result.status)}</bdi></p><p>${t.outgoing} (${report.messages.length})</p>${messages}<p>${t.actionsRun} (${report.actions.length})</p>${actions}<p lang="${locale}" dir="auto">${escapeHtml(entry.status)}</p></section>`;
}

function renderEntries(entries: readonly Entry[], locale: FlowEditorLocale): string {
  const t = copy[locale];
  const nav = entries.length
    ? `<nav aria-label="${t.flowList}"><ul>${entries.map((entry, index) => `<li><a href="#flow-${index}"><bdi>${escapeHtml(entry.flow.name)}</bdi></a></li>`).join("")}</ul></nav>`
    : `<p>${t.noFlows}</p>`;
  const cards = entries.map((entry, index) => {
    const flow = entry.flow;
    const keywordFields = flow.trigger.kind === "keyword"
      ? `<label for="flow-${index}-keywords">${t.keywords}</label><textarea id="flow-${index}-keywords" data-keywords data-focus-key="keywords:${escapeHtml(flow.id)}" maxlength="${KEYWORD_INPUT_MAX}" required aria-describedby="flow-${index}-keyword-help" dir="auto">${escapeHtml(entry.draft.keywordsText)}</textarea><p id="flow-${index}-keyword-help">${t.keywordHelp}</p>`
      : `<p>${t.eventTrigger}: <bdi>${escapeHtml(flow.trigger.name)}</bdi></p>`;
    const nodes = flow.nodes.map((node, nodeIndex) => {
      const kind = t.nodeTypes[node.kind];
      const actionDraft = node.kind === "action" ? entry.draft.actions[node.id] ?? { action: node.action, inputJson: JSON.stringify(node.input, null, 2) } : undefined;
      const selectedFinancePreset = actionDraft ? financeFlowActionPreset(actionDraft.action) : undefined;
      const financeOptions = FINANCE_FLOW_ACTION_PRESETS.map(preset => `<option value="${preset.id}"${selectedFinancePreset?.id === preset.id ? " selected" : ""}${preset.dryRunAllowed ? "" : " disabled"}>${escapeHtml(preset.title)}${preset.dryRunAllowed ? "" : " — disabled"}</option>`).join("");
      const settings = node.kind === "action" && actionDraft
        ? `<fieldset class="flow-action" data-action-node="${escapeHtml(node.id)}"><legend>${t.actions}: <bdi>${escapeHtml(node.id)}</bdi></legend><label for="flow-${index}-finance-${nodeIndex}">${t.financeTool}</label><select id="flow-${index}-finance-${nodeIndex}" data-finance-action-select data-focus-key="finance-select:${escapeHtml(flow.id)}:${escapeHtml(node.id)}"><option value=""${selectedFinancePreset ? "" : " selected"}>Choose an offline finance tool</option>${financeOptions}</select><p>${t.financeHelp}</p><label for="flow-${index}-action-${nodeIndex}">${t.actionName}</label><input id="flow-${index}-action-${nodeIndex}" data-action-name data-focus-key="action-name:${escapeHtml(flow.id)}:${escapeHtml(node.id)}" type="text" value="${escapeHtml(actionDraft.action)}" maxlength="64" required dir="auto"><label for="flow-${index}-input-${nodeIndex}">${t.actionInput}</label><textarea id="flow-${index}-input-${nodeIndex}" data-action-input data-focus-key="action-input:${escapeHtml(flow.id)}:${escapeHtml(node.id)}" maxlength="${ACTION_INPUT_JSON_MAX}" rows="4" dir="auto">${escapeHtml(actionDraft.inputJson)}</textarea></fieldset>`
        : "";
      return `<li><bdi>${escapeHtml(node.id)}</bdi> — <span>${kind}</span>${settings}</li>`;
    }).join("");
    const status = entry.status
      ? `<p role="${entry.statusKind}" aria-live="${entry.statusKind === "alert" ? "assertive" : "polite"}" tabindex="-1" data-focus-key="status:${escapeHtml(flow.id)}">${escapeHtml(entry.status)}</p>`
      : `<p role="status" aria-live="polite" data-focus-key="status:${escapeHtml(flow.id)}"></p>`;
    return `<details id="flow-${index}" data-details-key="flow:${escapeHtml(flow.id)}"${index === 0 ? " open" : ""}><summary><bdi>${escapeHtml(flow.name)}</bdi></summary><form data-flow-editor data-flow-id="${escapeHtml(flow.id)}"><fieldset><legend>${flow.trigger.kind === "keyword" ? t.trigger : t.eventTrigger}</legend>${keywordFields}</fieldset><section aria-label="${escapeHtml(t.nodes)}"><h3>${t.nodes}</h3><ol>${nodes}</ol></section><label for="flow-${index}-message">${t.eventMessage}</label><textarea id="flow-${index}-message" data-test-message data-focus-key="message:${escapeHtml(flow.id)}" maxlength="4000" required dir="auto">${escapeHtml(entry.draft.testMessage)}</textarea><p>${t.messageHelp}</p>${status}<button type="submit" data-focus-key="save:${escapeHtml(flow.id)}">${t.save}</button><button type="button" data-dry-run data-focus-key="dry-run:${escapeHtml(flow.id)}">${t.dryRun}</button>${renderReport(entry, t, locale)}</form></details>`;
  }).join("");
  return `<div class="flows-editor" lang="${locale}" dir="${locale === "ar" ? "rtl" : "ltr"}"><header><h2>${t.title}</h2><label for="flows-editor-language">${t.language}</label><select id="flows-editor-language" data-flows-locale data-focus-key="locale"><option value="en"${locale === "en" ? " selected" : ""}>English</option><option value="ar"${locale === "ar" ? " selected" : ""}>العربية</option></select></header>${nav}<div class="flows-list">${cards}</div></div>`;
}

/** Render a bounded, escaped list of validated flow definitions and their editable fields. */
export function renderFlowsEditor(flows: readonly unknown[], options: FlowsEditorOptions = {}): string {
  return renderEntries(flows.map(makeEntry), options.locale ?? "en");
}

/** Mount the editor with local form state. Dry-runs always use fake in-memory ports. */
export function mountFlowsEditor(root: HTMLElement, flows: readonly unknown[], options: FlowsEditorOptions = {}): () => void {
  const entries = flows.map(makeEntry);
  let locale = options.locale ?? "en";
  let mounted = true;
  const entryFor = (flowId: string | undefined) => entries.find((entry) => entry.flow.id === flowId);
  const activeFocusKey = () => {
    const active = root.ownerDocument?.activeElement;
    return active && root.contains(active) ? (active as HTMLElement).dataset.focusKey : undefined;
  };
  const paint = (focusKey?: string) => {
    if (!mounted) return;
    const previousDetails = Array.from(root.querySelectorAll<HTMLDetailsElement>("details[data-details-key]"));
    const openDetails = new Set(previousDetails.filter(detail => detail.open && detail.dataset.detailsKey).map(detail => detail.dataset.detailsKey!));
    root.innerHTML = renderEntries(entries, locale);
    if (previousDetails.length) {
      for (const detail of Array.from(root.querySelectorAll<HTMLDetailsElement>("details[data-details-key]"))) {
        if (detail.dataset.detailsKey) detail.open = openDetails.has(detail.dataset.detailsKey);
      }
    }
    if (!focusKey) return;
    const replacement = Array.from(root.querySelectorAll<HTMLElement>("[data-focus-key]")).find((element) => element.dataset.focusKey === focusKey);
    replacement?.focus({ preventScroll: true });
  };
  const syncDrafts = () => {
    for (const form of Array.from(root.querySelectorAll<HTMLFormElement>("form[data-flow-editor]"))) {
      const entry = entryFor(form.dataset.flowId);
      if (entry) entry.draft = draftFromForm(form, entry);
    }
  };
  const showError = (entry: Entry, error: unknown) => {
    entry.status = `${copy[locale].invalid} ${error instanceof Error ? error.message : "Invalid flow draft"}`;
    entry.statusKind = "alert";
    entry.report = undefined;
  };
  const submit = (event: Event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.matches("form[data-flow-editor]")) return;
    event.preventDefault();
    const entry = entryFor(form.dataset.flowId);
    if (!entry) return;
    const focusKey = activeFocusKey() ?? `save:${entry.flow.id}`;
    entry.draft = draftFromForm(form, entry);
    try {
      const updated = validateFlowEditorDraft(entry.flow, entry.draft);
      entry.flow = updated;
      entry.draft = createFlowEditorDraft(updated);
      entry.status = copy[locale].saved;
      entry.statusKind = "status";
      entry.report = undefined;
      options.onSave?.(structuredClone(updated));
      paint(focusKey);
    } catch (error) {
      showError(entry, error);
      paint(`status:${entry.flow.id}`);
    }
  };
  const click = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>("button[data-dry-run]");
    if (!button) return;
    const form = button.closest<HTMLFormElement>("form[data-flow-editor]");
    const entry = entryFor(form?.dataset.flowId);
    if (!form || !entry) return;
    event.preventDefault();
    const focusKey = activeFocusKey() ?? `dry-run:${entry.flow.id}`;
    entry.draft = draftFromForm(form, entry);
    void (async () => {
      try {
        const candidate = validateFlowEditorDraft(entry.flow, entry.draft);
        entry.report = await dryRunFlow(candidate, entry.draft.testMessage);
        entry.status = copy[locale].dryRunComplete;
        entry.statusKind = "status";
        paint(focusKey);
      } catch (error) {
        showError(entry, error);
        paint(`status:${entry.flow.id}`);
      }
    })();
  };
  const change = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.matches("[data-finance-action-select]")) {
      const preset = financeFlowActionPreset(target.value);
      const fieldset = target.closest<HTMLElement>("[data-action-node]");
      const form = target.closest<HTMLFormElement>("form[data-flow-editor]");
      const entry = entryFor(form?.dataset.flowId);
      if (!preset || !preset.dryRunAllowed || !fieldset || !form || !entry) return;
      const actionName = fieldset.querySelector<HTMLInputElement>("[data-action-name]");
      const actionInput = fieldset.querySelector<HTMLTextAreaElement>("[data-action-input]");
      if (!actionName || !actionInput) return;
      actionName.value = preset.id;
      actionInput.value = JSON.stringify(preset.defaultInput, null, 2);
      entry.draft = draftFromForm(form, entry);
      entry.report = undefined;
      entry.status = "";
      paint(`finance-select:${entry.flow.id}:${fieldset.dataset.actionNode ?? ""}`);
      return;
    }
    if (!target.matches("[data-flows-locale]") || (target.value !== "en" && target.value !== "ar")) return;
    syncDrafts();
    locale = target.value;
    paint("locale");
  };
  root.addEventListener("submit", submit);
  root.addEventListener("click", click);
  root.addEventListener("change", change);
  paint();
  return () => {
    mounted = false;
    root.removeEventListener("submit", submit);
    root.removeEventListener("click", click);
    root.removeEventListener("change", change);
  };
}
