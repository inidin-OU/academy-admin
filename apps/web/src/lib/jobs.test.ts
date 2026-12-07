// Covers “following a platform job” and “standard material pictures and links”.
import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { errorText, t } from "./i18n";
import { follow, type Job } from "./jobs";
import { fromFound, MAX_PICTURE, pictureProblem } from "./material";

const job = (over: Partial<Job>): Job => ({
  id: "j1",
  kind: "sign_out",
  status: "queued",
  result: null,
  error: null,
  code: null,
  detail: null,
  requestedBy: "op@example.test",
  createdAt: "2026-11-07T10:00:00Z",
  startedAt: null,
  finishedAt: null,
  ...over,
});
const noPause = async () => {};

describe("following a platform job", () => {
  it("gives a finished job's result at once", async () => {
    expect(
      await follow(
        job({ status: "done", result: { signedOut: true } }),
        () => Promise.reject(new Error("no call")),
        noPause,
      ),
    ).toEqual({ signedOut: true });
  });

  it("reads a job on its way again until the portal finished it", async () => {
    const states = [job({ status: "running" }), job({ status: "done", result: { unlocked: true } })];
    const seen: string[] = [];
    const out = await follow(
      { id: "j1", status: "queued" },
      async (id) => {
        seen.push(id);
        return states.shift()!;
      },
      noPause,
    );
    expect(out).toEqual({ unlocked: true });
    expect(seen).toEqual(["j1", "j1"]);
  });

  it("throws a failed job's console code, with a text for it", async () => {
    const err = await follow(
      job({ status: "failed", error: "last_admin", code: "last_organisation_admin", detail: "make someone else one" }),
      undefined,
      noPause,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe("last_organisation_admin");
    expect(errorText("last_organisation_admin")).toMatch(/last global administrator/);
    for (const code of [
      "already_erased",
      "no_portal_account",
      "mail_failed",
      "portal_too_old",
      "job_interrupted",
      "job_pending",
      "picture_too_big",
    ]) {
      expect(errorText(code)).not.toBe(t("errors.error"));
    }
  });
});

describe("standard material pictures and links", () => {
  it("checks a picture's type and size before it is sent", () => {
    expect(pictureProblem({ type: "image/png", size: 1000 })).toBeNull();
    expect(pictureProblem({ type: "image/gif", size: 1000 })).toBe("unsupported_image");
    expect(pictureProblem({ type: "image/webp", size: MAX_PICTURE + 1 })).toBe("picture_too_big");
  });

  it("takes what a shop's page showed into the form, keeping a name already written", () => {
    const found = {
      url: "https://shop.example/glue",
      site: "shop.example",
      title: "Glue stick",
      picture: "platform/abcdefghijklmnop.jpg",
      priceCents: 199,
      currency: "EUR",
    };
    expect(fromFound(found, { nameEn: "" })).toEqual({
      link: found.url,
      nameEn: "Glue stick",
      price: "1.99",
      picture: found.picture,
    });
    expect(fromFound(found, { nameEn: "Glue" })).toEqual({ link: found.url, price: "1.99", picture: found.picture });
    expect(
      fromFound({ ...found, priceCents: 250, currency: "GBP", picture: null, title: null }, { nameEn: "" }),
    ).toEqual({ link: found.url });
  });
});
