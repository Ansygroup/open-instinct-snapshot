import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { OrchestraEventLog } from "@open-instinct/agent-orchestra";
import { JsonlOutcomeJournal, OutcomeLedger } from "@open-instinct/outcome-ledger";
import { SkillLab } from "../src/index.js";

it("restores promoted and rejected versions across snapshot and tail without registering drafts again", () => {
  const dir = mkdtempSync(join(tmpdir(), "skill-snap-"));
  try {
    const journal = new JsonlOutcomeJournal(dir);
    const ledger = new OutcomeLedger({ journal });
    const owner = { taskId: "review", ownerId: "owner" };
    ledger.openTask({ ...owner, requestText: "review fixtures" });
    const lab = new SkillLab(ledger);
    const events = new OrchestraEventLog("fixture").events();
    for (const version of [1, 2]) {
      const skill = lab.registerDraft({ skillId: "fixture", version, title: `Fixture ${version}`, instructionsMarkdown: "Read the fixture", requiredCapabilities: [], triggerDescription: "review" });
      const proposal = lab.evaluateCandidateAB({ skill, episodes: [{ episodeId: "fixture", baselineEvents: events, candidateEvents: events, checkers: [] }] });
      lab.applyOwnerDecision(proposal.proposalId, version === 1 ? "promote" : "reject", owner);
      if (version === 1) journal.writeSnapshot();
    }
    const restored = new SkillLab(new OutcomeLedger({ journal: new JsonlOutcomeJournal(dir) }));
    expect(restored.listActiveSkills()).toMatchObject([{ skillId: "fixture", version: 1, title: "Fixture 1" }]);
    expect(restored.getSkill("fixture", 2)?.status).toBe("rejected_by_owner");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
