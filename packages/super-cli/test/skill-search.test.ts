import { expect, it, vi } from "vitest";
import { runCli } from "../src/index.js";

it("exposes Round 19 fixture skills through the local skills search command", async () => {
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await runCli(["skills", "search", "youtube", "calendar"], {});
    const result = JSON.parse(output.mock.calls[0]?.[0] as string) as { id: string; version: string; repository: string }[];
    expect(result.map(item => item.id)).toContain("youtube-calendar");
    expect(result.find(item => item.id === "youtube-calendar")).toMatchObject({
      version: "1.0.0",
      repository: "Jakeschincariol/youtube-agent-skill",
    });
  } finally {
    output.mockRestore();
  }
});
