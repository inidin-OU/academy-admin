// Covers the AI page's task groups, including the case “hold every task once”.
import { describe, expect, it } from "vitest";
import { groupState, MAIN, SPEECH, STUDIO, taskSet, TASK_GROUPS } from "./ai-tasks";
import { PURPOSES } from "./ai";

describe("the AI page's task groups", () => {
  it("hold every task once", () => {
    const all = TASK_GROUPS.flatMap((g) => g.purposes);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...PURPOSES].sort());
    expect(MAIN).toContain("chat.default");
    expect(SPEECH).toContain("voice.agent");
    expect(STUDIO.every((p) => p.startsWith("chat.studio."))).toBe(true);
  });

  it("count a task as set with its own provider or the one it falls back to", () => {
    expect(taskSet({}, "chat.companion")).toBe(false);
    expect(taskSet({ "chat.default": ["a"] }, "chat.companion")).toBe(true);
    expect(taskSet({ "transcription.media": ["a"] }, "transcription.dialog")).toBe(true);
    expect(taskSet({ "chat.default": ["a"] }, "embeddings")).toBe(false);
  });

  it("name the required tasks that are missing", () => {
    const text = TASK_GROUPS[0].purposes;
    expect(groupState({}, text)).toEqual({ set: 0, total: text.length, missing: ["chat.default", "embeddings"] });
    const done = groupState({ "chat.default": ["a"], embeddings: ["b"] }, text);
    expect(done).toEqual({ set: text.length, total: text.length, missing: [] });
    expect(groupState({}, STUDIO).missing).toEqual([]);
  });
});
