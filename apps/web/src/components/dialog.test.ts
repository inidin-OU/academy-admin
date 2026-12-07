// Covers a dialog's failure text, including the case “adds what the API said, so a failed server check shows why”.
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { errorText } from "@/lib/i18n";
import { failure } from "./dialog";

describe("a dialog's failure text", () => {
  it("adds what the API said, so a failed server check shows why", () => {
    // Organisations → AI → Review model: "unreachable" stood for a refused certificate, a timeout and a
    // wrong port alike; the dialog showed only that.
    const err = new ApiError(422, "unreachable", "TLS failed: unable to verify the first certificate");
    expect(failure(err)).toBe(
      `${errorText("unreachable")} The server said: TLS failed: unable to verify the first certificate`,
    );
  });

  it("keeps to the code's text when the API's words add nothing", () => {
    expect(failure(new ApiError(400, "validation_failed", "check the fields"))).toBe(errorText("validation_failed"));
    expect(failure(new ApiError(400, "bad_request", "check the request"))).toBe(errorText("bad_request"));
    expect(failure(new ApiError(409, "conflict", null))).toBe(errorText("conflict"));
    expect(failure(new ApiError(409, "conflict", "  "))).toBe(errorText("conflict"));
  });

  it("never shows a server error's own words, nor anything for what isn't an API error", () => {
    expect(failure(new ApiError(500, "error", "something went wrong"))).toBe(errorText("error"));
    expect(failure(new ApiError(502, "error", "upstream said no"))).toBe(errorText("error"));
    expect(failure(new Error("boom"))).toBe(errorText("error"));
  });
});
