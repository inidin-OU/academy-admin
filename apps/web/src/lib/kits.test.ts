// Covers the factory's steps and kinds in words and the topic kits' roles.
import { describe, expect, it } from "vitest";
import { euro, jobActions, kindText, needsCount, readsKits, reviewsKits, stageText } from "./kits";

describe("the factory's steps and kinds in words", () => {
  it("never shows a raw key: a step without a text is empty, a kind without one its own name", () => {
    expect(stageText("write")).toBe("Writing");
    expect(stageText("brief")).toBe("Understanding the project");
    expect(stageText("plan")).toBe("");
    expect(stageText(null)).toBe("");
    expect(kindText("plan")).toBe("Designing the course");
    expect(kindText("something_new")).toBe("something_new");
  });
});

describe("the topic kits' roles", () => {
  it("let reviewers and auditors read, reviewers decide, support nothing", () => {
    expect(readsKits(["reviewer"])).toBe(true);
    expect(readsKits(["auditor"])).toBe(true);
    expect(readsKits(["support"])).toBe(false);
    expect(reviewsKits(["reviewer"])).toBe(true);
    expect(reviewsKits(["content"])).toBe(true);
    expect(reviewsKits(["auditor"])).toBe(false);
  });
});

describe("a factory job's actions", () => {
  const job = { kind: "write", status: "queued", waitReason: null, stuck: false, retryAt: null } as const;
  it("follow its state as the API allows them", () => {
    expect(jobActions(job)).toMatchObject({ cancel: true, resume: false, approve: false, retry: false });
    expect(jobActions({ ...job, stuck: true }).retry).toBe(true);
    expect(jobActions({ ...job, status: "waiting", waitReason: "cost" })).toMatchObject({
      resume: true,
      approve: false,
      cancel: true,
    });
    expect(jobActions({ ...job, status: "waiting", waitReason: "step" })).toMatchObject({
      approve: true,
      sendBack: true,
      restartFrom: false,
    });
    expect(jobActions({ ...job, kind: "plan", status: "waiting", waitReason: "step" }).restartFrom).toBe(true);
    expect(jobActions({ ...job, status: "done" })).toMatchObject({ cancel: false, retry: false });
    expect(jobActions({ ...job, status: "cancelled" }).retry).toBe(true);
  });
  it("cancel a person's order too (the portal does it, with its refund)", () => {
    expect(jobActions({ ...job, kind: "order" }).cancel).toBe(true);
  });
  it("show euros with cents", () => {
    expect(euro(1.5)).toBe("1.50 €");
  });
});

describe("what waits for a person on a course", () => {
  const none = { approve: 0, look: [], stopped: [], failed: [], atStep: [], budgetUsed: false };
  it("counts each kind of to-do once and each failed block or step on its own", () => {
    expect(needsCount(none)).toBe(0);
    expect(needsCount({ ...none, approve: 4, look: [{ number: "1.1", title: "A", gaps: [] }] })).toBe(2);
    expect(needsCount({ ...none, budgetUsed: true, stopped: [{ number: "1.2", title: "B", jobId: "j" }] })).toBe(1);
    const failed = { number: "2.1", title: "C", jobId: "f", error: null };
    expect(needsCount({ ...none, failed: [failed, { ...failed, jobId: "g" }] })).toBe(2);
  });
});
