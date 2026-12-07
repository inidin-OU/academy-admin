// Covers “content moderation's helpers”, including the case “reads the content's id out of a pasted portal link: the last id of its path”.
import { describe, expect, it } from "vitest";
import { noPurpose } from "@/components/access-purpose";
import { categoriesOf, idInLink, mailState, purposeFor } from "./moderation";

describe("content moderation's helpers", () => {
  it("reads the content's id out of a pasted portal link: the last id of its path", () => {
    const course = "6f1c7a52-8f0e-4b5a-9a43-5d6c1e2f3a4b",
      lesson = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    expect(idInLink(`https://academy.test/courses/${course}`)).toBe(course);
    expect(idInLink(`https://academy.test/learn/${course}/${lesson}?x=1`)).toBe(lesson);
    expect(idInLink(`/inbox?c=${course}`)).toBeNull();
    expect(idInLink("https://academy.test/o/some-org")).toBeNull();
  });

  it("opens a notice with the bar's purpose, else the legal duty with the notice's number", () => {
    const stated = { accessPurpose: "security" as const, accessNote: "Suspected misuse", ticket: "" };
    expect(purposeFor(stated, 7)).toBe(stated);
    expect(purposeFor({ ...noPurpose, accessPurpose: "legal_duty" }, 12)).toEqual({
      accessPurpose: "legal_duty",
      accessNote: "Notice #12",
      ticket: "",
    });
    expect(purposeFor(noPurpose, 3).accessPurpose).toBe("legal_duty");
  });

  it("offers the categories of the ground and names a mail's state", () => {
    expect(categoriesOf("illegal")).toContain("illegal_privacy");
    expect(categoriesOf("terms")).not.toContain("illegal_privacy");
    expect(mailState({ sentAt: "2026-11-12T10:00:00Z", undeliverable: false, sendAttempts: 0 })).toBe("sent");
    expect(mailState({ sentAt: null, undeliverable: true, sendAttempts: 0 })).toBe("undeliverable");
    expect(mailState({ sentAt: null, undeliverable: false, sendAttempts: 2 })).toBe("retrying");
  });
});
