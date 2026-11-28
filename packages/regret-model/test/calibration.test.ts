import { expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { calibrateReplay, fitVetoCalibration, reliabilityReport, RegretVetoPredictor, scoreReplay } from "../src/index.js";

it("reports reliability and exact Brier score, including empty bins", () => {
  const report = reliabilityReport([{ score: .25, veto: false }, { score: .75, veto: true }], 4);
  expect(report.brierScore).toBe(.0625);
  expect(report.reliability.map(b => b.count)).toEqual([0, 1, 0, 1]);
  expect(report.reliability[3]?.observedVetoRate).toBe(1);
});
it("fits a monotone mapping and evaluates only held-out replay rows", () => {
  const fit = fitVetoCalibration([{ score: .2, veto: true }, { score: .8, veto: false }], 5);
  expect(fit.apply(.1)).toBeLessThanOrEqual(fit.apply(.9));
  const report = calibrateReplay([{ score: .3, veto: false }, { score: .3, veto: false }, { score: .3, veto: false }], 2, 5);
  expect(report.before.samples).toBe(1);
  expect(report.after.brierScore!).toBeLessThan(report.before.brierScore!);
});
it("scores before observing and applies the current owner threshold to calibrated scores", () => {
  const features = { capability: "fixture", reversible: true };
  const history = [{ episodeId: "one", features, outcome: "owner_vetoed" as const }, { episodeId: "two", features, outcome: "owner_vetoed" as const }];
  const samples = scoreReplay(history, new RegretVetoPredictor());
  expect(samples[0]?.score).toBe(.25);
  expect(samples[1]!.score).toBeGreaterThan(.25);
  const ownerPolicy = new OwnerPolicyStore();
  const predictor = new RegretVetoPredictor({ ownerPolicy, calibration: { apply: () => .6 } });
  expect(predictor.predict(features).recommendation).toBe("proceed_autonomous");
  ownerPolicy.updateSettings({ regretModel: { vetoThreshold: .5 } });
  expect(predictor.predict(features)).toMatchObject({ recommendation: "ask_owner", rawVetoProbability: .25, vetoProbability: .6 });
  expect(() => ownerPolicy.updateSettings({ regretModel: { vetoThreshold: 2 } })).toThrow();
});
