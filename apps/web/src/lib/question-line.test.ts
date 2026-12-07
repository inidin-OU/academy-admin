// Covers “questionLine”, including the case “answers a question once”.
import { describe, expect, it } from "vitest";
import { questionLine } from "./question-line";

describe("questionLine", () => {
  it("answers a question once", async () => {
    const line = questionLine<string>();
    let id = 0;
    const answer = line.ask((i) => (id = i));
    expect(line.settle(id, "yes")).toBe(true);
    expect(line.settle(id, null)).toBe(false);
    await expect(answer).resolves.toBe("yes");
  });

  it("keeps a second question open when the first dialog closes after its answer", async () => {
    // The maintenance page: confirm "announce", then ask why the notice is so short.
    const line = questionLine<string>();
    let first = 0;
    let second = 0;
    const flow = (async () => {
      if ((await line.ask((i) => (first = i))) === null) return "cancelled";
      return line.ask((i) => (second = i));
    })();
    line.settle(first, ""); // the confirm button
    await Promise.resolve();
    await Promise.resolve();
    expect(second).toBeGreaterThan(first);
    expect(line.settle(first, null)).toBe(false); // the first dialog closing afterwards
    expect(line.settle(second, "planned the evening before")).toBe(true);
    await expect(flow).resolves.toBe("planned the evening before");
  });

  it("cancels the open question when a new one is asked", async () => {
    const line = questionLine<string>();
    const first = line.ask(() => {});
    let id = 0;
    const second = line.ask((i) => (id = i));
    await expect(first).resolves.toBeNull();
    line.settle(id, "x");
    await expect(second).resolves.toBe("x");
  });
});
