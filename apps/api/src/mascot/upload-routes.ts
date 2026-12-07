/**
 * The mascot's uploads of raw bytes: a set's files after its manifest, a slot's picture and a speech loop's files,
 * live at once or into a folder's draft. Their own route scope with its own error handler and body parser.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthError } from "../auth.js";
import { PictureError, reencode } from "../mascot-images.js";
import { fileProblem, TYPE_OF } from "./bytes.js";
import { slotChange, speechChange } from "./changes.js";
import type { MascotContext } from "./context.js";
import { FILE_NAME, LIMITS, namedFiles } from "./schemas.js";
import { activateIfComplete, sha256, type Row } from "./store.js";

/** A file a manifest names: checked against it, pictures encoded anew; the set goes live with its last file. */
function setFileRoute(scope: FastifyInstance, c: MascotContext) {
  const { sql, auth, admins, ready } = c;
  scope.put("/api/mascot/files/:name", { preHandler: admins, bodyLimit: LIMITS.sprite + 1 }, async (req) => {
    await ready();
    const { name } = req.params as { name: string };
    if (!FILE_NAME.test(name) || name.includes(".."))
      throw new AuthError(400, "mascot_file_name", "not a file name the manifest can have");
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || !bytes.length)
      throw new AuthError(400, "mascot_file_empty", "send the file's bytes as application/octet-stream");
    const [r] = await sql<Row[]>`select pending_manifest, pending_version from platform_mascot where id`;
    if (!r?.pendingManifest || !r.pendingVersion || r.pendingManifest.draft)
      throw new AuthError(409, "mascot_no_upload", "upload the manifest first");
    const entry = r.pendingManifest.files.find((f) => f.path === name);
    if (!entry) throw new AuthError(400, "mascot_file_unknown", `${name} is not in the manifest`);
    const kind = namedFiles(r.pendingManifest).get(name)!;
    if (bytes.length > LIMITS[kind])
      throw new AuthError(400, "mascot_file_size", `${name} is larger than ${LIMITS[kind] / 1024} KB`);
    if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256)
      throw new AuthError(400, "mascot_file_hash", `${name} doesn't match the manifest's SHA-256`);
    const problem = fileProblem(name, bytes);
    if (problem) throw new AuthError(400, "mascot_file_invalid", `${name}: ${problem}`);
    const ext = name.slice(name.lastIndexOf(".") + 1) as keyof typeof TYPE_OF;
    // Pictures are stored encoded anew; a WebM as it came, checked by its bytes (the console has no video encoder).
    let stored = bytes;
    if (ext !== "webm") {
      try {
        stored = (await reencode(bytes, ext, LIMITS[kind], LIMITS.pixels)).bytes;
      } catch (err) {
        if (err instanceof PictureError) throw new AuthError(400, "mascot_file_invalid", `${name}: ${err.message}`);
        throw err;
      }
    }
    // Only for the manifest it was checked against: a new upload meanwhile leaves no row behind.
    const kept = await sql.begin(async (tx) => {
      const [still] =
        await tx`select 1 from platform_mascot where id and pending_version = ${r.pendingVersion} for update`;
      if (!still) return false;
      await tx`insert into platform_mascot_files (version, name, content_type, bytes, sha256, byte_size)
          values (${r.pendingVersion}, ${name}, ${TYPE_OF[ext]}, ${stored}, ${sha256(stored)}, ${stored.length})
          on conflict (version, name) do update set content_type = excluded.content_type, bytes = excluded.bytes, sha256 = excluded.sha256,
            byte_size = excluded.byte_size, updated_at = now()`;
      return true;
    });
    if (!kept)
      throw new AuthError(409, "mascot_no_upload", "another manifest was uploaded meanwhile: upload its files");
    const live = await activateIfComplete(sql);
    if (live) await auth.audit(req.staff!.id, "mascot_set_live", live, req.ip);
    return { name, bytes: bytes.length, live: !!live };
  });
}

/** A slot's picture and a speech loop's files, each live at once or into a folder's draft. */
function pictureRoutes(scope: FastifyInstance, c: MascotContext) {
  const { auth, admins, slots, ready, view, changeLive, changeDraft, slotOf, variantOf } = c;
  /** One slot's picture (PNG, WebP or JPEG): made into the slot's files, live at once. */
  scope.put("/api/mascot/slots/:slot", { preHandler: admins, bodyLimit: LIMITS.upload + 1 }, async (req) => {
    await ready();
    const slot = slotOf(req);
    const version = await changeLive(await slotChange(slots, slot, req.body));
    await auth.audit(req.staff!.id, "mascot_slot_replaced", { slot, version }, req.ip);
    return view();
  });
  /** The same into the draft of a folder being sent. */
  scope.put("/api/mascot/draft/slots/:slot", { preHandler: admins, bodyLimit: LIMITS.upload + 1 }, async (req) => {
    await ready();
    const slot = slotOf(req);
    await changeDraft(await slotChange(slots, slot, req.body));
    return { slot, ok: true };
  });

  /** One speech loop from its prepared files: timing, WebM and sprite (Base64), live at once. */
  const speechLimit = Math.ceil((LIMITS.webm + LIMITS.spriteUpload) / 3) * 4 + 256 * 1024;
  scope.put("/api/mascot/speech/:variant", { preHandler: admins, bodyLimit: speechLimit }, async (req) => {
    await ready();
    const variant = variantOf(req);
    const version = await changeLive(await speechChange(variant, req.body));
    await auth.audit(req.staff!.id, "mascot_speech_replaced", { variant, version }, req.ip);
    return view();
  });
  scope.put("/api/mascot/draft/speech/:variant", { preHandler: admins, bodyLimit: speechLimit }, async (req) => {
    await ready();
    const variant = variantOf(req);
    await changeDraft(await speechChange(variant, req.body));
    return { variant, ok: true };
  });
}

/** Raw bytes (a set's files, a slot's picture) and the speech loops' files: their own route scope. */
export function uploadRoutes(app: FastifyInstance, c: MascotContext) {
  void app.register(async (scope) => {
    // Too large for the route: said as such, not as a failure of the server.
    scope.setErrorHandler((err, req, reply) => {
      if (err instanceof AuthError)
        return reply.code(err.status).send({ ...err.extra, error: err.code, message: err.message });
      if (err instanceof z.ZodError)
        return reply.code(400).send({ error: "validation_failed", message: "check the fields" });
      if ((err as { statusCode?: number }).statusCode === 413) {
        const limit = req.url.startsWith("/api/mascot/files/")
          ? `a file may be at most ${LIMITS.sprite / 1024} KB`
          : req.url.includes("/speech/")
            ? `a speech loop may have a WebM of ${LIMITS.webm / 1024} KB and a sprite of ${LIMITS.spriteUpload / 1024 / 1024} MB`
            : `a picture may be at most ${LIMITS.upload / 1024 / 1024} MB`;
        return reply.code(413).send({ error: "mascot_file_size", message: limit });
      }
      if ((err as { statusCode?: number }).statusCode === 415)
        return reply
          .code(415)
          .send({ error: "mascot_file_type", message: "send the file as application/octet-stream" });
      app.log.error(err);
      return reply.code(500).send({ error: "error", message: "something went wrong" });
    });
    scope.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit: LIMITS.upload + 1 },
      (_req: FastifyRequest, body: Buffer, done: (err: null, body: Buffer) => void) => done(null, body),
    );

    setFileRoute(scope, c);
    pictureRoutes(scope, c);
  });
}
