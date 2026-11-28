import { expect, it } from "vitest";
import { ContentHashArtifactStore, shadowModel, type ShadowReport } from "../src/index.js";
const turn = () => ({ runId: "fixture", agentId: "draft", systemPrompt: "draft", input: "same task", scratchpadSnapshot: { fixture: 1 }, toolObservations: [], signal: new AbortController().signal });
const response = (text: string, costUsd: number) => ({ text, costUsd, tokensUsed: 1 });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };

it("starts both arms together, returns only primary, records both texts and deltas", async () => {
  const primary = deferred<ReturnType<typeof response>>();
  const observed = deferred<ReturnType<typeof response>>();
  const done = deferred<ShadowReport>();
  const artifacts = new ContentHashArtifactStore();
  const req = turn();
  const started: string[] = [];
  let now = 0;
  const model = shadowModel({ generate: async a => { started.push(a.input); return primary.promise; } },
    { generate: async a => { started.push(a.input); a.scratchpadSnapshot.fixture = 99; return observed.promise; } },
    { artifacts, nowMs: () => now, record: done.resolve });
  const answer = model.generate(req);
  await Promise.resolve();
  expect(started).toEqual(["same task", "same task"]);
  now = 5; primary.resolve(response("primary answer", 1));
  expect(await answer).toEqual(response("primary answer", 1));
  expect(req.scratchpadSnapshot.fixture).toBe(1);
  now = 9;
  observed.resolve({ ...response("shadow only", 3), toolCalls: [{ toolName: "never-dispatched", args: {}, id: "fixture" }] });
  const report = await done.promise;
  expect(report).toMatchObject({ sameOutput: false, measuredLatencyDeltaMs: 4, measuredCostDeltaUsd: 2 });
  expect(artifacts.resolveValue(report.primaryOutput)).toBe("primary answer");
  expect(artifacts.resolveValue(report.shadowOutput)).toBe("shadow only");
});
it("isolates failed shadow and reports an unavailable comparison", async () => {
  const done = deferred<ShadowReport>();
  const model = shadowModel({ generate: async () => response("primary answer", 1) },
    { generate: async () => { throw new Error("fixture"); } }, { artifacts: new ContentHashArtifactStore(), record: done.resolve });
  expect((await model.generate(turn())).text).toBe("primary answer");
  expect(await done.promise).toMatchObject({ sameOutput: null, measuredCostDeltaUsd: null });
});
