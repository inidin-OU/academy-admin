import { describe, expect, it } from "vitest";
import { eventQuery, filterFromSearch, isRequestId, jobEventsHref, jobHref, levelTone } from "./ops-events";

describe("the errors and events list", () => {
  it("asks only for the filters that are set", () => {
    expect(eventQuery({ days: 7 })).toBe("?days=7");
    expect(eventQuery({ days: 1, component: "portal-api", host: " ", requestId: " abcdef0123 " })).toBe(
      "?days=1&component=portal-api&requestId=abcdef0123",
    );
  });

  it("takes a request id as nginx and the APIs make them", () => {
    expect(isRequestId("0123456789abcdef0123456789abcdef")).toBe(true);
    expect(isRequestId("short")).toBe(false);
    expect(isRequestId("has space 0123")).toBe(false);
  });

  it("shows fatal errors louder than errors, and those louder than warnings", () => {
    expect(levelTone("fatal")).toContain("red");
    expect(levelTone("error")).toContain("amber");
    expect(levelTone("warn")).toContain("slate");
  });

  it("opens a job's kinds from a link, and leaves out what doesn't fit", () => {
    const id = "0b5c4c43-6f1e-4c55-9a43-2b1f7f1d3a10";
    expect(filterFromSearch(new URL(jobEventsHref(id), "https://admin.example").search)).toEqual({ days: 90, job: id });
    expect(filterFromSearch("?days=5&component=bad%20one&level=error")).toEqual({ days: 7, level: "error" });
  });

  it("links a sample's job to where the console shows it", () => {
    expect(jobHref({ kind: "platform.sign_out", id: "j1" })).toBe("/jobs/j1");
    expect(jobHref({ kind: "factory.write", id: "j2" }, { j2: { topicId: "t1", tenantId: null } })).toBe("/kits/t1");
    expect(jobHref({ kind: "factory.write", id: "j3" }, { j3: { topicId: null, tenantId: "o1" } })).toBe(
      "/organisations?id=o1",
    );
    expect(jobHref({ kind: "event.kits", id: "j4" })).toBeNull();
  });
});
