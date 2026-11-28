// Copyright (c) the project owner

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeEffectiveConfidence,
  FakeMemoryExtractor,
  hasPolarityConflict,
  InMemoryBackend,
  JsonFileMemoryBackend,
  MemoryStore,
  normalizeDigits,
  normalizeKey,
  normalizeText,
  stripArabicDiacritics,
  tokenSimilarity,
} from "../src/index.js";

const T0 = new Date("2026-11-01T10:00:00.000Z");
function plusDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

describe("@open-instinct/memory-evolve", () => {
  const tempDirs: string[] = [];

  function makeTempFile(name = "memory-evolve.json"): string {
    const dir = mkdtempSync(join(tmpdir(), "mem-evolve-"));
    tempDirs.push(dir);
    return join(dir, name);
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // --- Group 1: Arabic & Digit Normalization (7 tests) ---

  it("1. strips Arabic tashkeel (diacritics) and tatweel cleanly", () => {
    const raw = "مُحَمَّدٌ يُحِبُّ القَهْوَةَ السَّـادَةَ";
    expect(stripArabicDiacritics(raw)).toBe("محمد يحب القهوة السادة");
    expect(normalizeText(raw)).toBe("محمد يحب القهوه الساده");
  });

  it("2. normalizes all Alef variants (أ إ آ ٱ) to bare Alef (ا)", () => {
    const variants = "أحمد إبراهيم آدم ٱستقبال";
    expect(normalizeText(variants)).toBe("احمد ابراهيم ادم استقبال");
  });

  it("3. normalizes Yaa, Alef Maqsura, and hamza-on-yaa variants (ى ئ ی ے -> ي)", () => {
    const variants = "مصطفى سلمى رائد يحيى چايے";
    const norm = normalizeText(variants);
    expect(norm).toContain("مصطفي");
    expect(norm).toContain("سلمي");
    expect(norm).toContain("رايد");
    expect(norm).toContain("يحيي");
  });

  it("4. converts Arabic-Indic (٠-٩) and Eastern Arabic (۰-۹) digits to ASCII 0-9", () => {
    expect(normalizeDigits("الساعة ٠٧:٣٠ صباحاً - رحلة رقم ١٢٤٥٩")).toBe(
      "الساعة 07:30 صباحاً - رحلة رقم 12459",
    );
    expect(normalizeDigits("کد ۰۹۱۲۳۴۵۶۷۸")).toBe("کد 0912345678");
    expect(normalizeText("موعد الساعة ٠٨:١٥")).toBe("موعد الساعه 08 15");
  });

  it("5. matches Arabic tokens across definite article 'ال' and Teh Marbuta", () => {
    const sim = tokenSimilarity("يحب القهوة التركية", "يحب قهوه تركيه");
    expect(sim).toBe(1);
  });

  it("6. detects negation polarity conflicts in both Arabic (Egyptian/MSA) and English", () => {
    expect(hasPolarityConflict("بحب القهوة باللبن", "مش بحب القهوة باللبن")).toBe(true);
    expect(hasPolarityConflict("أشرب الشاي بالسكر", "أشرب الشاي بدون سكر")).toBe(true);
    expect(hasPolarityConflict("likes window seats", "never likes window seats")).toBe(true);
    expect(hasPolarityConflict("بحب الشاي الأخضر", "أفضل الشاي الأخضر")).toBe(false);
  });

  it("7. normalizes bilingual topic keys deterministically", () => {
    expect(normalizeKey("  المَقْعَدُ المُفَضَّل! ")).toBe("المقعد_المفضل");
    expect(normalizeKey("Flight Seat-Preference #١")).toBe("flight_seat_preference_1");
  });

  // --- Group 2: Deduplication & Confidence Reinforcement (6 tests) ---

  it("8. creates a new fact with default source-weighted confidence", () => {
    const store = new MemoryStore({ now: () => T0 });
    const res = store.add({
      category: "preference",
      key: "seat",
      value: "Prefers window seats on flights",
      source: "conversation_inferred",
    });
    expect(res.action).toBe("created");
    expect(res.fact.confidence).toBeCloseTo(0.65, 5);
    expect(res.fact.status).toBe("active");
  });

  it("9. deduplicates identical facts and reinforces confidence instead of creating duplicates", () => {
    const store = new MemoryStore({ now: () => T0 });
    const first = store.add({
      category: "preference",
      key: "coffee",
      value: "Likes black coffee in the morning",
      source: "conversation_inferred",
    });
    const second = store.add({
      category: "preference",
      key: "coffee",
      value: "likes black coffee in the morning!",
      source: "conversation_inferred",
      tags: ["morning", "drink"],
    });

    expect(second.action).toBe("reinforced");
    expect(second.fact.id).toBe(first.fact.id);
    expect(second.fact.confidence).toBeGreaterThan(first.fact.confidence);
    expect(second.fact.tags).toEqual(["morning", "drink"]);
    expect(store.listAll(false)).toHaveLength(1);
  });

  it("10. deduplicates Arabic facts written with different tashkeel, alef/yaa, and digits", () => {
    const store = new MemoryStore({ now: () => T0 });
    const first = store.add({
      category: "routine",
      key: "إفطار",
      value: "يَشْرَبُ القَهْوَةَ السَّاعَةَ ٨ صَبَاحًا مع مصطفى",
      source: "conversation_inferred",
    });
    const second = store.add({
      category: "routine",
      key: "افطار",
      value: "يشرب قهوه الساعه 8 صباحا مع مصطفي",
      source: "owner_explicit",
    });

    expect(second.action).toBe("reinforced");
    expect(second.fact.id).toBe(first.fact.id);
    // Upgraded authority from conversation_inferred -> owner_explicit
    expect(second.fact.source).toBe("owner_explicit");
    expect(second.fact.confidence).toBeGreaterThan(0.9);
    expect(store.listAll(false)).toHaveLength(1);
  });

  it("11. does NOT deduplicate statements that have opposing negation polarity", () => {
    const store = new MemoryStore({ now: () => T0 });
    const a = store.add({
      category: "preference",
      key: "sugar_tea",
      value: "بحب الشاي بالسكر",
      source: "conversation_inferred",
    });
    const b = store.add({
      category: "preference",
      key: "sugar_tea",
      value: "مش بحب الشاي بالسكر",
      source: "conversation_inferred",
    });

    expect(b.action).toBe("created");
    expect(b.fact.id).not.toBe(a.fact.id);
    expect(store.listAll(false)).toHaveLength(2);
  });

  it("12. keeps facts separate across different subjects (owner vs contact:SyntheticName005)", () => {
    const store = new MemoryStore({ now: () => T0 });
    store.add({
      subject: "owner",
      category: "preference",
      key: "diet",
      value: "Vegetarian",
    });
    store.add({
      subject: "contact:syntheticname005",
      category: "preference",
      key: "diet",
      value: "Vegetarian",
    });

    expect(store.listAll(false)).toHaveLength(2);
    expect(store.query({ subject: "owner" })).toHaveLength(1);
    expect(store.query({ subject: "contact:syntheticname005" })).toHaveLength(1);
  });

  it("13. rejects empty keys or empty values with clear errors", () => {
    const store = new MemoryStore();
    expect(() => store.add({ key: "   ", value: "valid" })).toThrow(/key/i);
    expect(() => store.add({ key: "valid", value: "  ،؟! " })).toThrow(/value/i);
  });

  // --- Group 3: User Correction Precedence (5 tests) ---

  it("14. user correction supersedes conflicting active facts on the same key with confidence 1.0", () => {
    const store = new MemoryStore({ now: () => T0 });
    const oldFact = store.add({
      category: "preference",
      key: "seat_preference",
      value: "Likes aisle seats",
      source: "owner_explicit",
    });

    const corr = store.correct({
      category: "preference",
      key: "seat_preference",
      newValue: "Actually I always prefer window seats",
      now: plusDays(T0, 1),
    });

    expect(corr.supersededIds).toEqual([oldFact.fact.id]);
    expect(corr.fact.confidence).toBe(1.0);
    expect(corr.fact.source).toBe("user_correction");
    expect(corr.fact.lockedByCorrection).toBe(true);

    const oldReloaded = store.get(oldFact.fact.id)!;
    expect(oldReloaded.status).toBe("superseded");
    expect(oldReloaded.supersededById).toBe(corr.fact.id);

    const active = store.query({ text: "seats" });
    expect(active).toHaveLength(1);
    expect(active[0]!.fact.id).toBe(corr.fact.id);
  });

  it("15. locked user corrections block later conflicting conversation inferences or explicit adds", () => {
    const store = new MemoryStore({ now: () => T0 });
    const corr = store.correct({
      category: "preference",
      key: "المشروب_المفضل",
      newValue: "شاي بالنعناع بدون سكر",
    });

    const laterInference = store.add({
      category: "preference",
      key: "المشروب المفضل",
      value: "قهوة فرنساوي باللبن",
      source: "conversation_inferred",
      now: plusDays(T0, 5),
    });

    expect(laterInference.action).toBe("ignored_locked");
    expect(laterInference.fact.id).toBe(corr.fact.id);
    expect(laterInference.fact.value).toBe("شاي بالنعناع بدون سكر");
    expect(store.listAll(false)).toHaveLength(1);
  });

  it("16. a newer explicit user correction CAN supersede an older user correction", () => {
    const store = new MemoryStore({ now: () => T0 });
    const c1 = store.correct({
      category: "profile",
      key: "home_city",
      newValue: "يعيش في الإسكندرية",
      now: T0,
    });
    const c2 = store.correct({
      category: "profile",
      key: "home_city",
      newValue: "انتقل إلى الجيزة",
      now: plusDays(T0, 30),
    });

    expect(c2.supersededIds).toContain(c1.fact.id);
    expect(store.get(c1.fact.id)?.status).toBe("superseded");
    expect(store.listAll(false)).toHaveLength(1);
    expect(store.listAll(false)[0]!.value).toBe("انتقل إلى الجيزة");
  });

  it("17. correct() by targetId supersedes that specific fact and inherits its key/tags", () => {
    const store = new MemoryStore({ now: () => T0 });
    const orig = store.add({
      category: "constraint",
      key: "allergy",
      value: "Mild peanut sensitivity",
      tags: ["health", "dining"],
    });

    const corr = store.correct({
      targetId: orig.fact.id,
      newValue: "Severe tree-nut and peanut allergy",
      tags: ["urgent"],
    });

    expect(corr.fact.normalizedKey).toBe("allergy");
    expect(corr.fact.category).toBe("constraint");
    expect(corr.fact.tags).toEqual(["health", "dining", "urgent"]);
    expect(store.get(orig.fact.id)?.status).toBe("superseded");
  });

  it("18. user corrections never decay even after years pass", () => {
    const store = new MemoryStore({ now: () => T0 });
    const corr = store.correct({
      category: "preference",
      key: "airline",
      newValue: "يفضل مصر للطيران في الرحلات المباشرة",
    });

    const twoYearsLater = plusDays(T0, 730);
    const report = store.decay({ now: twoYearsLater });
    expect(report.archivedIds).toHaveLength(0);
    expect(store.get(corr.fact.id)?.confidence).toBe(1.0);
    expect(store.get(corr.fact.id)?.status).toBe("active");
  });

  // --- Group 4: Time Decay, Access Stretch & Archival (4 tests) ---

  it("19. decays unlocked facts exponentially by halfLifeDays", () => {
    const store = new MemoryStore({ now: () => T0 });
    const added = store.add({
      category: "fact",
      key: "temp_note",
      value: "Looking at laptops this month",
      confidence: 0.8,
      halfLifeDays: 30,
    });

    const effAt30Days = computeEffectiveConfidence(
      added.fact,
      plusDays(T0, 30),
    );
    expect(effAt30Days).toBeCloseTo(0.4, 4);

    const effAt60Days = computeEffectiveConfidence(
      added.fact,
      plusDays(T0, 60),
    );
    expect(effAt60Days).toBeCloseTo(0.2, 4);
  });

  it("20. frequent accesses stretch effective half-life so recalled facts decay slower", () => {
    const store = new MemoryStore({ now: () => T0 });
    const untouched = store.add({
      category: "preference",
      key: "hotel_floor",
      value: "Likes high floors",
      confidence: 0.8,
      halfLifeDays: 30,
    });
    const frequentlyUsed = store.add({
      category: "preference",
      key: "pillow_type",
      value: "Likes firm pillows",
      confidence: 0.8,
      halfLifeDays: 30,
    });

    // Touch `pillow_type` 10 times at T0
    for (let i = 0; i < 10; i++) {
      store.query({ text: "firm pillows", touch: true, now: T0 });
    }

    const updatedFrequent = store.get(frequentlyUsed.fact.id)!;
    expect(updatedFrequent.accessCount).toBe(10);

    const after45Days = plusDays(T0, 45);
    const confUntouched = computeEffectiveConfidence(untouched.fact, after45Days);
    const confFrequent = computeEffectiveConfidence(updatedFrequent, after45Days);

    expect(confFrequent).toBeGreaterThan(confUntouched + 0.12);
  });

  it("21. decay() archives low-confidence stale facts and is idempotent at the same timestamp", () => {
    const store = new MemoryStore({ now: () => T0 });
    const ephemeral = store.add({
      category: "fact",
      key: "parking_spot",
      value: "Parked on level B2",
      confidence: 0.5,
      halfLifeDays: 10,
    });

    const day35 = plusDays(T0, 35); // 0.5 * 2^(-3.5) ≈ 0.044 < 0.15
    const r1 = store.decay({ now: day35, archiveBelowConfidence: 0.15 });
    expect(r1.archivedIds).toEqual([ephemeral.fact.id]);
    expect(store.get(ephemeral.fact.id)?.status).toBe("archived");

    // Archived facts are hidden from normal query unless includeArchived: true
    expect(store.query({ text: "Parked", now: day35 })).toHaveLength(0);
    expect(store.query({ text: "Parked", includeArchived: true, now: day35 })).toHaveLength(1);

    // Calling decay again at the exact same timestamp does not re-decay remaining facts
    const durable = store.add({
      category: "profile",
      key: "profession",
      value: "Software architect",
      confidence: 0.9,
      halfLifeDays: 365,
      now: day35,
    });
    store.decay({ now: day35 });
    expect(store.get(durable.fact.id)?.confidence).toBeCloseTo(0.9, 5);
  });

  // --- Group 5: Merge, Query Ranking & Digest (4 tests) ---

  it("22. merge() consolidates near-duplicate active facts and preserves highest-authority winner", () => {
    // Use high initial dedupe threshold so two slightly phrased facts enter separately, then merge()
    const store = new MemoryStore({
      now: () => T0,
      dedupeSimilarityThreshold: 0.99,
    });

    const f1 = store.add({
      category: "preference",
      key: "قهوة_الصباح",
      value: "يحب شرب القهوة التركي السادة كل صباح",
      source: "conversation_inferred",
      confidence: 0.6,
      tags: ["قهوة"],
    });
    const f2 = store.add({
      category: "preference",
      key: "قهوة_الصباح",
      value: "يحب شرب قهوه تركي ساده في كل صباح",
      source: "owner_explicit",
      confidence: 0.88,
      tags: ["صباح"],
    });

    expect(store.listAll(false)).toHaveLength(2);

    const mergeRes = store.merge({ similarityThreshold: 0.75, now: plusDays(T0, 1) });
    expect(mergeRes.mergedGroups).toBe(1);
    expect(mergeRes.survivingIds).toEqual([f2.fact.id]);
    expect(mergeRes.supersededIds).toEqual([f1.fact.id]);

    const survivor = store.get(f2.fact.id)!;
    expect(survivor.source).toBe("owner_explicit");
    expect(survivor.confidence).toBeGreaterThan(0.88);
    expect(survivor.tags).toEqual(["صباح", "قهوة"]);
    expect(survivor.supersedesIds).toContain(f1.fact.id);
  });

  it("23. query() finds Arabic facts regardless of diacritics or numeral script in query text", () => {
    const store = new MemoryStore({ now: () => T0 });
    store.add({
      category: "routine",
      key: "gym_time",
      value: "يتمرن في الجيم الساعة ١٩:٠٠ أيام الأحد والثلاثاء",
      source: "owner_explicit",
    });
    store.add({
      category: "profile",
      key: "office_address",
      value: "مكتب العمل في الدقي شارع التحرير رقم ٤٥",
      source: "owner_explicit",
    });

    // Query with ASCII digits "19" and un-hamzated "الاحد"
    const gymHits = store.query({ text: "الاحد 19" });
    expect(gymHits).toHaveLength(1);
    expect(gymHits[0]!.fact.key).toBe("gym_time");

    // Query with tashkeel and ASCII "45"
    const officeHits = store.query({ text: "الدُّقِّي 45" });
    expect(officeHits).toHaveLength(1);
    expect(officeHits[0]!.fact.key).toBe("office_address");
  });

  it("24. renderMarkdownDigest() separates ## Preferences from other categories for tier safety", () => {
    const store = new MemoryStore({ now: () => T0 });
    store.add({
      category: "preference",
      key: "cuisine",
      value: "يفضل الأكل المشوي والسمك",
      source: "owner_explicit",
    });
    store.add({
      category: "profile",
      key: "passport_note",
      value: "ينتهي جواز السفر في ٢٠٢٩",
      source: "owner_explicit",
    });

    const md = store.renderMarkdownDigest();
    expect(md).toContain("## Preferences\n- يفضل الأكل المشوي والسمك");
    expect(md).toContain("## Facts\n- [profile] ينتهي جواز السفر في ٢٠٢٩");
  });

  // --- Group 6: Fake-Model Conversation Learning & JSON Persistence (4 tests) ---

  it("25. learnFromConversation() extracts facts and corrections through FakeMemoryExtractor without network", async () => {
    const store = new MemoryStore({ now: () => T0 });
    store.add({
      category: "preference",
      key: "meeting_time",
      value: "يفضل الاجتماعات الساعة ٩ الصبح",
      source: "conversation_inferred",
    });

    const fakeExtractor = new FakeMemoryExtractor([
      {
        match: "لا خلي الاجتماعات بعد الظهر",
        candidates: [
          {
            kind: "correction",
            category: "preference",
            key: "meeting_time",
            value: "يفضل الاجتماعات بعد الساعة ٢ الظهر",
            tags: ["عمل", "مواعيد"],
          },
          {
            kind: "fact",
            category: "profile",
            key: "timezone",
            value: "التوقيت المحلي القاهرة Africa/Cairo",
            confidence: 0.9,
          },
        ],
      },
    ]);

    const turns = [
      {
        role: "owner" as const,
        text: "لا خلي الاجتماعات بعد الظهر دايماً، أنا في توقيت القاهرة",
      },
      {
        role: "assistant" as const,
        text: "تمام يا فندم، سجلت إن الاجتماعات تكون بعد ٢ الظهر بتوقيت القاهرة.",
      },
    ];

    const report = await store.learnFromConversation(turns, fakeExtractor, plusDays(T0, 2));
    expect(fakeExtractor.calls).toHaveLength(1);
    expect(report.extractedCount).toBe(2);
    expect(report.correctedIds).toHaveLength(1);
    expect(report.createdIds).toHaveLength(1);

    const meetingResults = store.query({ text: "الاجتماعات" });
    expect(meetingResults).toHaveLength(1);
    expect(meetingResults[0]!.fact.value).toBe("يفضل الاجتماعات بعد الساعة ٢ الظهر");
    expect(meetingResults[0]!.fact.lockedByCorrection).toBe(true);
  });

  it("26. learnFromConversation() respects locked corrections when extractor emits stale inference", async () => {
    const store = new MemoryStore({ now: () => T0 });
    store.correct({
      category: "preference",
      key: "tea_sugar",
      newValue: "يشرب الشاي سادة بدون سكر",
    });

    const fakeExtractor = FakeMemoryExtractor.fixed([
      {
        kind: "fact",
        category: "preference",
        key: "tea_sugar",
        value: "يشرب الشاي بمعلقتين سكر",
        confidence: 0.7,
      },
    ]);

    const report = await store.learnFromConversation(
      [{ role: "owner", text: "هاتلي شاي لو سمحت" }],
      fakeExtractor,
      plusDays(T0, 1),
    );

    expect(report.ignoredLockedCount).toBe(1);
    expect(report.createdIds).toHaveLength(0);
    expect(store.query({ text: "الشاي" })[0]!.fact.value).toBe("يشرب الشاي سادة بدون سكر");
  });

  it("27. persists and reloads full store state (active, superseded, archived, locks, tags) via JsonFileMemoryBackend", () => {
    const filePath = makeTempFile("roundtrip-memory.json");
    const backend1 = new JsonFileMemoryBackend(filePath);
    const store1 = new MemoryStore({ backend: backend1, now: () => T0 });

    const initial = store1.add({
      category: "preference",
      key: "airline_seat",
      value: "Aisle seat",
      tags: ["travel"],
    });
    const corrected = store1.correct({
      targetId: initial.fact.id,
      newValue: "Window seat (مقعد شباك)",
      tags: ["confirmed"],
      now: plusDays(T0, 1),
    });
    const stale = store1.add({
      category: "fact",
      key: "gate_number",
      value: "Gate ٢٤",
      confidence: 0.3,
      halfLifeDays: 5,
      now: T0,
    });
    store1.decay({ now: plusDays(T0, 20), archiveBelowConfidence: 0.15 });

    // Verify JSON file exists on disk and is valid versioned JSON
    const rawJson = JSON.parse(readFileSync(filePath, "utf8")) as { version: number; facts: unknown[] };
    expect(rawJson.version).toBe(1);
    expect(rawJson.facts).toHaveLength(3);

    // Reload into a brand-new MemoryStore instance
    const backend2 = new JsonFileMemoryBackend(filePath);
    const store2 = new MemoryStore({ backend: backend2, now: () => plusDays(T0, 20) });

    expect(store2.get(initial.fact.id)?.status).toBe("superseded");
    expect(store2.get(stale.fact.id)?.status).toBe("archived");

    const loadedCorr = store2.get(corrected.fact.id)!;
    expect(loadedCorr.status).toBe("active");
    expect(loadedCorr.lockedByCorrection).toBe(true);
    expect(loadedCorr.confidence).toBe(1.0);
    expect(loadedCorr.tags).toEqual(["travel", "confirmed"]);
    expect(loadedCorr.supersedesIds).toEqual([initial.fact.id]);

    const activeHits = store2.query({ text: "شباك" });
    expect(activeHits).toHaveLength(1);
    expect(activeHits[0]!.fact.id).toBe(corrected.fact.id);
  });

  it("28. InMemoryBackend isolates snapshots cleanly against external object mutation", () => {
    const backend = new InMemoryBackend();
    const store = new MemoryStore({ backend, now: () => T0 });
    const { fact } = store.add({
      category: "profile",
      key: "name",
      value: "أحمد محمود",
      tags: ["owner"],
    });

    fact.tags.push("mutated_outside");
    const reloaded = new MemoryStore({ backend, now: () => T0 });
    expect(reloaded.get(fact.id)?.tags).toEqual(["owner"]);
  });
});
