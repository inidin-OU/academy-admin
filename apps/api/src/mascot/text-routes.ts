/**
 * The mascot's words: the page's view, its name and spoken name, the text about the figure, a slot's alt texts,
 * and translating them by the platform's DeepL. Its own part since none of these routes takes a file.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthError } from "../auth.js";
import { deeplTarget } from "../content-languages.js";
import { guard } from "../guard.js";
import { platformDeepl } from "../legal.js";
import { ALT_MAX, altTooLong, altWithName } from "../mascot-alt.js";
import { MAX_LANGUAGES, settleOrigin, TextOrigin, TranslateError, translateText } from "../mascot-texts.js";
import type { MascotContext } from "./context.js";
import { Language, LIMITS, Persona, plainText } from "./schemas.js";

/** Name and spoken name; the first save starts the mascot, before any picture. */
const Names = z
  .object({ name: z.string().trim().min(1).max(60), spokenName: z.string().trim().min(1).max(60) })
  .partial()
  .strict();

/** The page's view, the names and the text about the figure. */
export function nameRoutes(app: FastifyInstance, c: MascotContext) {
  const { sql, auth, admins, ready, view, changeLive } = c;
  app.get("/api/mascot", { preHandler: guard("mascot", "read") }, view);

  app.put("/api/mascot", { preHandler: admins }, async (req) => {
    await ready();
    const body = Names.parse(req.body);
    const [r] = await sql<
      { name: string; spokenName: string }[]
    >`select name, spoken_name from platform_mascot where id`;
    if (!r) {
      if (!body.name || !body.spokenName)
        throw new AuthError(409, "mascot_none", "save a name and a spoken name first");
      await sql`insert into platform_mascot (id, name, spoken_name) values (true, ${body.name}, ${body.spokenName}) on conflict (id) do nothing`;
      await auth.audit(
        req.staff!.id,
        "mascot_names_saved",
        { changed: ["name", "spokenName"], name: body.name, spokenName: body.spokenName },
        req.ip,
      );
      return view();
    }
    const changed = Object.keys(body).filter((k) => body[k as keyof typeof body] !== r[k as keyof typeof r]);
    if (!changed.length) return view();
    await sql`update platform_mascot set name = ${body.name ?? r.name}, spoken_name = ${body.spokenName ?? r.spokenName}, updated_by = null, updated_at = now() where id`;
    await auth.audit(
      req.staff!.id,
      "mascot_names_saved",
      { changed, name: body.name ?? r.name, spokenName: body.spokenName ?? r.spokenName },
      req.ip,
    );
    return view();
  });

  /** The text about the figure (what the learning assistant says about itself), per language; a new version, live at once. */
  app.put("/api/mascot/persona", { preHandler: admins, bodyLimit: 256 * 1024 }, async (req) => {
    await ready();
    const parsed = z
      .object({ about: z.record(Language, z.string()), origin: TextOrigin.optional() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success)
      throw new AuthError(400, "mascot_persona_invalid", "send about: a text per language, and where each came from");
    const kept = Persona.safeParse({
      about: Object.fromEntries(Object.entries(parsed.data.about).filter(([, s]) => s.trim())),
    });
    if (!kept.success) {
      const issue = kept.error.issues[0]!;
      throw new AuthError(
        400,
        "mascot_persona_invalid",
        `${issue.path.slice(1).join(".") || "about"}: ${issue.message}`,
      );
    }
    const about = kept.data.about;
    const origin = settleOrigin(parsed.data.origin, parsed.data.about, about);
    const version = await changeLive((m) => {
      const { persona: _old, ...rest } = m;
      return {
        manifest: Object.keys(about).length ? { ...rest, persona: { about, ...(origin ? { origin } : {}) } } : rest,
        fresh: [],
      };
    });
    await auth.audit(req.staff!.id, "mascot_persona_saved", { version, languages: Object.keys(about).sort() }, req.ip);
    return view();
  });
}

/** A slot's alt texts; `{name}` stands for the figure's name. */
export function altRoutes(app: FastifyInstance, c: MascotContext) {
  const { auth, admins, ready, view, changeLive, slotOf } = c;
  app.put("/api/mascot/slots/:slot/alt", { preHandler: admins }, async (req) => {
    await ready();
    const slot = slotOf(req);
    const parsed = z
      .object({ alt: z.record(Language, z.string().max(400)), origin: TextOrigin.optional() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success)
      throw new AuthError(400, "mascot_alt_invalid", "send alt: a text per language, and where each came from");
    if (Object.keys(parsed.data.alt).length > MAX_LANGUAGES)
      throw new AuthError(400, "mascot_alt_invalid", `at most ${MAX_LANGUAGES} languages`);
    const version = await changeLive((m, name) => {
      const still = m.stills[slot];
      if (!still) throw new AuthError(404, "mascot_slot_empty", "the set has no picture in this slot");
      const given = Object.fromEntries(
        Object.entries(parsed.data.alt)
          .map(([l, s]) => [l, s.trim()])
          .filter(([, s]) => s),
      );
      const long = altTooLong(given, name);
      if (long.length)
        throw new AuthError(
          400,
          "mascot_alt_too_long",
          `an alt text is at most ${ALT_MAX} characters with the name in it (${long.join(", ")})`,
        );
      const alt = altWithName(given, name);
      if (!alt.en) throw new AuthError(400, "mascot_alt_invalid", "an English alt text is needed");
      if (Object.values(alt).some((s) => /[<>]/.test(s)))
        throw new AuthError(400, "mascot_alt_invalid", "alt texts are plain text");
      const { altOrigin: _old, ...rest } = still;
      const origin = settleOrigin(parsed.data.origin, parsed.data.alt, alt);
      return {
        manifest: { ...m, stills: { ...m.stills, [slot]: { ...rest, alt, ...(origin ? { altOrigin: origin } : {}) } } },
        fresh: [],
      };
    });
    await auth.audit(req.staff!.id, "mascot_alt_saved", { slot, version }, req.ip);
    return view();
  });
}

/** The body of a translation: which text, from which language, into which. */
const Translate = z
  .object({
    kind: z.enum(["about", "alt"]),
    from: Language,
    text: z.string().max(LIMITS.about * 2),
    to: z.array(Language).min(1).max(MAX_LANGUAGES),
  })
  .strict();

/** Translating a text about the figure or an alt text; nothing is stored. */
export function translateRoutes(app: FastifyInstance, c: MascotContext) {
  const { sql, auth, admins, config, ready } = c;
  /**
   * A text in the reference language into other languages by the platform's DeepL (AI → DeepL), from
   * the server only; nothing is stored: the page fills its fields and the person saves.
   */
  app.post("/api/mascot/translate", { preHandler: admins, bodyLimit: 64 * 1024 }, async (req) => {
    await ready();
    const parsed = Translate.safeParse(req.body);
    if (!parsed.success) throw new AuthError(400, "mascot_translate_invalid", "send kind, from, text and to");
    const { kind, from, to } = parsed.data;
    const max = kind === "about" ? LIMITS.about : LIMITS.alt;
    const checked =
      kind === "about"
        ? plainText(max).safeParse(parsed.data.text)
        : z
            .string()
            .trim()
            .max(max * 2)
            .safeParse(parsed.data.text);
    if (!checked.success)
      throw new AuthError(400, "mascot_translate_invalid", `text: ${checked.error.issues[0]!.message}`);
    const text = checked.data;
    if (!text) throw new AuthError(400, "mascot_translate_invalid", "write the text in the reference language first");
    if (kind === "alt" && /[<>]/.test(text))
      throw new AuthError(400, "mascot_translate_invalid", "alt texts are plain text");
    if (!deeplTarget(from))
      throw new AuthError(400, "mascot_translate_invalid", "DeepL doesn't translate from this language");
    const account = await platformDeepl(sql, config);
    if (!account) throw new AuthError(409, "deepl_not_configured", "the platform has no DeepL key (AI → DeepL)");
    const [r] = await sql<
      { name: string; spokenName: string }[]
    >`select name, spoken_name from platform_mascot where id`;
    let done;
    try {
      done = await translateText(account, text, from, to, { names: r ? [r.name] : [], max });
    } catch (err) {
      if (err instanceof TranslateError) throw new AuthError(400, "mascot_translate_invalid", err.message);
      throw err;
    }
    await auth.audit(
      req.staff!.id,
      "mascot_texts_translated",
      {
        kind,
        from,
        languages: Object.keys(done.texts).sort(),
        skipped: done.skipped.map((s) => s.language),
        failed: done.failed.map((f) => f.language),
        chars: done.chars,
      },
      req.ip,
    );
    return { texts: done.texts, skipped: done.skipped, failed: done.failed };
  });
}
