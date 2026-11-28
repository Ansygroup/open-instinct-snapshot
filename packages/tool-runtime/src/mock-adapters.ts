// Copyright (c) the project owner

import path from "node:path";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import type {
  AccessibilityNodeRef,
  BrowserAccessibilitySnapshot,
  BrowserActionResult,
  BrowserPort,
  ExecCommandRequest,
  ExecCommandResult,
  ExecPolicyConstraints,
  ExecPort,
} from "./types.js";

// ---------------------------------------------------------------------------
// MockBrowserAdapter (In-Memory Only)
// ---------------------------------------------------------------------------

export interface MockDomElement {
  role: AccessibilityNodeRef["role"];
  name: string;
  value?: string;
  disabled?: boolean;
  onClickMutate?: () => void;
}

/**
 * Pure in-memory `BrowserPort` mock implementing:
 * 1. Accessibility-tree snapshots with short refs (`@e1`, `@e2`, ...).
 * 2. Ref-based `click`, `type`, and `read`.
 * 3. Action caching (`semanticKey -> latest ref`) for fast deterministic replay.
 * 4. **Self-healing re-snapshot** when a DOM mutation shifts or invalidates stale `@eN` refs.
 */
export class MockBrowserAdapter implements BrowserPort {
  private currentUrl = "about:blank";
  private currentTitle = "Blank";
  private domVersion = 1;
  private snapshotVersion = 0;
  private domElements: MockDomElement[] = [];

  /** Ref -> semanticKey mapping from the LAST taken snapshot. */
  private lastSnapshotRefToSemantic = new Map<string, string>();
  /** Action cache mapping `url::action::semanticKey` -> last known semanticKey & ref. */
  public readonly actionCache = new Map<string, { semanticKey: string; cachedRef: string; hits: number }>();

  private readonly pages = new Map<string, { title: string; elements: MockDomElement[] }>();

  registerPage(url: string, title: string, elements: readonly MockDomElement[]): void {
    this.pages.set(url, {
      title,
      elements: elements.map((e) => ({ ...e })),
    });
  }

  /** Simulate an external SPA re-render (e.g. prepending a banner) that shifts all `@eN` indices! */
  mutateDom(mutator: (elements: MockDomElement[]) => MockDomElement[]): void {
    this.domElements = mutator(this.domElements.map((e) => ({ ...e })));
    this.domVersion += 1;
  }

  private semanticKeyOf(el: Pick<MockDomElement, "role" | "name">): string {
    return `${el.role}:${el.name.trim().toLowerCase()}`;
  }

  async navigate(url: string): Promise<BrowserAccessibilitySnapshot> {
    const page = this.pages.get(url);
    this.currentUrl = url;
    this.currentTitle = page?.title ?? "Untitled";
    this.domElements = page ? page.elements.map((e) => ({ ...e })) : [];
    this.domVersion += 1;
    return this.snapshot();
  }

  async snapshot(): Promise<BrowserAccessibilitySnapshot> {
    this.snapshotVersion = this.domVersion;
    this.lastSnapshotRefToSemantic.clear();

    const elements: AccessibilityNodeRef[] = this.domElements.map((el, idx) => {
      const ref = `@e${idx + 1}`;
      const semanticKey = this.semanticKeyOf(el);
      this.lastSnapshotRefToSemantic.set(ref, semanticKey);
      return {
        ref,
        semanticKey,
        role: el.role,
        name: el.name,
        ...(el.value !== undefined ? { value: el.value } : {}),
        ...(el.disabled !== undefined ? { disabled: el.disabled } : {}),
      };
    });

    return {
      url: this.currentUrl,
      title: this.currentTitle,
      version: this.snapshotVersion,
      elements,
    };
  }

  private async resolveElementWithSelfHealing(
    actionKind: "click" | "type" | "read",
    ref: string,
    semanticHint?: string,
  ): Promise<{
    index: number;
    resolvedRef: string;
    healed: boolean;
    usedCache: boolean;
  }> {
    const expectedSemantic = semanticHint ?? this.lastSnapshotRefToSemantic.get(ref);
    const cacheKey = expectedSemantic ? `${this.currentUrl}::${actionKind}::${expectedSemantic}` : undefined;
    let usedCache = false;

    if (cacheKey && this.actionCache.has(cacheKey)) {
      const entry = this.actionCache.get(cacheKey)!;
      entry.hits += 1;
      usedCache = true;
    }

    // Fast path: DOM version matches snapshot version AND ref points to expected element
    const parsedIdx = /^@e(\d+)$/.exec(ref);
    const zeroIdx = parsedIdx ? Number(parsedIdx[1]) - 1 : -1;

    if (
      this.domVersion === this.snapshotVersion &&
      zeroIdx >= 0 &&
      zeroIdx < this.domElements.length
    ) {
      const candidate = this.domElements[zeroIdx]!;
      if (!expectedSemantic || this.semanticKeyOf(candidate) === expectedSemantic) {
        if (cacheKey && expectedSemantic) {
          const prev = this.actionCache.get(cacheKey);
          this.actionCache.set(cacheKey, {
            semanticKey: expectedSemantic,
            cachedRef: ref,
            hits: prev?.hits ?? 0,
          });
        }
        return { index: zeroIdx, resolvedRef: ref, healed: false, usedCache };
      }
    }

    // Stale ref detected! Trigger automatic self-healing re-snapshot and relocate by semanticKey
    if (!expectedSemantic) {
      throw new Error(`Stale or unknown browser element ref '${ref}' with no semantic mapping to self-heal`);
    }

    const fresh = await this.snapshot();
    const relocated = fresh.elements.find((e) => e.semanticKey === expectedSemantic);
    if (!relocated) {
      throw new Error(
        `Self-healing re-snapshot failed: element '${expectedSemantic}' (formerly ${ref}) no longer exists on ${this.currentUrl}`,
      );
    }

    const healedIdx = Number(relocated.ref.slice(2)) - 1;
    if (cacheKey) {
      const prev = this.actionCache.get(cacheKey);
      this.actionCache.set(cacheKey, {
        semanticKey: expectedSemantic,
        cachedRef: relocated.ref,
        hits: prev?.hits ?? 0,
      });
    }

    return {
      index: healedIdx,
      resolvedRef: relocated.ref,
      healed: true,
      usedCache,
    };
  }

  async click(ref: string, opts?: { semanticHint?: string }): Promise<BrowserActionResult> {
    const res = await this.resolveElementWithSelfHealing("click", ref, opts?.semanticHint);
    const el = this.domElements[res.index]!;
    if (el.disabled) {
      throw new Error(`Element ${res.resolvedRef} (${el.name}) is disabled`);
    }
    el.onClickMutate?.();
    return {
      ok: true,
      snapshotVersionUsed: this.snapshotVersion,
      resolvedRef: res.resolvedRef,
      healedFromStaleRef: res.healed,
      usedCachedSelector: res.usedCache,
      value: el.value,
    };
  }

  async type(ref: string, text: string, opts?: { semanticHint?: string }): Promise<BrowserActionResult> {
    const res = await this.resolveElementWithSelfHealing("type", ref, opts?.semanticHint);
    const el = this.domElements[res.index]!;
    if (el.disabled) {
      throw new Error(`Element ${res.resolvedRef} (${el.name}) is disabled`);
    }
    el.value = text;
    return {
      ok: true,
      snapshotVersionUsed: this.snapshotVersion,
      resolvedRef: res.resolvedRef,
      healedFromStaleRef: res.healed,
      usedCachedSelector: res.usedCache,
      value: el.value,
    };
  }

  async read(ref: string, opts?: { semanticHint?: string }): Promise<BrowserActionResult> {
    const res = await this.resolveElementWithSelfHealing("read", ref, opts?.semanticHint);
    const el = this.domElements[res.index]!;
    return {
      ok: true,
      snapshotVersionUsed: this.snapshotVersion,
      resolvedRef: res.resolvedRef,
      healedFromStaleRef: res.healed,
      usedCachedSelector: res.usedCache,
      value: el.value ?? el.name,
    };
  }
}

// ---------------------------------------------------------------------------
// MockExecAdapter (In-Memory Sandboxed Runner Contract — Executes Nothing Real!)
// ---------------------------------------------------------------------------

export interface MockCommandBehavior {
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  simulatedDurationMs?: number;
}

/**
 * Pure in-memory `ExecPort` mock enforcing the full sandboxed runner contract:
 * 1. `cwd` jail (`path.posix.resolve` must stay inside `constraints.jailRoot`).
 * 2. Binary allowlist (`constraints.allowedBinaries`).
 * 3. No network by default (`requiresNetwork: true` blocked unless `allowNetworkByDefault` or `allowNetworkOverride`).
 * 4. Wall-clock timeout enforcement (`simulatedDurationMs > timeoutMs` -> `timedOut: true`).
 * 5. Output byte cap (`maxOutputBytes` -> truncates stdout/stderr and sets `truncated: true`).
 */
export class MockExecAdapter implements ExecPort {
  public readonly constraints: ExecPolicyConstraints;
  public readonly ownerPolicy?: OwnerPolicyStore;
  private readonly handlers = new Map<string, (req: ExecCommandRequest) => MockCommandBehavior>();

  constructor(
    constraints?: Partial<ExecPolicyConstraints>,
    options?: { ownerPolicy?: OwnerPolicyStore },
  ) {
    if (options?.ownerPolicy) {
      this.ownerPolicy = options.ownerPolicy;
    }
    this.constraints = {
      jailRoot: constraints?.jailRoot ?? "/workspace/sandbox",
      allowedBinaries: constraints?.allowedBinaries ?? ["echo", "ls", "cat", "git", "node"],
      defaultTimeoutMs: constraints?.defaultTimeoutMs ?? 5_000,
      maxOutputBytes: constraints?.maxOutputBytes ?? 4_096,
      allowNetworkByDefault: constraints?.allowNetworkByDefault ?? false,
    };
  }

  scriptCommand(binary: string, fn: (req: ExecCommandRequest) => MockCommandBehavior): void {
    this.handlers.set(binary, fn);
  }

  private isInsideJail(cwd: string, jailRoot: string): boolean {
    const root = path.posix.resolve(jailRoot);
    const resolved = path.posix.resolve(root, cwd);
    return resolved === root || resolved.startsWith(`${root}/`);
  }

  async run(req: ExecCommandRequest): Promise<ExecCommandResult> {
    const execCfg = this.ownerPolicy?.settings.toolRuntime.exec;
    const enforceCwdJail = execCfg ? execCfg.enforceCwdJail : true;
    const jailRoot = execCfg ? execCfg.jailRoot : this.constraints.jailRoot;
    const enforceBinaryAllowlist = execCfg ? execCfg.enforceBinaryAllowlist : true;
    const allowedBinaries = execCfg ? execCfg.allowedBinaries : this.constraints.allowedBinaries;
    const allowNetworkByDefault = execCfg
      ? execCfg.allowNetworkByDefault
      : this.constraints.allowNetworkByDefault;
    const enforceTimeout = execCfg ? execCfg.enforceTimeout : true;
    const defaultTimeoutMs = execCfg ? execCfg.defaultTimeoutMs : this.constraints.defaultTimeoutMs;
    const enforceMaxOutputBytes = execCfg ? execCfg.enforceMaxOutputBytes : true;
    const maxOutputBytes = execCfg ? execCfg.maxOutputBytes : this.constraints.maxOutputBytes;

    // 0. Check owner-policy per-tool / per-action / scoped block on exec.run
    if (this.ownerPolicy) {
      const evaluated = this.ownerPolicy.evaluate({
        toolName: "exec.run",
        action: `exec.binary:${req.binary}`,
        target: req.cwd ?? jailRoot,
      });
      if (evaluated.effect === "block") {
        return {
          exitCode: 126,
          stdout: "",
          stderr: `Blocked by owner policy: ${evaluated.reason}`,
          truncated: false,
          timedOut: false,
          blockedReason: "binary_not_allowed",
        };
      }
    }

    // 1. Check cwd jail (when enabled)
    const targetCwd = req.cwd ?? jailRoot;
    if (enforceCwdJail && !this.isInsideJail(targetCwd, jailRoot)) {
      return {
        exitCode: 126,
        stdout: "",
        stderr: `Blocked: cwd '${targetCwd}' escapes jailRoot '${jailRoot}'`,
        truncated: false,
        timedOut: false,
        blockedReason: "cwd_jail_violation",
      };
    }

    // 2. Check binary allowlist (when enabled)
    if (
      enforceBinaryAllowlist &&
      (req.binary.includes("/") || !allowedBinaries.includes(req.binary))
    ) {
      return {
        exitCode: 127,
        stdout: "",
        stderr: `Blocked: binary '${req.binary}' is not in allowedBinaries`,
        truncated: false,
        timedOut: false,
        blockedReason: "binary_not_allowed",
      };
    }

    // 3. Check network isolation
    const networkPermitted = allowNetworkByDefault || Boolean(req.allowNetworkOverride);
    if (req.requiresNetwork && !networkPermitted) {
      return {
        exitCode: 125,
        stdout: "",
        stderr: "Blocked: network access is disabled in sandbox by default",
        truncated: false,
        timedOut: false,
        blockedReason: "network_disabled",
      };
    }

    // 4. Simulated execution & timeout check
    const handler = this.handlers.get(req.binary);
    const behavior: MockCommandBehavior = handler
      ? handler(req)
      : { stdout: (req.args ?? []).join(" "), stderr: "", exitCode: 0, simulatedDurationMs: 5 };

    const timeoutMs = req.timeoutMs ?? defaultTimeoutMs;
    const duration = behavior.simulatedDurationMs ?? 5;
    if (enforceTimeout && duration > timeoutMs) {
      return {
        exitCode: 124,
        stdout: enforceMaxOutputBytes
          ? this.capOutput(behavior.stdout ?? "", maxOutputBytes).text
          : (behavior.stdout ?? ""),
        stderr: `Timed out after ${timeoutMs}ms`,
        truncated: false,
        timedOut: true,
      };
    }

    // 5. Enforce output byte cap (when enabled)
    const cappedOut = enforceMaxOutputBytes
      ? this.capOutput(behavior.stdout ?? "", maxOutputBytes)
      : { text: behavior.stdout ?? "", truncated: false };
    const cappedErr = enforceMaxOutputBytes
      ? this.capOutput(behavior.stderr ?? "", maxOutputBytes)
      : { text: behavior.stderr ?? "", truncated: false };

    return {
      exitCode: behavior.exitCode ?? 0,
      stdout: cappedOut.text,
      stderr: cappedErr.text,
      truncated: cappedOut.truncated || cappedErr.truncated,
      timedOut: false,
    };
  }

  private capOutput(raw: string, maxBytes: number): { text: string; truncated: boolean } {
    const buf = Buffer.from(raw, "utf8");
    if (buf.byteLength <= maxBytes) {
      return { text: raw, truncated: false };
    }
    const sliced = buf.subarray(0, maxBytes).toString("utf8");
    return { text: sliced, truncated: true };
  }
}
