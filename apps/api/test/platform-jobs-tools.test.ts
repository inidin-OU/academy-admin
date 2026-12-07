// Platform jobs, part 2: standard materials (pictures, a shop's page), the lab's play-throughs and own projects, the
// LTI tool's key, the extensions for the switch (seller reminders, knowledge providers), the MCP tools for platform
// jobs, and creating an organisation in a single instance. Its own file beside platform-jobs.test.ts to keep both
// under the 500-line limit; the set-up (app, database, the portal's worker, helpers) is in platform-jobs-setup.ts.
// The mock of the organisation count stays here: only "creating an organisation" needs a fresh single instance.
import { describe, expect, it, vi } from "vitest";

// The test database holds other tests' organisations; a fresh single instance has none.
const fresh = vi.hoisted(() => ({ instance: false }));
vi.mock("../src/organisation-count.js", async (original) => {
  const m = await original<typeof import("../src/organisation-count.js")>();
  return {
    organisationCount: async (sql: Parameters<typeof m.organisationCount>[0]) =>
      fresh.instance ? 0 : m.organisationCount(sql),
  };
});
import type { Role } from "../src/auth.js";
import {
  PNG,
  app,
  auditOf,
  jobsOf,
  learner,
  member,
  organisation,
  portal,
  sql,
  usePlatformJobsApp,
} from "./platform-jobs-setup.js";

usePlatformJobsApp();
// The cases' own counter for the slugs they make (the helpers count in platform-jobs-setup.ts; every slug that is
// stored also carries Date.now()).
let n = 0;

describe("standard materials", () => {
  it("checks a picture's type and size before the portal stores it, and reads a shop's page", async () => {
    const content = await member(["content"]);
    const support = await member(["support"]);
    portal
      .on("material_picture_upload", (j) =>
        j.blob?.length ? { result: { picture: `platform/${"a".repeat(16)}.png` } } : { error: "validation_failed" },
      )
      .on("material_from_link", (j) => ({
        result: {
          found: {
            url: j.payload.url,
            site: "shop.example",
            title: "Glue stick",
            picture: null,
            priceCents: 199,
            currency: "EUR",
          },
        },
      }));
    const entry = (await content.post("/api/material-standard", { names: { en: "Glue" } })).json().entry;

    const file = PNG.toString("base64");
    expect((await support.post("/api/material-standard/pictures", { contentType: "image/png", file })).statusCode).toBe(
      403,
    );
    expect((await content.post("/api/material-standard/pictures", { contentType: "image/gif", file })).statusCode).toBe(
      400,
    );
    expect(
      (await content.post("/api/material-standard/pictures", { contentType: "image/jpeg", file })).json().error,
    ).toBe("unsupported_image");
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]).toString("base64");
    expect(
      (await content.post("/api/material-standard/pictures", { contentType: "image/png", file: big })).json().error,
    ).toBe("picture_too_big");
    expect(await jobsOf(content.email)).toEqual([]);

    const up = await content.post("/api/material-standard/pictures", {
      contentType: "image/png",
      file,
      entryId: entry.id,
    });
    expect(up.statusCode, up.body).toBe(200);
    expect(up.json().job.result).toEqual({ picture: `platform/${"a".repeat(16)}.png` });
    const sent = portal.seen.find((j) => j.kind === "material_picture_upload" && j.requestedBy === content.email)!;
    expect(sent.payload).toEqual({ entryId: entry.id });
    expect(Buffer.compare(sent.blob!, PNG)).toBe(0);
    // The portal empties the blob when it finishes.
    expect((await sql`select blob from platform_jobs where id = ${sent.id}`)[0]!.blob).toBeNull();

    const read = await content.post("/api/material-standard/from-link", { url: "https://shop.example/glue" });
    expect(read.json().job.result.found).toMatchObject({ title: "Glue stick", priceCents: 199 });
    expect(
      (await content.post("/api/material-standard/from-link", { url: "ftp://shop.example/glue" })).statusCode,
    ).toBe(400);
    expect((await jobsOf(content.email)).map((j) => [j.kind, j.payload])).toEqual([
      ["material_picture_upload", { entryId: entry.id }],
      ["material_from_link", { url: "https://shop.example/glue" }],
    ]);
  }, 60_000);
});

describe("the lab", () => {
  it("starts a play-through for the course team and deletes the old own projects for operations", async () => {
    const content = await member(["content"]);
    const ops = await member(["operations"]);
    const org = await organisation();
    const [project] = await sql<
      { id: string }[]
    >`insert into lab_projects (tenant_id, owner_id, title, language) values (${org.id}, ${org.user}, 'Reference', 'php') returning id`;
    portal
      .on("playthrough_start", (j) =>
        j.payload.kind === "agent"
          ? { error: "lab_no_milestones", detail: "the project has no milestones" }
          : { result: { playthroughId: "00000000-0000-4000-8000-000000000001" } },
      )
      .on("lab_own_projects_delete", () => ({ result: { deleted: 3, organisations: 2 } }));

    expect((await ops.post("/api/lab/playthroughs", { projectId: project!.id, kind: "control" })).statusCode).toBe(403);
    const started = await content.post("/api/lab/playthroughs", { projectId: project!.id, kind: "control" });
    expect(started.statusCode, started.body).toBe(201);
    expect(started.json()).toMatchObject({
      job: { status: "done", result: { playthroughId: expect.any(String) } },
      playthrough: null,
    });
    const refused = await content.post("/api/lab/playthroughs", {
      projectId: project!.id,
      kind: "agent",
      attempts: 2,
      costCap: 1.5,
    });
    expect(refused.json()).toMatchObject({ error: "lab_no_milestones" });
    expect(
      (
        await content.post("/api/lab/playthroughs", {
          projectId: "00000000-0000-4000-8000-000000000000",
          kind: "control",
        })
      ).statusCode,
    ).toBe(404);
    expect((await jobsOf(content.email)).map((j) => j.payload)).toEqual([
      { projectId: project!.id, kind: "control" },
      { projectId: project!.id, kind: "agent", attempts: 2, costCap: 1.5 },
    ]);

    expect((await content.post("/api/lab/own-projects/delete", { confirm: true })).statusCode).toBe(403);
    expect((await ops.post("/api/lab/own-projects/delete", {})).statusCode).toBe(400);
    const deleted = await ops.post("/api/lab/own-projects/delete", { confirm: true });
    expect(deleted.json().job.result).toEqual({ deleted: 3, organisations: 2 });
    expect((await jobsOf(ops.email)).map((j) => [j.kind, j.payload])).toEqual([
      ["lab_own_projects_delete", { confirm: true }],
    ]);
  }, 60_000);
});

describe("the LTI tool's key", () => {
  it("renews it with the platform job for operations only, logged, showing the new key and the one before (RM-A3-F08)", async () => {
    const ops = await member(["operations"]);
    portal.on("lti_tool_key_rotate", () => ({ result: { kid: "academy-new", previous: "academy-old" } }));
    for (const roles of [["support"], ["content"], ["auditor"], ["accounting"]] as Role[][]) {
      expect(
        (await (await member(roles)).post("/api/lti/tool-key/rotate", { confirm: true })).statusCode,
        roles.join(),
      ).toBe(403);
    }
    expect((await ops.post("/api/lti/tool-key/rotate", {})).statusCode).toBe(400);
    expect((await ops.post("/api/lti/tool-key/rotate", { confirm: true, kid: "mine" })).statusCode).toBe(400);
    const res = await ops.post("/api/lti/tool-key/rotate", { confirm: true });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().job).toMatchObject({
      kind: "lti_tool_key_rotate",
      status: "done",
      result: { kid: "academy-new", previous: "academy-old" },
    });
    expect((await jobsOf(ops.email)).map((j) => [j.kind, j.payload])).toEqual([["lti_tool_key_rotate", {}]]);
    const [logged] = await auditOf(ops.id, "lti_tool_key_rotation_requested");
    expect(logged!.detail).toEqual({ job: res.json().job.id });
    // A portal that doesn't know the job yet: it fails, and the console says so.
    portal.on("lti_tool_key_rotate", () => ({ error: "unknown_kind", detail: "no such job kind" }));
    const unknown = await ops.post("/api/lti/tool-key/rotate", { confirm: true });
    expect(unknown.statusCode).toBeGreaterThanOrEqual(400);
  }, 60_000);
});

describe("the extensions for the switch", () => {
  it("reminds the sellers a run withheld once, for accounting only", async () => {
    const accounting = await member(["accounting"]);
    const auditor = await member(["auditor"]);
    const org = await organisation();
    const [run] = await sql<
      { id: string }[]
    >`insert into marketplace_payout_runs (provider, status, cutoff, released_at) values ('mollie', 'released', now(), now()) returning id`;
    const [none] = await sql<
      { id: string }[]
    >`insert into marketplace_payout_runs (provider, status, cutoff, released_at) values ('mollie', 'released', now(), now()) returning id`;
    await sql`insert into marketplace_payouts (run_id, tenant_id, amount_cents, currency, status, withheld) values (${run!.id}, ${org.id}, 500, 'eur', 'withheld', '{iban}')`;
    let fail = true;
    portal.on("remind_sellers", () =>
      fail ? { error: "internal", detail: "mail down" } : { result: { organisations: 1 } },
    );

    expect((await auditor.post(`/api/marketplace/runs/${run!.id}/remind`)).statusCode).toBe(403);
    expect((await accounting.post(`/api/marketplace/runs/${none!.id}/remind`)).json().error).toBe("nobody_withheld");
    // A failed reminder may be asked again; a sent one not.
    expect((await accounting.post(`/api/marketplace/runs/${run!.id}/remind`)).json().error).toBe("job_internal");
    fail = false;
    const sent = await accounting.post(`/api/marketplace/runs/${run!.id}/remind`);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json().job.result).toEqual({ organisations: 1 });
    expect((sent.json().runs as { id: string; reminded: boolean }[]).find((r) => r.id === run!.id)!.reminded).toBe(
      true,
    );
    expect((await accounting.post(`/api/marketplace/runs/${run!.id}/remind`)).json().error).toBe("sellers_reminded");
    expect((await jobsOf(accounting.email)).map((j) => [j.kind, j.payload])).toEqual([
      ["remind_sellers", { runId: run!.id }],
      ["remind_sellers", { runId: run!.id }],
    ]);
  }, 60_000);

  it("tries a platform knowledge provider through the portal", async () => {
    const content = await member(["content"]);
    const auditor = await member(["auditor"]);
    const [p] = await sql<
      { id: string }[]
    >`insert into platform.knowledge_providers (tenant_id, name, protocol, endpoint, rights) values (null, 'Lexicon', 'rest', 'https://api.example.test/search', 'read only') returning id`;
    portal.on("knowledge_provider_test", (j) => ({
      result: {
        test: {
          ok: true,
          error: null,
          hits: [{ title: `About ${String(j.payload.query)}`, url: "https://api.example.test/a", chars: 1200 }],
        },
      },
    }));
    expect((await auditor.post(`/api/commons/providers/${p!.id}/test`, { query: "photosynthesis" })).statusCode).toBe(
      403,
    );
    expect((await content.post(`/api/commons/providers/${p!.id}/test`, { query: "x" })).statusCode).toBe(400);
    expect(
      (
        await content.post("/api/commons/providers/00000000-0000-4000-8000-000000000000/test", {
          query: "photosynthesis",
        })
      ).statusCode,
    ).toBe(404);
    const tried = await content.post(`/api/commons/providers/${p!.id}/test`, { query: " photosynthesis " });
    expect(tried.statusCode, tried.body).toBe(200);
    expect(tried.json().job.result.test).toMatchObject({ ok: true, hits: [{ title: "About photosynthesis" }] });
    expect((await jobsOf(content.email)).map((j) => [j.kind, j.payload])).toEqual([
      ["knowledge_provider_test", { providerId: p!.id, query: "photosynthesis" }],
    ]);
  }, 60_000);
});

describe("MCP tools for platform jobs", () => {
  let rpcId = 0;
  const rpc = (token: string, method: string, params?: object) =>
    app.inject({
      method: "POST",
      url: "/api/mcp",
      headers: { authorization: `Bearer ${token}` },
      payload: { jsonrpc: "2.0", id: ++rpcId, method, ...(params ? { params } : {}) },
    });
  const names = async (token: string) =>
    ((await rpc(token, "tools/list")).json().result.tools as { name: string }[]).map((t) => t.name);
  // Steps on an organisation's members are no tools (the portal's ADR 0433); a free learner's are.
  const MEMBER_STEPS = [
    "sign_out_person",
    "unlock_person_sign_in",
    "reset_person_two_factor",
    "email_person_access_link",
    "remove_person_from_organisation",
  ];
  const SUPPORT = [
    "sign_out_learner",
    "unlock_learner_sign_in",
    "reset_learner_two_factor",
    "email_learner_access_link",
  ];
  const COURSES = [
    "start_lab_playthrough",
    "standard_material_from_link",
    "upload_standard_material_picture",
    "test_knowledge_provider",
    "cancel_kit_order",
  ];

  it("are listed per rights, need confirm: true where they can't be undone, and run their routes", async () => {
    const support = await member(["support"]);
    const content = await member(["content"]);
    const ops = await member(["operations"]);
    const auditor = await member(["auditor"]);
    const s = await names(await support.token("write"));
    expect(s).toEqual(expect.arrayContaining([...SUPPORT, "platform_job", "platform_jobs"]));
    expect(s.some((x) => MEMBER_STEPS.includes(x))).toBe(false);
    expect(s.some((x) => COURSES.includes(x) || x === "delete_lab_own_projects")).toBe(false);
    const c = await names(await content.token("write"));
    expect(c).toEqual(expect.arrayContaining([...COURSES, "platform_job"]));
    expect(c.some((x) => SUPPORT.includes(x)) || c.includes("platform_jobs")).toBe(false);
    expect(await names(await ops.token("write"))).toContain("delete_lab_own_projects");
    const accounting = await member(["accounting"]);
    const f = await names(await accounting.token("write"));
    expect(f).toContain("remind_payout_run_sellers");
    // Releasing money stays in the pages, as in the portal.
    expect(f.some((x) => /release/.test(x))).toBe(false);
    expect(s.includes("remind_payout_run_sellers") || c.includes("remind_payout_run_sellers")).toBe(false);
    const a = await names(await auditor.token("read"));
    expect(a.some((x) => SUPPORT.includes(x) || COURSES.includes(x))).toBe(false);
    expect(a).toEqual(expect.arrayContaining(["platform_job", "platform_jobs"]));

    const free = await learner();
    portal
      .on("unlock", () => ({ result: { unlocked: true } }))
      .on("material_picture_upload", () => ({ result: { picture: `platform/${"b".repeat(16)}.png` } }));
    const token = await support.token("write");
    const unconfirmed = (
      await rpc(token, "tools/call", { name: "unlock_learner_sign_in", arguments: { id: free } })
    ).json().result;
    expect(unconfirmed.isError).toBe(true);
    expect(await jobsOf(support.email)).toEqual([]);
    // From the ticket the account reported (ADR 0022).
    const [own] = await sql<{ number: string }[]>`
      insert into support_tickets (tenant_id, reporter_account_id, queue, subject, category)
      values (null, ${free}, 'platform', 'Locked out', 'access') returning number::text`;
    const unlock = () =>
      rpc(token, "tools/call", {
        name: "unlock_learner_sign_in",
        arguments: { id: free, confirm: true, ticket: Number(own!.number) },
      });
    const request = (await unlock()).json().result;
    expect(request.isError).toBe(true);
    expect(await jobsOf(support.email)).toEqual([]);
    expect((await support.post("/api/mcp/approve", request.structuredContent.approval)).statusCode).toBe(200);
    const done = (await unlock()).json().result;
    expect(done.isError).toBeUndefined();
    expect(done.structuredContent.job).toMatchObject({ status: "done", result: { unlocked: true } });
    expect((await jobsOf(support.email)).map((j) => [j.kind, j.payload])).toEqual([
      ["unlock", { accountId: free, ticket: Number(own!.number) }],
    ]);

    // A picture through a tool: Base64 in, the same checks.
    const ct = await content.token("write");
    const pic = (
      await rpc(ct, "tools/call", {
        name: "upload_standard_material_picture",
        arguments: { contentType: "image/png", file: PNG.toString("base64") },
      })
    ).json().result;
    expect(pic.structuredContent.job.result).toEqual({ picture: `platform/${"b".repeat(16)}.png` });
    const wrong = (
      await rpc(ct, "tools/call", {
        name: "upload_standard_material_picture",
        arguments: { contentType: "image/webp", file: PNG.toString("base64") },
      })
    ).json().result;
    expect(wrong).toMatchObject({ isError: true });
    expect(wrong.content[0].text).toContain("unsupported_image");
  }, 60_000);
});

describe("creating an organisation (organisation_create)", () => {
  const body = (slug: string) => ({
    name: "Example Academy",
    slug,
    ownerName: "Olga Owner",
    ownerEmail: `Olga@${slug}.Test`,
  });
  const mode = (m: "saas" | "single") =>
    sql`insert into platform_operator (id, operation_mode) values (true, ${m}) on conflict (id) do update set operation_mode = ${m}`;
  /** A single instance that has no organisation yet. */
  async function freshSingle<T>(run: () => Promise<T>): Promise<T> {
    await mode("single");
    fresh.instance = true;
    try {
      return await run();
    } finally {
      fresh.instance = false;
      await mode("saas");
    }
  }

  it("makes none where organisations sign up themselves, and says so", async () => {
    const ops = await member(["operations"]);
    await mode("saas");
    expect((await ops.get("/api/organisations")).json()).toMatchObject({ operationMode: "saas", canCreate: false });
    const res = await ops.post("/api/organisations", body(`saas-${++n}-${Date.now()}`));
    expect([res.statusCode, res.json().error]).toEqual([409, "organisations_sign_up_themselves"]);
    expect(await jobsOf(ops.email)).toHaveLength(0);
  });

  it("in a fresh single instance asks the portal with the sign-up's fields, records it, and hands back the portal's result", async () => {
    const ops = await member(["operations"]);
    const slug = `new-org-${++n}-${Date.now()}`;
    portal.on("organisation_create", (j) => ({
      result: {
        tenantId: "00000000-0000-4000-8000-000000000001",
        slug: j.payload.slug,
        ownerUserId: "u1",
        invited: true,
      },
    }));
    await freshSingle(async () => {
      expect((await ops.get("/api/organisations")).json()).toMatchObject({ operationMode: "single", canCreate: true });
      const res = await ops.post("/api/organisations", body(slug));
      expect(res.statusCode).toBe(200);
      expect(res.json().job.result).toMatchObject({ slug, invited: true });
    });
    const [job] = await jobsOf(ops.email);
    expect(job).toMatchObject({
      kind: "organisation_create",
      payload: { name: "Example Academy", slug, ownerName: "Olga Owner", ownerEmail: `olga@${slug}.test` },
    });
    expect((await auditOf(ops.id, "organisation_create_asked"))[0]!.detail).toMatchObject({
      slug,
      ownerEmail: `olga@${slug}.test`,
    });
  });

  it("refuses a taken address, the portal's own refusals, a bad address, and readers", async () => {
    const ops = await member(["operations"]);
    const taken = await organisation();
    const [t] = await sql<{ slug: string }[]>`select slug from tenants where id = ${taken.id}`;
    await freshSingle(async () => {
      expect((await ops.post("/api/organisations", body(t!.slug))).json().error).toBe("slug_taken");
      portal.on("organisation_create", () => ({
        error: "organisations_sign_up_themselves",
        detail: "the portal runs as a service",
      }));
      const mixed = await ops.post("/api/organisations", body(`mixed-${++n}-${Date.now()}`));
      expect([mixed.statusCode, mixed.json().job?.code]).toEqual([409, "organisations_sign_up_themselves"]);
      portal.on("organisation_create", () => ({ error: "slug_taken", detail: "taken meanwhile" }));
      const raced = await ops.post("/api/organisations", body(`raced-${++n}-${Date.now()}`));
      expect([raced.statusCode, raced.json().job?.code]).toEqual([409, "slug_taken"]);
      expect((await ops.post("/api/organisations", body("Not A Slug!"))).statusCode).toBe(400);
      expect((await ops.post("/api/organisations", { ...body(`x-${n}`), extra: 1 })).statusCode).toBe(400);
      const support = await member(["support"]);
      expect((await support.post("/api/organisations", body(`s-${++n}-${Date.now()}`))).statusCode).toBe(403);
    });
  });

  it("in a single instance that has its organisation makes no second one", async () => {
    const ops = await member(["operations"]);
    await organisation();
    await mode("single");
    try {
      expect((await ops.get("/api/organisations")).json()).toMatchObject({ operationMode: "single", canCreate: false });
      const res = await ops.post("/api/organisations", body(`second-${++n}-${Date.now()}`));
      expect([res.statusCode, res.json().error]).toEqual([409, "single_instance_organisation_exists"]);
    } finally {
      await mode("saas");
    }
  });
});
