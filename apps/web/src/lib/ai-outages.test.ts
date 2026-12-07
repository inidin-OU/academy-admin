// Covers “Logs → AI outages”, including the case “asks only for what is set”.
import { describe, expect, it } from "vitest";
import { outageQuery, purposeText, reasonText } from "./ai-outages";

describe("Logs → AI outages", () => {
  it("asks only for what is set", () => {
    expect(outageQuery({ days: 7 })).toBe("?days=7");
    expect(
      outageQuery({ days: 30, purpose: "chat.default", vendor: "anthropic", code: "http_529", before: "12" }),
    ).toBe("?days=30&purpose=chat.default&vendor=anthropic&code=http_529&before=12");
  });

  it("names the reasons as AI → Use's fallbacks do, an unknown one as its code", () => {
    expect(reasonText("http_529")).toBe("the provider answered with HTTP 529");
    expect(reasonText("no_credit")).toBe("no credit left at the provider");
    expect(reasonText("call_timeout:total")).toBe("the call took too long");
    expect(reasonText("stream_stalled:first_output")).toBe("no first sign of an answer in time");
    expect(reasonText("stream_stalled:later")).toBe("stream_stalled:later");
    expect(reasonText("brand_new")).toBe("brand_new");
  });

  it("names a task as the AI page does, an unknown one as the portal names it", () => {
    expect(purposeText("chat.default")).toBe("Standard (all texts without their own choice)");
    expect(purposeText("chat.not_yet_known")).toBe("chat.not_yet_known");
  });
});
