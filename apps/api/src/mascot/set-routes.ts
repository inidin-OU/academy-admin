/**
 * The mascot's set as a whole: a slot or a speech loop leaves it, a folder's draft starts, goes live or is dropped,
 * a new set's manifest arrives, the mascot goes, and a live file for the page's preview.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError } from "../auth.js";
import { guard } from "../guard.js";
import type { MascotContext } from "./context.js";
import { FILE_NAME, Manifest, manifestProblem } from "./schemas.js";
import { newVersion, storeVersion, type Row } from "./store.js";

/** A slot or a speech loop leaves the live set. */
export function removalRoutes(app: FastifyInstance, c: MascotContext) {
  const { auth, admins, ready, view, changeLive, slotOf, variantOf } = c;
  /** A slot leaves the set: the portal falls back along its fallbacks, at last on the neutral figure. */
  app.delete("/api/mascot/slots/:slot", { preHandler: admins }, async (req) => {
    await ready();
    const slot = slotOf(req);
    const version = await changeLive((m) => {
      if (!m.stills[slot]) throw new AuthError(404, "mascot_slot_empty", "the set has no picture in this slot");
      const { [slot]: _gone, ...stills } = m.stills;
      return { manifest: { ...m, stills }, fresh: [] };
    });
    await auth.audit(req.staff!.id, "mascot_slot_removed", { slot, version }, req.ip);
    return view();
  });

  app.delete("/api/mascot/speech/:variant", { preHandler: admins }, async (req) => {
    await ready();
    const variant = variantOf(req);
    const version = await changeLive((m) => {
      if (!m.speech.some((v) => v.variant === variant))
        throw new AuthError(404, "mascot_slot_empty", "the set has no such speech loop");
      return { manifest: { ...m, speech: m.speech.filter((v) => v.variant !== variant) }, fresh: [] };
    });
    await auth.audit(req.staff!.id, "mascot_speech_removed", { variant, version }, req.ip);
    return view();
  });
}

/** The body of a draft going live: the files the folder left out. */
const Finish = z.object({ skipped: z.array(z.string().max(200)).max(1000).default([]) }).strict();

/** A folder's draft: started, made live or dropped. */
export function draftRoutes(app: FastifyInstance, c: MascotContext) {
  const { sql, auth, admins, ready, view, emptySet } = c;
  /** A folder's upload starts: a draft with the live set's files, changed slot by slot, live at the end. */
  app.post("/api/mascot/draft", { preHandler: admins }, async (req) => {
    await ready();
    const started = await sql.begin(async (tx) => {
      const [r] = await tx<Row[]>`select manifest, version from platform_mascot where id for update`;
      if (!r) throw new AuthError(409, "mascot_none", "save a name and a spoken name first");
      const version = newVersion();
      const m = await storeVersion(tx, version, r.version, r.manifest ?? emptySet(), []);
      await tx`update platform_mascot set pending_manifest = ${tx.json({ ...m, draft: { slots: [], speech: [] } } as never)}, pending_version = ${version},
        updated_by = null, updated_at = now() where id`;
      // Files of an earlier upload that never went live go.
      await tx`delete from platform_mascot_files where version <> ${version} and version is distinct from ${r.version}::text`;
      return version;
    });
    // Its slots are in the entry when it goes live or is dropped.
    await auth.audit(req.staff!.id, "mascot_draft_started", { version: started }, req.ip);
    return view();
  });

  /** The draft goes live in one step; one log entry for the whole folder. */
  app.post("/api/mascot/draft/live", { preHandler: admins, bodyLimit: 256 * 1024 }, async (req) => {
    await ready();
    const { skipped } = Finish.parse(req.body ?? {});
    const done = await sql.begin(async (tx) => {
      const [r] = await tx<
        Row[]
      >`select version, pending_manifest, pending_version from platform_mascot where id for update`;
      if (!r?.pendingManifest?.draft || !r.pendingVersion)
        throw new AuthError(409, "mascot_no_draft", "start the folder's upload first");
      const { draft, ...base } = r.pendingManifest;
      if (!draft.slots.length && !draft.speech.length)
        throw new AuthError(400, "mascot_draft_empty", "no picture of the folder was taken");
      const m = await storeVersion(tx, r.pendingVersion, r.pendingVersion, base, []);
      await tx`update platform_mascot set manifest = ${tx.json(m as never)}, version = pending_version, pending_manifest = null, pending_version = null,
        updated_by = null, updated_at = now() where id`;
      await tx`delete from platform_mascot_files where version <> ${r.pendingVersion}`;
      return { version: r.pendingVersion, slots: [...draft.slots].sort(), speech: [...draft.speech].sort() };
    });
    await auth.audit(
      req.staff!.id,
      "mascot_folder_uploaded",
      { ...done, skipped: skipped.slice(0, 100), skippedCount: skipped.length },
      req.ip,
    );
    return view();
  });

  /** The draft is dropped; the live set stays. */
  app.delete("/api/mascot/draft", { preHandler: admins }, async (req) => {
    await ready();
    const dropped = await sql.begin(async (tx) => {
      const [r] = await tx<Row[]>`select pending_manifest, pending_version from platform_mascot where id for update`;
      if (!r?.pendingManifest?.draft || !r.pendingVersion) return null;
      await tx`update platform_mascot set pending_manifest = null, pending_version = null, updated_by = null, updated_at = now() where id`;
      await tx`delete from platform_mascot_files where version = ${r.pendingVersion}`;
      return {
        version: r.pendingVersion,
        slots: [...r.pendingManifest.draft.slots].sort(),
        speech: [...r.pendingManifest.draft.speech].sort(),
      };
    });
    if (dropped) await auth.audit(req.staff!.id, "mascot_draft_dropped", dropped, req.ip);
    return view();
  });
}

/** A new set's manifest: it waits for its files; the live set stays until they are all there. */
export function manifestRoutes(app: FastifyInstance, c: MascotContext) {
  const { sql, auth, admins, ready, view } = c;
  app.post("/api/mascot/manifest", { preHandler: admins, bodyLimit: 1024 * 1024 }, async (req) => {
    await ready();
    const parsed = Manifest.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw new AuthError(400, "mascot_manifest_invalid", `${issue.path.join(".") || "manifest"}: ${issue.message}`);
    }
    const m = parsed.data;
    const problem = manifestProblem(m);
    if (problem) throw new AuthError(400, "mascot_manifest_invalid", problem);
    const version = newVersion();
    await sql.begin(async (tx) => {
      const [r] = await tx<{ version: string | null }[]>`select version from platform_mascot where id for update`;
      if (r) {
        await tx`update platform_mascot set pending_manifest = ${tx.json(m as never)}, pending_version = ${version}, updated_by = null, updated_at = now() where id`;
      } else {
        await tx`insert into platform_mascot (id, name, spoken_name, pending_manifest, pending_version)
          values (true, ${m.name ?? "Mascot"}, ${m.pronunciation ?? m.name ?? "Mascot"}, ${tx.json(m as never)}, ${version})`;
      }
      // Files of an earlier upload that never went live go.
      await tx`delete from platform_mascot_files where version <> ${version} and version is distinct from ${r?.version ?? null}::text`;
    });
    await auth.audit(
      req.staff!.id,
      "mascot_manifest_uploaded",
      { version, files: m.files.length, slots: Object.keys(m.stills).length, speech: m.speech.length },
      req.ip,
    );
    return view();
  });
}

/** The mascot goes, and a live file is served for the page's preview. */
export function resetRoutes(app: FastifyInstance, c: MascotContext) {
  const { sql, auth, admins, ready, view } = c;
  /** Back to the neutral figure: the set and a set being uploaded go. */
  app.delete("/api/mascot", { preHandler: admins }, async (req) => {
    await ready();
    const [r] = await sql<{ version: string | null }[]>`select version from platform_mascot where id`;
    await sql.begin(async (tx) => {
      await tx`delete from platform_mascot_files`;
      await tx`delete from platform_mascot`;
    });
    await auth.audit(req.staff!.id, "mascot_removed", { version: r?.version ?? null }, req.ip);
    return view();
  });

  // A file of the live set, for the page's preview; the portal serves it to its signed-in people.
  app.get("/api/mascot/files/:name", { preHandler: guard("mascot", "read") }, async (req, reply) => {
    await ready();
    const { name } = req.params as { name: string };
    if (!FILE_NAME.test(name)) throw new AuthError(404, "not_found", "no such file");
    const [f] = await sql<{ bytes: Buffer; contentType: string }[]>`
      select f.bytes, f.content_type from platform_mascot_files f join platform_mascot m on m.id and m.version = f.version where f.name = ${name}`;
    if (!f) throw new AuthError(404, "not_found", "no such file");
    return reply
      .header("content-type", f.contentType)
      .header("content-security-policy", "default-src 'none'; sandbox")
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "private, no-store")
      .send(f.bytes);
  });
}
