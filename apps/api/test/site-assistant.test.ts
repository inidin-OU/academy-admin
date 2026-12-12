// The website assistant's settings (AI → Website assistant), in the site's own tables (its migration 0010, copied
// in test/site-assistant-schema.sql): the site's rules refused, keys sealed to the site as its docs/assistant.md
// says, only hints shown, the AI area's writers alone change it. The set-up (fake model lists, app, helpers) is in
// site-assistant-setup.ts; this file holds the cases.
import { createPublicKey } from "node:crypto";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { fingerprintOf } from "../src/site-assistant-seal.js";
import {
  ANTHROPIC_KEY,
  audit,
  base,
  chat,
  db,
  member,
  OPENAI_KEY,
  openSealed,
  OWN_KEY,
  realtime,
  sealedOf,
  settings,
  siteKey,
  speech,
  sql,
  transcription,
  useSiteAssistantApp,
} from "./site-assistant-setup.js";

useSiteAssistantApp();

describe("the website assistant's settings", () => {
  it("are read by the AI area's readers and changed by its writers only", async () => {
    const auditor = await member(["auditor"]);
    const support = await member(["support"]);
    const ops = await member(["ai"]);
    const start = await auditor.get("/api/site-assistant");
    expect(start.statusCode).toBe(200);
    expect(start.json()).toEqual({ available: true, sealKey: null, settings: null, connections: [], problems: [] });
    expect((await support.get("/api/site-assistant")).statusCode).toBe(403);
    await siteKey();
    expect(
      (await auditor.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY }))
        .statusCode,
    ).toBe(403);
    expect(
      (await support.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY }))
        .statusCode,
    ).toBe(403);
    expect(
      (await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY })).statusCode,
    ).toBe(200);
    expect((await auditor.put("/api/site-assistant/settings", settings({ chat: [chat] }))).statusCode).toBe(403);
    expect((await auditor.del("/api/site-assistant/connections/openai")).statusCode).toBe(403);
    expect(await sealedOf("openai")).not.toBeNull();
  });

  it("touches the site's tables only as the site's editor role, so a trigger there can't act as the console", async () => {
    // As the site's owner could: a trigger on its table that notes whose rights it runs with.
    const superuser = postgres(
      process.env.TEST_SUPERUSER_URL ??
        process.env.TEST_DATABASE_URL ??
        "postgres://academy:academy@localhost:5432/academy_admin_test",
      { max: 1, onnotice: () => {} },
    );
    try {
      await superuser.unsafe(`
        create table site.trigger_seen (who text);
        grant insert on site.trigger_seen to academy_site_assistant_editor;
        create function site.note_who() returns trigger language plpgsql as $$ begin insert into site.trigger_seen values (current_user); return new; end $$;
        create trigger note_who before insert or update on site.assistant_settings for each row execute function site.note_who();`);
      const ops = await member(["ai"]);
      await siteKey();
      const own = await ops.put("/api/site-assistant/connections/own", {
        vendor: "openai-compatible",
        url: `${base}/own/v1`,
        apiKey: OWN_KEY,
      });
      expect(own.statusCode, own.body).toBe(200);
      const put = await ops.put(
        "/api/site-assistant/settings",
        settings({ chat: [{ connection: "own", model: "Qwen/Qwen3-32B", price: { in: 0, out: 0 } }] }),
      );
      expect(put.statusCode, put.body).toBe(200);
      expect(await superuser`select who from site.trigger_seen`).toEqual([{ who: "academy_site_assistant_editor" }]);
      // The console's own role (db.admin) reaches nothing of the site's without taking the editor role.
      await expect(db.admin`select 1 from site.assistant_settings`).rejects.toMatchObject({ code: "42501" });
    } finally {
      await superuser.unsafe(
        "drop trigger if exists note_who on site.assistant_settings; drop function if exists site.note_who(); drop table if exists site.trigger_seen;",
      );
      await superuser.end();
    }
  });

  it("says when the site's tables aren't there yet", async () => {
    const ops = await member(["ai"]);
    const role = "academy_site_assistant_editor";
    await sql.unsafe(`revoke usage on schema site from "${role}"`);
    try {
      expect((await ops.get("/api/site-assistant")).json()).toEqual({
        available: false,
        sealKey: null,
        settings: null,
        connections: [],
        problems: [],
      });
      const put = await ops.put("/api/site-assistant/settings", settings({ chat: [chat] }));
      expect(put.statusCode).toBe(409);
      expect(put.json().error).toBe("site_outdated");
    } finally {
      await sql.unsafe(`grant usage on schema site to "${role}"`);
    }
  });

  it("seals a key to the site, bound to the connection's name, vendor and address, and shows only its hint", async () => {
    const ops = await member(["admin"]);
    const noKey = await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY });
    expect(noKey.statusCode).toBe(409);
    expect(noKey.json().error).toBe("no_seal_key");

    const privateKey = await siteKey();
    const view = (await ops.get("/api/site-assistant")).json();
    expect(view.sealKey.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    const put = await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json().connections).toEqual([
      {
        name: "openai",
        vendor: "openai",
        url: null,
        keyHint: "sk-ope…6789",
        hasKey: true,
        updatedAt: expect.any(String),
      },
    ]);
    expect(put.body).not.toMatch(/sealed|v[12]\./i);
    expect(put.body).not.toContain(OPENAI_KEY);

    const sealed = (await sealedOf("openai"))!;
    // The site has its ML-KEM key: the post-quantum hybrid v2 (ADR 0030).
    expect(sealed).toMatch(/^v2\./);
    expect(openSealed(privateKey, sealed, "openai", "openai", null)).toBe(OPENAI_KEY);
    expect(() => openSealed(privateKey, sealed, "openai", "openai", "https://elsewhere.example/v1")).toThrow();
    expect(() => openSealed(privateKey, sealed, "other", "openai", null)).toThrow();
    expect(() => openSealed(privateKey, sealed, "openai", "mistral", null)).toThrow();
    // A fresh pair per key: the same key sealed again looks different.
    await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY });
    expect(await sealedOf("openai")).not.toBe(sealed);

    // An own server: its address is in the binding.
    const url = `${base}/own/v1`;
    const own = await ops.put("/api/site-assistant/connections/own", {
      vendor: "openai-compatible",
      url,
      apiKey: OWN_KEY,
    });
    expect(own.statusCode, own.body).toBe(200);
    const ownSealed = (await sealedOf("own"))!;
    expect(openSealed(privateKey, ownSealed, "own", "openai-compatible", url)).toBe(OWN_KEY);
    expect(() => openSealed(privateKey, ownSealed, "own", "openai-compatible", `${base}/other/v1`)).toThrow();

    // The log names the hint, never the key or what was sealed.
    const log = await audit(ops.id);
    expect(log.map((a) => a.action)).toEqual([
      "site_assistant.connection_added",
      "site_assistant.connection_changed",
      "site_assistant.connection_added",
    ]);
    expect(log[0]!.detail).toMatchObject({
      target: "site_assistant_connection:openai",
      vendor: "openai",
      keyHint: "sk-ope…6789",
      keyChanged: true,
      checked: true,
    });
    expect(JSON.stringify(log)).not.toContain(OPENAI_KEY);
    expect(JSON.stringify(log)).not.toContain(OWN_KEY);
    expect(JSON.stringify(log)).not.toContain(sealed);
  });

  it("seals v1 to a site without its ML-KEM key, and checks the fingerprint over both keys", async () => {
    const ops = await member(["ai"]);
    const old = await siteKey(false);
    expect(
      (await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY })).statusCode,
    ).toBe(200);
    expect(await sealedOf("openai")).toMatch(/^v1\./);
    expect(openSealed(old, (await sealedOf("openai"))!, "openai", "openai", null)).toBe(OPENAI_KEY);
    // A fingerprint of the X25519 key alone doesn't fit a row that has the ML-KEM key too.
    await sql`delete from site.assistant_seal_key`;
    await siteKey();
    await sql`update site.assistant_seal_key set fingerprint = ${fingerprintOf((await sql<{ publicKey: string }[]>`select public_key from site.assistant_seal_key`)[0]!.publicKey)}`;
    const r = (await ops.get("/api/site-assistant")).json();
    expect(r.sealKey).toBeNull();
    expect(r.problems).toContain("the site's seal key doesn't match its fingerprint");
  });

  it("needs the key again when the vendor or address changes, and keeps it otherwise", async () => {
    const ops = await member(["ai"]);
    const privateKey = await siteKey();
    const url = `${base}/own/v1`;
    expect(
      (await ops.put("/api/site-assistant/connections/own", { vendor: "openai-compatible", url, apiKey: OWN_KEY }))
        .statusCode,
    ).toBe(200);
    const before = await sealedOf("own");

    // The same vendor and address without a key: the sealed key stays.
    expect(
      (await ops.put("/api/site-assistant/connections/own", { vendor: "openai-compatible", url })).statusCode,
    ).toBe(200);
    expect(await sealedOf("own")).toBe(before);

    const moved = await ops.put("/api/site-assistant/connections/own", {
      vendor: "openai-compatible",
      url: `${base}/moved/v1`,
    });
    expect(moved.statusCode).toBe(400);
    expect(moved.json().error).toBe("key_needed");
    const vendor = await ops.put("/api/site-assistant/connections/own", { vendor: "openai" });
    expect(vendor.json().error).toBe("key_needed");
    expect(await sealedOf("own")).toBe(before);

    // With the key again it opens for the new address only.
    const other = `${base}/own/v1/`;
    expect(
      (
        await ops.put("/api/site-assistant/connections/own", {
          vendor: "openai-compatible",
          url: other,
          apiKey: OWN_KEY,
        })
      ).statusCode,
    ).toBe(200);
    expect(openSealed(privateKey, (await sealedOf("own"))!, "own", "openai-compatible", `${base}/own/v1`)).toBe(
      OWN_KEY,
    );

    // An own server may go without a key; the others may not.
    expect(
      (await ops.put("/api/site-assistant/connections/local", { vendor: "openai-compatible", url }))
        .json()
        .connections.find((c: { name: string }) => c.name === "local"),
    ).toMatchObject({ hasKey: false, keyHint: null, url });
    expect((await ops.put("/api/site-assistant/connections/openai", { vendor: "openai" })).statusCode).toBe(400);
    expect(
      (await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: null })).statusCode,
    ).toBe(400);
    expect(
      (
        await ops.put("/api/site-assistant/connections/openai", {
          vendor: "openai",
          url: "https://api.openai.com/v1",
          apiKey: OPENAI_KEY,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await ops.put("/api/site-assistant/connections/own2", { vendor: "openai-compatible", apiKey: OWN_KEY }))
        .statusCode,
    ).toBe(400);
    expect(
      (await ops.put("/api/site-assistant/connections/Bad_Name", { vendor: "openai", apiKey: OPENAI_KEY })).statusCode,
    ).toBe(400);
  });

  it("keeps the key of a connection moved from the site's settings file when it is saved again as it was", async () => {
    const ops = await member(["ai"]);
    // A site before its ML-KEM key (its migration 0016): the move sealed v1.
    const privateKey = await siteKey(false);
    const site = createPublicKey(privateKey.x25519).export({ format: "jwk" }).x as string;
    // As the site's move (scripts/assistant-settings.mjs) wrote it: the address with its trailing slash, the key bound to that.
    const stored = `${base}/own/v1/`;
    const { sealKey, sealedFor } = await import("../src/site-assistant.js");
    const sealed = sealKey({ x: site, kem: null }, OWN_KEY, sealedFor("moved", "openai-compatible", stored));
    await sql`insert into site.assistant_connections (name, vendor, url, key_sealed, key_hint) values ('moved', 'openai-compatible', ${stored}, ${sealed}, 'key-fo…1234')`;

    // Saved again with the address as the console shows it, or without the slash: no key needed.
    for (const url of [stored, `${base}/own/v1`]) {
      const res = await ops.put("/api/site-assistant/connections/moved", { vendor: "openai-compatible", url });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().connections.find((c: { name: string }) => c.name === "moved")).toMatchObject({
        hasKey: true,
        keyHint: "key-fo…1234",
      });
      // The kept key opens with the address it is stored with, as the site reads it.
      const [row] = await sql<
        { url: string; keySealed: string }[]
      >`select url, key_sealed from site.assistant_connections where name = 'moved'`;
      expect(row!.keySealed).toBe(sealed);
      expect(openSealed(privateKey, row!.keySealed, "moved", "openai-compatible", row!.url)).toBe(OWN_KEY);
    }
    // Another server still needs the key.
    expect(
      (
        await ops.put("/api/site-assistant/connections/moved", {
          vendor: "openai-compatible",
          url: `${base}/other/v1/`,
        })
      ).json().error,
    ).toBe("key_needed");
  });

  it("checks a new key with the provider, unless told to save it anyway", async () => {
    const ops = await member(["ai"]);
    const privateKey = await siteKey();
    const wrong = await ops.put("/api/site-assistant/connections/openai", {
      vendor: "openai",
      apiKey: "sk-openai-wrong-0000000",
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toBe("integration_key_invalid");
    expect(wrong.body).not.toContain("sk-openai-wrong-0000000");
    expect(await sealedOf("openai")).toBeNull();
    expect(
      (await ops.put("/api/site-assistant/connections/claude", { vendor: "anthropic", apiKey: ANTHROPIC_KEY }))
        .statusCode,
    ).toBe(200);

    const anyway = await ops.put("/api/site-assistant/connections/openai", {
      vendor: "openai",
      apiKey: "sk-openai-wrong-0000000",
      skipCheck: true,
    });
    expect(anyway.statusCode).toBe(200);
    expect(openSealed(privateKey, (await sealedOf("openai"))!, "openai", "openai", null)).toBe(
      "sk-openai-wrong-0000000",
    );
    expect((await audit(ops.id)).at(-1)!.detail).toMatchObject({ checked: false });
  });

  it("refuses what the site would refuse", async () => {
    const ops = await member(["ai"]);
    await siteKey();
    await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY });
    await ops.put("/api/site-assistant/connections/claude", { vendor: "anthropic", apiKey: ANTHROPIC_KEY });
    await ops.put("/api/site-assistant/connections/mistral", {
      vendor: "mistral",
      apiKey: OPENAI_KEY,
      skipCheck: true,
    });
    const refused = async (body: object, says: RegExp) => {
      const r = await ops.put("/api/site-assistant/settings", body);
      expect(r.statusCode, r.body).toBe(400);
      expect(r.json().message).toMatch(says);
    };
    const claude = { connection: "claude", model: "claude-haiku-5-5", price: { in: 0.1, out: 0.5 } };
    await refused(settings({ chat: [] }), /tasks\.chat: chat needs at least one model/);
    await refused(settings({ chat: Array(6).fill(chat) }), /tasks\.chat/);
    await refused(settings({ chat: [chat], transcription: Array(6).fill(transcription) }), /tasks\.transcription/);
    await refused(settings({ chat: [{ ...chat, connection: "nobody" }] }), /no connection named nobody/);
    await refused(settings({ chat: [{ ...chat, fallbacks: "default" }] }), /fallbacks are Anthropic's only/);
    await refused(settings({ chat: [{ ...claude, reasoning: "low" }] }), /reasoning is OpenAI's only/);
    await refused(settings({ chat: [{ ...chat, reasoning: "max" }] }), /tasks\.chat\.0\.reasoning/);
    await refused(
      settings({ chat: [chat], transcription: [{ ...transcription, connection: "claude" }] }),
      /not Anthropic/,
    );
    await refused(settings({ chat: [chat], speech: [{ ...speech, connection: "claude" }] }), /not Anthropic/);
    await refused(
      settings({ chat: [chat], speech: [{ ...speech, price: { millionChars: 16 } }] }),
      /realtime models are priced in tokens/,
    );
    await refused(
      settings({
        chat: [chat],
        speech: [{ connection: "mistral", model: "voxtral-mini-tts-3", voice: "x", price: { in: 1, out: 2 } }],
      }),
      /a price in tokens .* is for OpenAI's realtime models only/,
    );
    await refused(
      settings({
        chat: [chat],
        speech: [{ connection: "mistral", model: "voxtral-mini-tts-3", price: { millionChars: 16 } }],
      }),
      /needs a voice or voices/,
    );
    await refused(
      settings({
        chat: [chat],
        speech: [
          { connection: "mistral", model: "voxtral-mini-tts-3", voices: { xx: "v" }, price: { millionChars: 16 } },
        ],
      }),
      /voices/,
    );
    await refused(
      settings({ chat: [chat], transcription: [transcription] }, { voice: true }),
      /voice: needs at least one transcription and one speech model/,
    );
    // Live recognition: OpenAI or Mistral only, priced per minute (the site's relay talks to them).
    await refused(
      settings({ chat: [chat], realtime: [{ ...realtime, connection: "claude" }] }),
      /tasks\.realtime\.0: needs a provider with audio/,
    );
    await refused(
      settings({ chat: [chat], realtime: [{ ...realtime, price: { in: 1, out: 2 } }] }),
      /tasks\.realtime\.0\.price/,
    );
    await refused(settings({ chat: [chat], realtime: Array(6).fill(realtime) }), /tasks\.realtime/);
    await refused(settings({ chat: [chat], other: [] }), /Unrecognized/i);
    await refused(settings({ chat: [{ ...chat, price: { in: -1, out: 0 } }] }), /price\.in/);
    await refused(settings({ chat: [chat] }, { dailyBudgetCents: 1.5 }), /dailyBudgetCents/);
    await refused(settings({ chat: [chat] }, { dailyBudgetCents: 10_000_001 }), /dailyBudgetCents/);
    expect((await sql`select 1 from site.assistant_settings`).length).toBe(0);

    const tasks = {
      chat: [chat, claude, { ...claude, fallbacks: "default" }],
      transcription: [transcription],
      realtime: [
        realtime,
        { connection: "mistral", model: "voxtral-mini-transcribe-realtime-3", price: { minute: 0.006 } },
      ],
      speech: [
        speech,
        {
          connection: "mistral",
          model: "voxtral-mini-tts-3",
          voice: "voice_478",
          voices: { de: "voice_481", et: "voice_490" },
          price: { millionChars: 16 },
        },
      ],
    };
    const ok = await ops.put("/api/site-assistant/settings", settings(tasks, { voice: true, dailyBudgetCents: 1234 }));
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().settings).toEqual({
      enabled: true,
      voice: true,
      dailyBudgetCents: 1234,
      tasks,
      updatedAt: expect.any(String),
      updatedBy: ops.name,
    });
    const [row] = await sql<
      { tasks: unknown; updatedBy: string }[]
    >`select tasks, updated_by from site.assistant_settings where id = 1`;
    expect(row).toEqual({ tasks, updatedBy: ops.name });
    expect((await audit(ops.id)).at(-1)).toMatchObject({
      action: "site_assistant.settings_saved",
      detail: { enabled: true, voice: true, dailyBudgetCents: 1234, tasks },
    });

    // A vendor the tasks no longer fit would turn the site's assistant off.
    const vendor = await ops.put("/api/site-assistant/connections/mistral", {
      vendor: "anthropic",
      apiKey: ANTHROPIC_KEY,
    });
    expect(vendor.statusCode).toBe(409);
    expect(vendor.json().error).toBe("connection_in_use");
  });

  it("removes a connection only when no task names it", async () => {
    const ops = await member(["ai"]);
    await siteKey();
    await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY });
    await ops.put("/api/site-assistant/connections/claude", { vendor: "anthropic", apiKey: ANTHROPIC_KEY });
    const claude = { connection: "claude", model: "claude-haiku-5-5", price: { in: 0.1, out: 0.5 } };
    expect((await ops.put("/api/site-assistant/settings", settings({ chat: [chat, claude] }))).statusCode).toBe(200);
    const used = await ops.del("/api/site-assistant/connections/claude");
    expect(used.statusCode).toBe(409);
    expect(used.json().error).toBe("connection_in_use");
    // Also when only the live recognition task names it.
    await sql`update site.assistant_settings set tasks = ${sql.json({ chat: [chat], realtime: [{ connection: "claude", model: "x", price: { minute: 0 } }] })}`;
    expect((await ops.del("/api/site-assistant/connections/claude")).statusCode).toBe(409);
    await sql`update site.assistant_settings set tasks = ${sql.json({ chat: [chat] })}`;
    const gone = await ops.del("/api/site-assistant/connections/claude");
    expect(gone.statusCode).toBe(200);
    expect(gone.json().connections.map((c: { name: string }) => c.name)).toEqual(["openai"]);
    expect((await ops.del("/api/site-assistant/connections/claude")).statusCode).toBe(404);
    expect((await audit(ops.id)).at(-1)).toMatchObject({
      action: "site_assistant.connection_removed",
      detail: { target: "site_assistant_connection:claude" },
    });
  });

  it("checks what it reads from the site's tables before showing it", async () => {
    const ops = await member(["ai"]);
    await sql`insert into site.assistant_seal_key (id, public_key, fingerprint) values (1, ${"A".repeat(43)}, ${"0".repeat(16)})`;
    await sql`insert into site.assistant_connections (name, vendor, key_sealed, key_hint) values ('openai', 'openai', 'v1.a.b.c.d', ${"<script>"})`;
    await sql`insert into site.assistant_settings (id, tasks) values (1, ${sql.json({ chat: [chat, { connection: "openai", model: 5 }], speech: "x", realtime: [{}] })})`;
    const r = (await ops.get("/api/site-assistant")).json();
    expect(r.sealKey).toBeNull();
    expect(r.settings.tasks).toEqual({ chat: [chat], transcription: [], speech: [], realtime: [] });
    expect(r.problems).toEqual(
      expect.arrayContaining([
        "the site's seal key doesn't match its fingerprint",
        "tasks.speech: not a list",
        expect.stringMatching(/^tasks\.chat\.1\.model/),
        expect.stringMatching(/^tasks\.realtime\.0\./),
      ]),
    );
    // A seal key that doesn't check out seals nothing.
    const put = await ops.put("/api/site-assistant/connections/openai", { vendor: "openai", apiKey: OPENAI_KEY });
    expect(put.statusCode).toBe(409);
    expect(put.json().error).toBe("no_seal_key");
  });
});
