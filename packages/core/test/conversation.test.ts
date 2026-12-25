import { describe, expect, it } from "vitest";

import { ConversationService } from "../src/conversation";

describe("ConversationService demo flow", () => {
  it("emits a status, streamed deltas, and one complete event", async () => {
    const service = new ConversationService();
    const events: Array<{ type: string; content?: string; message?: string }> = [];

    await service.run(
      { mode: "demo", prompt: "Please show the roadmap", locale: "en-US" },
      (event) => events.push(event)
    );

    expect(events[0]).toMatchObject({ type: "status" });
    expect(events.at(-1)).toMatchObject({ type: "complete" });

    const deltas = events.filter((event) => event.type === "delta");
    const completions = events.filter((event) => event.type === "complete");
    expect(deltas.length).toBeGreaterThan(1);
    expect(completions).toHaveLength(1);
    expect(deltas.map((event) => event.content).join("")).toBe(completions[0].content);
    expect(completions[0].content).toContain("Recommended next milestone");
  });
});
