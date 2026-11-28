#!/usr/bin/env node
// Copyright (c) the project owner
import { once } from "node:events";
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
if (spawnSync(process.execPath, ["tools/check-node.mjs", "--strict"], { cwd: root, stdio: "inherit", timeout: 5_000 }).status !== 0) process.exit(1);
const playwright = await import(process.env.OI_PLAYWRIGHT_MODULE ?? "playwright").catch(() => {
  throw new Error("Playwright was not found. Set OI_PLAYWRIGHT_MODULE to a local Playwright file URL. This script installs nothing.");
});
const axePath = process.env.OI_AXE_PATH;
if (!axePath) throw new Error("Set OI_AXE_PATH to a local axe-core/axe.min.js file. This script installs nothing.");
const axeSource = readFileSync(axePath, "utf8");
const { startFixtureServer } = await import("../packages/super-cli/dist/index.js");
const { PLACEHOLDER_BEARER, PLACEHOLDER_OWNER_TOKEN } = await import("../packages/api-mcp/dist/index.js");
const stateDir = mkdtempSync(join(tmpdir(), "oi-round13-browser-"));
const screenshotDir = join(root, "docs/screenshots");
mkdirSync(screenshotDir, { recursive: true });
let server;
let browser;
const pageErrors = [];
const axeRuns = [];
let tabReport;
try {
  server = startFixtureServer({ directory: stateDir, port: 0, env: { OI_API_BEARER_TOKEN: PLACEHOLDER_BEARER, OI_API_OWNER_TOKEN: PLACEHOLDER_OWNER_TOKEN } });
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const chromium = playwright.chromium ?? playwright.default?.chromium;
  if (!chromium) throw new Error("The selected Playwright installation has no Chromium launcher");
  browser = await chromium.launch({ headless: true, timeout: 15_000, args: ["--disable-background-networking", "--no-first-run"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, serviceWorkers: "block", reducedMotion: "reduce" });
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.route(`${origin}/axe.min.js`, (route) => route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: axeSource }));
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") pageErrors.push(message.text()); });
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.locator("#flows .flows-editor").waitFor();
  await page.getByLabel("Catalog bearer").fill(PLACEHOLDER_BEARER);
  await page.getByLabel("Owner token (optional)").fill(PLACEHOLDER_OWNER_TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("Fixture-only server ready", { exact: true }).waitFor();
  await page.getByText("fixture-skill-review", { exact: true }).waitFor();
  await page.locator('[data-span-id="fixture-run"]').waitFor();
  await page.locator('[data-span-id="fixture-summary"]').waitFor();
  await page.locator("#console [data-connection]").getByText("Fixture API connected.", { exact: true }).waitFor();
  await page.locator('#console [data-skill-id="ab-test-design"]').waitFor();
  await page.locator("#console .finance-summary").waitFor();
  const h1Count = await page.locator("h1").count();
  if (h1Count !== 1) throw new Error(`Expected one page-level heading; found ${h1Count}`);
  const ledgerDetails = page.locator('#console details[data-details-key^="ledger:"]');
  const memoryDetails = page.locator('#console details[data-details-key^="memory:"]');
  const flowDetails = page.locator('#flows details[data-details-key^="flow:"]');
  await ledgerDetails.locator("summary").click();
  await memoryDetails.locator("summary").click();
  await flowDetails.locator("summary").click();
  await page.locator("#flows [data-flows-locale]").selectOption("ar");
  if (await flowDetails.evaluate((details) => details.open)) throw new Error("Closed flow disclosure reopened after locale repaint");
  await page.locator("#flows [data-flows-locale]").selectOption("en");
  if (await flowDetails.evaluate((details) => details.open)) throw new Error("Closed flow disclosure reopened after repeated locale repaint");
  await flowDetails.locator("summary").click();

  await page.addScriptTag({ url: `${origin}/axe.min.js` });
  const checkAxe = async (label) => {
    const result = await page.evaluate(async () => window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    }));
    axeRuns.push({ label, violations: result.violations.map((violation) => ({ id: violation.id, impact: violation.impact, help: violation.help,
      nodes: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })) })) });
  };

  const checkKeyboardTab = async () => {
    const expected = await page.evaluate(() => {
      const selector = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
      const visible = [...document.querySelectorAll(selector)].filter((element) => {
        const style = getComputedStyle(element);
        return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
      });
      return visible.map((element) => element.getAttribute("data-focus-key") || element.id || element.getAttribute("aria-label") ||
        `${element.tagName.toLowerCase()}:${element.textContent.trim().replace(/\s+/g, " ").slice(0, 40)}`);
    });
    if (!expected.length) throw new Error("No keyboard focus targets were found");
    await page.locator("a.skip-link").first().focus();
    const readActiveKey = () => page.evaluate(() => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement)) return "";
      return element.dataset.focusKey || element.id || element.getAttribute("aria-label") ||
        `${element.tagName.toLowerCase()}:${element.textContent.trim().replace(/\s+/g, " ").slice(0, 40)}`;
    });
    const seen = [await readActiveKey()];
    for (let i = 1; i < expected.length; i++) {
      await page.keyboard.press("Tab");
      seen.push(await readActiveKey());
    }
    const missing = expected.filter((key) => !seen.includes(key));
    if (missing.length) throw new Error(`Keyboard Tab did not reach visible controls: ${missing.join(", ")}`);
    tabReport = { focusableCount: expected.length, visitedCount: new Set(seen).size, expected, seen };
  };

  const configurations = [
    { name: "desktop", width: 1440, height: 1050 },
    { name: "mobile", width: 390, height: 844 },
  ];
  for (const device of configurations) {
    await page.setViewportSize({ width: device.width, height: device.height });
    const smallTargets = await page.evaluate(() => [...document.querySelectorAll("button")].map((button) => {
      const rect = button.getBoundingClientRect();
      return { name: button.getAttribute("aria-label") || button.textContent.trim(), width: rect.width, height: rect.height };
    }).filter((target) => target.width < 44 || target.height < 44));
    if (smallTargets.length) throw new Error(`Touch targets below 44px at ${device.name}: ${JSON.stringify(smallTargets)}`);
    for (const direction of ["ltr", "rtl"]) {
      const locale = direction === "rtl" ? "ar" : "en";
      await page.locator("#console [data-locale]").selectOption(locale);
      await page.locator("#flows [data-flows-locale]").selectOption(locale);
      await page.locator(`#console .console-panels[dir="${direction}"]`).waitFor();
      await page.locator(`#flows .flows-editor[dir="${direction}"]`).waitFor();
      if (locale === "ar") {
        await page.locator("#console .skill-samples").getByRole("heading", { name: "أمثلة مهارات تجريبية", exact: true }).waitFor();
        await page.locator("#console .finance-summary").getByRole("heading", { name: "ملخص مالي غير متصل", exact: true }).waitFor();
      } else {
        await page.locator("#console .skill-samples").getByRole("heading", { name: "Fixture skill samples", exact: true }).waitFor();
        await page.locator("#console .finance-summary").getByRole("heading", { name: "Offline finance summary", exact: true }).waitFor();
      }
      if (!await ledgerDetails.evaluate((details) => details.open) || !await memoryDetails.evaluate((details) => details.open)) {
        throw new Error(`Console disclosures did not remain open after ${direction} locale repaint`);
      }
      if (!await flowDetails.evaluate((details) => details.open)) throw new Error(`Flow disclosure did not remain open after ${direction} locale repaint`);
      if (direction === "ltr" && device.name === "desktop") {
        await checkKeyboardTab();
        await page.locator("a.skip-link").first().focus();
        await page.keyboard.press("Enter");
        await page.waitForFunction(() => location.hash === "#console" && document.activeElement?.id === "console");
        await page.locator("a.skip-link").nth(1).focus();
        await page.keyboard.press("Enter");
        await page.waitForFunction(() => location.hash === "#flows" && document.activeElement?.id === "flows");
      }
      await checkAxe(`${device.name}-${direction}`);
      const suffix = `${device.name}-${direction}`;
      await page.locator("#console").screenshot({ path: join(screenshotDir, `round-13-approvals-ledger-traces-${suffix}.png`), animations: "disabled" });
      await page.locator("#flows").screenshot({ path: join(screenshotDir, `round-13-flows-editor-${suffix}.png`), animations: "disabled" });
    }
  }

  await page.locator("#console [data-locale]").selectOption("en");
  await page.locator("#flows [data-flows-locale]").selectOption("en");
  await page.locator("#flows [data-keywords]").fill("hello\nsupport");
  await page.locator("#flows [data-action-name]").fill("fixture.preview");
  await page.locator("#flows [data-action-input]").fill('{"source":"browser-audit"}');
  await page.locator("#flows [data-test-message]").fill("hello");
  await page.locator("#flows [data-dry-run]").click();
  await page.waitForFunction(() => document.querySelector('#flows [data-focus-key="status:fixture-greeting"]')?.textContent === "Fake dry run complete.");
  await page.getByText("A fake response from the fixture channel.", { exact: true }).waitFor();
  await page.getByText("fixture.preview", { exact: true }).waitFor();
  const oversizedKeywords = Array.from({ length: 21 }, (_, index) => `keyword${index}`).join(",");
  await page.locator("#flows [data-keywords]").fill(oversizedKeywords);
  await page.locator("#flows button[type=submit]").click();
  await page.locator('#flows [role="alert"]').waitFor();
  if (!(await page.locator('#flows [role="alert"]').textContent()).includes("1–20 keywords")) throw new Error("Flow keyword bounds were not announced");
  if (await page.evaluate(() => document.activeElement?.getAttribute("data-focus-key")) !== "status:fixture-greeting") throw new Error("Validation error did not receive keyboard focus");
  await page.locator("#flows [data-keywords]").fill("hello\nsupport");
  await page.locator("#flows button[type=submit]").click();
  await page.getByText("Flow changes saved locally.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Promote: Review Fixture Briefing", exact: true }).click();
  await page.getByText("Fixture skill decision recorded", { exact: true }).waitFor();
  const approvalButton = page.getByRole("button", { name: "Approve: Review mock approval", exact: true });
  const evidenceSummary = ledgerDetails.locator("summary");
  await evidenceSummary.evaluate((summary) => summary.focus());
  await approvalButton.evaluate((button) => button.click());
  await page.getByText("Fixture approval decision recorded", { exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("data-focus-key") === "ledger:fixture-skill-review");
  if (!await ledgerDetails.evaluate((details) => details.open)) throw new Error("Ledger evidence disclosure closed during a console update");

  const violations = axeRuns.flatMap((run) => run.violations.map((violation) => ({ configuration: run.label, ...violation })));
  console.log(JSON.stringify({ axeRuns: axeRuns.map(({ label, violations: items }) => ({ label, violationCount: items.length })),
    violations, keyboardTab: tabReport, screenshots: 8, pageErrors }, null, 2));
  if (violations.length) process.exitCode = 1;
  if (!tabReport || tabReport.missing?.length || tabReport.visitedCount !== tabReport.focusableCount) process.exitCode = 1;
  if (pageErrors.length) process.exitCode = 1;
  if (process.exitCode !== 1) console.log(`Chromium console/flow audit passed. Eight LTR/Arabic RTL desktop/mobile screenshots are in ${screenshotDir}.`);
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  rmSync(stateDir, { recursive: true, force: true });
}
