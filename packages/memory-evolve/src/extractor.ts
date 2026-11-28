// Copyright (c) the project owner

import { normalizeText } from "./arabic.js";
import type { ConversationTurn, ExtractedCandidate, MemoryExtractor } from "./types.js";

export type FakeExtractorRule =
  | {
      /** Substring or regex matched against normalized or raw owner turn text. */
      match: string | RegExp;
      candidates: ExtractedCandidate[];
    }
  | ((turns: readonly ConversationTurn[]) => ExtractedCandidate[]);

/**
 * Deterministic fake model extractor for unit tests—zero network calls.
 * Can be configured with scripted candidates, pattern rules, or a custom callback,
 * and also records every `extract()` invocation for test assertions.
 */
export class FakeMemoryExtractor implements MemoryExtractor {
  public readonly calls: Array<readonly ConversationTurn[]> = [];
  private readonly rules: FakeExtractorRule[];

  constructor(rules: FakeExtractorRule[] = []) {
    this.rules = rules;
  }

  static fixed(candidates: ExtractedCandidate[]): FakeMemoryExtractor {
    return new FakeMemoryExtractor([() => candidates]);
  }

  extract(turns: readonly ConversationTurn[]): ExtractedCandidate[] {
    this.calls.push(turns.map((t) => ({ ...t })));
    const ownerTurns = turns.filter((t) => t.role === "owner");
    if (ownerTurns.length === 0) return [];

    const out: ExtractedCandidate[] = [];
    for (const rule of this.rules) {
      if (typeof rule === "function") {
        out.push(...rule(turns));
        continue;
      }
      const matched = ownerTurns.some((turn) => {
        if (typeof rule.match === "string") {
          const needle = normalizeText(rule.match);
          return normalizeText(turn.text).includes(needle);
        }
        return rule.match.test(turn.text) || rule.match.test(normalizeText(turn.text));
      });
      if (matched) {
        out.push(...rule.candidates);
      }
    }
    return out;
  }
}
