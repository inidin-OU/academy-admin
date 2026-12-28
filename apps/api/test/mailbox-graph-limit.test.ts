/** The ticket import enforces its MIME byte budget even when Graph omits the message length. */
import { describe, expect, it, vi } from "vitest";
import { setIgnoredLog } from "../src/ignored.js";
import { graphMailbox } from "../src/mailbox.js";

/** Substitute both Graph calls with local responses and observe the MIME stream lifecycle. */
async function mailbox(parts: string[], length?: number, status = 200) {
  const cancel = vi.fn();
  let index = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const part = parts[index++];
        if (part === undefined) controller.close();
        else controller.enqueue(new TextEncoder().encode(part));
      },
      cancel,
    },
    { highWaterMark: 0 },
  );
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ access_token: "unit-test" }))
    .mockResolvedValueOnce(
      new Response(stream, { status, headers: length === undefined ? {} : { "content-length": String(length) } }),
    );
  const box = await graphMailbox(
    { tenantId: "tenant", clientId: "client", clientSecret: "test", mailbox: "inbox" },
    fetcher,
  );
  return { box, cancel };
}

describe("bounded Graph ticket mail", () => {
  it("accepts a complete message at the byte limit", async () => {
    const { box, cancel } = await mailbox(["a", "é"]);
    expect(await box.read("id", 3)).toEqual({ id: "id", size: 3, raw: Buffer.from("aé") });
    expect(cancel).not.toHaveBeenCalled();
  });
  it.each([undefined, 1, 4])("cancels oversized mail with declared size %s", async (length) => {
    const { box, cancel } = await mailbox(["ab", "cd", "ef"], length);
    expect(await box.read("id", 3)).toEqual({ id: "id", size: 4, raw: null });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("preserves the unreadable result for an unavailable message", async () => {
    const { box, cancel } = await mailbox(["unavailable"], 11, 404);
    expect(await box.read("id", 3)).toEqual({ id: "id", size: 0, raw: null });
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("deleting read Graph mail", () => {
  it("reports a mail it couldn't delete as an error and goes on with the others", async () => {
    const errors: unknown[] = [];
    setIgnoredLog({ error: (obj) => errors.push((obj as { code?: string }).code) });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: "unit-test" }))
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const box = await graphMailbox(
      { tenantId: "tenant", clientId: "client", clientSecret: "test", mailbox: "inbox" },
      fetcher,
    );
    try {
      await expect(box.remove(["a", "b", "c", "d"])).resolves.toBeUndefined();
    } finally {
      setIgnoredLog(null);
    }
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(errors).toEqual(["failed.mail.answers-remove", "failed.mail.answers-remove"]);
  });
});
