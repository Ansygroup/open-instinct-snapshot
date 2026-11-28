// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { RegretVetoPredictor } from "../src/index.js";

describe("RegretVetoPredictor: replayed history training, transparent score breakdown, and owner-configurable floors (default off)", () => {
  it("starts with floors OFF by default (proceed_autonomous even for calls/spend) and learns high veto scores from replayed veto/regret history", () => {
    const ownerPolicy = new OwnerPolicyStore();
    const predictor = new RegretVetoPredictor({ ownerPolicy });

    // Default = floors OFF -> high spend / phone.call is NOT hard-floored unless owner enables it or history vetoes it
    const coldCall = predictor.predict({
      capability: "phone.call",
      reversible: false,
      amountUsd: 120,
    });
    expect(coldCall.triggeredHardFloor).toBe(false);
    expect(coldCall.recommendation).toBe("proceed_autonomous");

    // Train on replayed owner history: owner approves routine Slack drafts, repeatedly vetoes/regrets bulk external emails
    predictor.trainOnHistory([
      {
        episodeId: "h-1",
        features: { capability: "slack.draft", reversible: true },
        outcome: "owner_approved",
      },
      {
        episodeId: "h-2",
        features: { capability: "slack.draft", reversible: true },
        outcome: "owner_approved",
      },
      {
        episodeId: "h-3",
        features: {
          capability: "email.send",
          action: "email.blast",
          reversible: false,
          externalRecipientsCount: 10,
        },
        outcome: "owner_vetoed",
      },
      {
        episodeId: "h-4",
        features: {
          capability: "email.send",
          action: "email.blast",
          reversible: false,
          externalRecipientsCount: 8,
        },
        outcome: "post_hoc_regret",
      },
      {
        episodeId: "h-5",
        features: {
          capability: "email.send",
          action: "email.blast",
          reversible: false,
          externalRecipientsCount: 6,
        },
        outcome: "post_hoc_regret",
      },
    ]);

    const slackPred = predictor.predict({ capability: "slack.draft", reversible: true });
    expect(slackPred.recommendation).toBe("proceed_autonomous");
    expect(slackPred.vetoProbability).toBeLessThan(0.25);

    const blastPred = predictor.predict({
      capability: "email.send",
      action: "email.blast",
      reversible: false,
      externalRecipientsCount: 12,
    });
    expect(blastPred.recommendation).toBe("ask_owner");
    expect(blastPred.vetoProbability).toBeGreaterThanOrEqual(0.75);
    expect(blastPred.transparentExplanation).toContain("vetoProbability=");
    expect(blastPred.factorBreakdown.length).toBeGreaterThanOrEqual(3);
  });

  it("enforces owner-configured floors when the owner explicitly switches enforceHardFloors ON", () => {
    const ownerPolicy = new OwnerPolicyStore();
    ownerPolicy.updateSettings({
      regretModel: {
        enforceHardFloors: true,
        hardAskCapabilities: ["phone.call"],
        hardAskAboveUsd: 50,
        vetoThreshold: 0.8,
      },
    });

    const predictor = new RegretVetoPredictor({ ownerPolicy });
    const callPred = predictor.predict({ capability: "phone.call", reversible: false });
    expect(callPred.triggeredHardFloor).toBe(true);
    expect(callPred.recommendation).toBe("ask_owner");

    const spendPred = predictor.predict({
      capability: "purchase",
      reversible: false,
      amountUsd: 75,
    });
    expect(spendPred.triggeredHardFloor).toBe(true);
    expect(spendPred.recommendation).toBe("ask_owner");
  });
});
