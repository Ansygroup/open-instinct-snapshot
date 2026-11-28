// Copyright (c) the project owner

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  clipExcerpt,
  detectHighImpact,
  FakeMemoryExtractor,
  JsonFileMemoryBackend,
  MAX_EXCERPT_CHARS,
  MemoryStore,
} from "../src/index.js";

const T0 = new Date("2026-11-01T10:00:00.000Z");
function plusDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

describe("why-trace explain(factId) & re-verify scheduling", () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  // --- Why-Trace Provenance & explain() (7 tests) ---

  it("1. stores provenance (conversationId, speaker, timestamp, and <=200-char excerpt) on every fact", () => {
    const store = new MemoryStore({ now: () => T0 });
    const longMessage = "أحب السفر على مقعد الشباك دايماً ".repeat(15); // > 450 chars
    expect(longMessage.length).toBeGreaterThan(200);

    const res = store.add({
      category: "preference",
      key: "seat",
      value: "يفضل مقعد الشباك",
      provenance: {
        conversationId: "imessage:conv-42",
        excerpt: longMessage,
        speaker: "owner",
        timestamp: T0.toISOString(),
      },
    });

    expect(res.fact.provenance.conversationId).toBe("imessage:conv-42");
    expect(res.fact.provenance.speaker).toBe("owner");
    expect(res.fact.provenance.timestamp).toBe(T0.toISOString());
    expect(res.fact.provenance.excerpt!.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARS);
    expect(res.fact.provenance.excerpt!.endsWith("…")).toBe(true);
    expect(clipExcerpt("  short   text  ")).toBe("short text");
  });

  it("2. explain(factId) returns found=false cleanly for unknown IDs", () => {
    const store = new MemoryStore({ now: () => T0 });
    const exp = store.explain("mem_nonexistent");
    expect(exp.found).toBe(false);
    expect(exp.chain).toHaveLength(0);
    expect(exp.summary).toContain("not found");
  });

  it("3. explain(factId) tracks confidence reinforcement changes across multiple conversations", () => {
    const store = new MemoryStore({ now: () => T0 });
    const f1 = store.add({
      category: "preference",
      key: "coffee",
      value: "يشرب القهوة سادة",
      source: "conversation_inferred",
      provenance: {
        conversationId: "imessage:c1",
        excerpt: "اعملي حسابي في قهوة سادة",
        speaker: "owner",
      },
      now: T0,
    });

    store.add({
      category: "preference",
      key: "coffee",
      value: "يشرب القهوه ساده",
      source: "owner_explicit",
      provenance: {
        conversationId: "whatsapp:c2",
        excerpt: "زي ما قولتلك أنا بشرب القهوة سادة",
        speaker: "owner",
      },
      now: plusDays(T0, 3),
    });

    const exp = store.explain(f1.fact.id, plusDays(T0, 3));
    expect(exp.found).toBe(true);
    expect(exp.chain).toHaveLength(1);
    expect(exp.chain[0]!.events.map((e) => e.action)).toEqual(["created", "reinforced"]);
    expect(exp.summary).toContain("imessage:c1");
    expect(exp.summary).toContain("whatsapp:c2");
    expect(exp.summary).toContain("confidence 0.65");
    expect(exp.summary).toContain("->");
  });

  it("4. explain(factId) builds a complete multi-hop chain across user corrections (both from new ID and superseded ID)", () => {
    const store = new MemoryStore({ now: () => T0 });
    const v1 = store.add({
      category: "profile",
      key: "home_address",
      value: "شارع التحرير، الدقي",
      provenance: { conversationId: "imessage:t1", excerpt: "بيتي في شارع التحرير بالدقي", speaker: "owner" },
      now: T0,
    });

    const v2 = store.correct({
      targetId: v1.fact.id,
      newValue: "شارع التسعين، التجمع الخامس",
      provenance: { conversationId: "imessage:t2", excerpt: "لا أنا عزلت التجمع شارع التسعين", speaker: "owner" },
      now: plusDays(T0, 10),
    });

    const v3 = store.correct({
      targetId: v2.fact.id,
      newValue: "الشيخ زايد، الحي الرابع",
      provenance: { conversationId: "imessage:t3", excerpt: "تحديث جديد: نقلت الشيخ زايد الحي الرابع", speaker: "owner" },
      now: plusDays(T0, 25),
    });

    // Explaining v3 walks back through v1 -> v2 -> v3
    const expNewest = store.explain(v3.fact.id, plusDays(T0, 25));
    expect(expNewest.chain.map((c) => c.factId)).toEqual([v1.fact.id, v2.fact.id, v3.fact.id]);
    expect(expNewest.summary).toContain("بيتي في شارع التحرير بالدقي");
    expect(expNewest.summary).toContain("لا أنا عزلت التجمع شارع التسعين");
    expect(expNewest.summary).toContain("تحديث جديد: نقلت الشيخ زايد الحي الرابع");
    expect(expNewest.summary).toContain("superseded_by_correction");
    expect(expNewest.summary).toContain("corrected_previous");

    // Explaining the old superseded v1 ALSO follows forward links up to v3!
    const expOldest = store.explain(v1.fact.id, plusDays(T0, 25));
    expect(expOldest.chain.map((c) => c.factId)).toEqual([v1.fact.id, v2.fact.id, v3.fact.id]);
  });

  it("5. explain(factId) records decay and merge events in the why-trace timeline", () => {
    const store = new MemoryStore({ now: () => T0, dedupeSimilarityThreshold: 0.99 });
    const a = store.add({
      category: "routine",
      key: "walk",
      value: "يمشي نصف ساعة كل يوم في الصباح",
      confidence: 0.7,
      halfLifeDays: 30,
      now: T0,
    });
    const b = store.add({
      category: "routine",
      key: "walk",
      value: "يمشي نصف ساعه يوميا في الصباح",
      source: "owner_explicit",
      confidence: 0.9,
      halfLifeDays: 30,
      now: T0,
    });

    store.decay({ now: plusDays(T0, 15) });
    const merged = store.merge({ similarityThreshold: 0.6, now: plusDays(T0, 16) });
    expect(merged.survivingIds).toEqual([b.fact.id]);

    const exp = store.explain(b.fact.id, plusDays(T0, 16));
    const allActions = exp.chain.flatMap((c) => c.events.map((e) => e.action));
    expect(allActions).toContain("decayed");
    expect(allActions).toContain("merged_into");
    expect(allActions).toContain("merged_from");
  });

  it("6. learnFromConversation() populates conversationId, speaker, and clipped owner excerpt automatically", async () => {
    const store = new MemoryStore({ now: () => T0 });
    const extractor = FakeMemoryExtractor.fixed([
      {
        kind: "fact",
        category: "constraint",
        key: "allergy_shellfish",
        value: "حساسية من الجمبري والقشريات",
      },
    ]);

    const report = await store.learnFromConversation(
      [
        {
          role: "owner",
          text: "خلي بالك أنا عندي حساسية شديدة من الجمبري وأي قشريات بحرية",
          timestamp: T0.toISOString(),
        },
      ],
      extractor,
      { conversationId: "whatsapp:owner-99", speaker: "owner" },
    );

    const id = report.createdIds[0]!;
    const exp = store.explain(id);
    expect(exp.fact?.provenance.conversationId).toBe("whatsapp:owner-99");
    expect(exp.fact?.provenance.speaker).toBe("owner");
    expect(exp.fact?.provenance.excerpt).toContain("حساسية شديدة من الجمبري");
  });

  // --- High-Impact Auto-Detection & Re-verify Scheduling (7 tests) ---

  it("7. auto-detects high-impact facts in Arabic & English (addresses, allergies, bank accounts, spend limits)", () => {
    expect(detectHighImpact("profile", "home_address", "12 Nile St, Giza")).toBe(true);
    expect(detectHighImpact("profile", "سكن", "عنوان البيت في المهندسين شارع جامعة الدول")).toBe(true);
    expect(detectHighImpact("constraint", "food", "عنده حساسية من الفول السوداني")).toBe(true);
    expect(detectHighImpact("profile", "bank_iban", "حساب البنك الأهلي المصري")).toBe(true);
    expect(detectHighImpact("preference", "spend_cap", "سقف المصاريف اليومي ٢٠٠ دولار")).toBe(true);
    expect(detectHighImpact("preference", "daily_limit", "Maximum budget is $150")).toBe(true);

    // Non-high-impact ordinary preference
    expect(detectHighImpact("preference", "favorite_color", "يحب اللون الأزرق")).toBe(false);
  });

  it("8. flags high-impact facts with needsReverify=true once older than reverifyAfterDays (even if locked by correction!)", () => {
    const store = new MemoryStore({ now: () => T0, reverifyAfterDays: 60 });

    const allergy = store.correct({
      category: "constraint",
      key: "allergy",
      newValue: "حساسية من البنسلين",
      now: T0,
    });
    const color = store.add({
      category: "preference",
      key: "color",
      value: "يفضل اللون الأخضر",
      now: T0,
    });

    expect(store.get(allergy.fact.id, plusDays(T0, 30))?.needsReverify).toBe(false);

    // At day 61, high-impact allergy needs re-verification, while low-impact color does NOT
    expect(store.get(allergy.fact.id, plusDays(T0, 61))?.needsReverify).toBe(true);
    expect(store.get(color.fact.id, plusDays(T0, 61))?.needsReverify).toBe(false);
  });

  it("9. decay() persists needsReverify and returns reverifyFlaggedIds once per threshold crossing", () => {
    const store = new MemoryStore({ now: () => T0, reverifyAfterDays: 45 });
    const addr = store.add({
      category: "profile",
      key: "عنوان_المنزل",
      value: "١٥ شارع مصدق، الدقي، الجيزة",
      source: "owner_explicit",
      now: T0,
    });

    const reportDay50 = store.decay({ now: plusDays(T0, 50) });
    expect(reportDay50.reverifyFlaggedIds).toEqual([addr.fact.id]);

    // Second decay call does not re-emit already flagged ID
    const reportDay51 = store.decay({ now: plusDays(T0, 51) });
    expect(reportDay51.reverifyFlaggedIds).toHaveLength(0);
  });

  it("10. renderMarkdownDigest() lists stale high-impact facts under '## Needs Re-verification (Ask Owner Once)'", () => {
    const store = new MemoryStore({ now: () => T0, reverifyAfterDays: 30 });
    const account = store.add({
      category: "profile",
      key: "primary_account",
      value: "حساب بنك CIB ينتهي بـ ٤٤١٢",
      source: "owner_explicit",
      now: T0,
    });

    // Fresh at T0: no re-verify section
    expect(store.renderMarkdownDigest({ now: T0 })).not.toContain("Needs Re-verification");

    // Stale at T0 + 35 days: listed in digest with fact ID and last-verified date so assistant can ask once
    const staleDigest = store.renderMarkdownDigest({ now: plusDays(T0, 35) });
    expect(staleDigest).toContain("## Needs Re-verification (Ask Owner Once)");
    expect(staleDigest).toContain(account.fact.id);
    expect(staleDigest).toContain("حساب بنك CIB ينتهي بـ ٤٤١٢");
    expect(staleDigest).toContain("2026-11-01");
  });

  it("11. query({ onlyNeedsReverify: true }) returns only active facts needing re-verification", () => {
    const store = new MemoryStore({ now: () => T0, reverifyAfterDays: 30 });
    const limitFact = store.add({
      category: "constraint",
      key: "money_limit",
      value: "Keep hotel spend under $250/night",
      source: "owner_explicit",
      now: T0,
    });
    store.add({
      category: "preference",
      key: "music",
      value: "Likes classical oud music",
      source: "owner_explicit",
      now: T0,
    });

    const hits = store.query({ onlyNeedsReverify: true, now: plusDays(T0, 40) });
    expect(hits).toHaveLength(1);
    expect(hits[0]!.fact.id).toBe(limitFact.fact.id);
  });

  it("12. markReverified() clears needsReverify, updates lastVerifiedAt, and appends a reverified why-trace event", () => {
    const store = new MemoryStore({ now: () => T0, reverifyAfterDays: 30 });
    const addr = store.add({
      category: "profile",
      key: "delivery_address",
      value: "٢٢ شارع المرغني، مصر الجديدة",
      source: "conversation_inferred",
      now: T0,
    });

    const day40 = plusDays(T0, 40);
    expect(store.get(addr.fact.id, day40)?.needsReverify).toBe(true);

    const verified = store.markReverified(addr.fact.id, {
      now: day40,
      provenance: {
        conversationId: "imessage:reverify-1",
        excerpt: "أيوة لسه نفس العنوان في مصر الجديدة",
        speaker: "owner",
      },
    })!;

    expect(verified.needsReverify).toBe(false);
    expect(verified.lastVerifiedAt).toBe(day40.toISOString());
    expect(store.renderMarkdownDigest({ now: plusDays(day40, 5) })).not.toContain("Needs Re-verification");

    const exp = store.explain(addr.fact.id, plusDays(day40, 5));
    expect(exp.summary).toContain("reverified");
    expect(exp.summary).toContain("أيوة لسه نفس العنوان في مصر الجديدة");
  });

  it("13. persists why-trace history and re-verify metadata across JsonFileMemoryBackend reloads", () => {
    const dir = mkdtempSync(join(tmpdir(), "why-trace-"));
    tempDirs.push(dir);
    const file = join(dir, "memory.json");

    const store1 = new MemoryStore({
      backend: new JsonFileMemoryBackend(file),
      now: () => T0,
      reverifyAfterDays: 30,
    });
    const f = store1.add({
      category: "constraint",
      key: "drug_allergy",
      value: "Allergic to sulfa antibiotics",
      provenance: { conversationId: "chat:1", excerpt: "I am allergic to sulfa antibiotics", speaker: "owner" },
    });
    store1.decay({ now: plusDays(T0, 35) });

    const store2 = new MemoryStore({
      backend: new JsonFileMemoryBackend(file),
      now: () => plusDays(T0, 35),
      reverifyAfterDays: 30,
    });
    const exp = store2.explain(f.fact.id);
    expect(exp.found).toBe(true);
    expect(exp.fact?.highImpact).toBe(true);
    expect(exp.fact?.needsReverify).toBe(true);
    expect(exp.summary).toContain("I am allergic to sulfa antibiotics");
    expect(exp.summary).toContain("NEEDS_REVERIFY");
  });
});
