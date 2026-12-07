/**
 * What the mascot page shows: the live set, a set being uploaded, the limits, every slot the portal knows and
 * whether DeepL can translate. Its own part since nearly every route answers with it.
 */
import type { Config } from "../config.js";
import { CONTENT_LANGUAGES, deeplTarget, languageName } from "../content-languages.js";
import type { Sql } from "../db.js";
import type { MascotSlots } from "./context.js";
import { LIMITS } from "./schemas.js";
import type { Row } from "./store.js";

/** The page's view of the mascot, read anew on each call once the portal keeps a mascot (`ready`). */
export function mascotView(sql: Sql, config: Config, slots: MascotSlots, ready: () => Promise<void>) {
  return async function view() {
    await ready();
    const [r] = await sql<
      Row[]
    >`select name, spoken_name, manifest, version, pending_manifest, pending_version, updated_at from platform_mascot where id`;
    const files = await sql<{ version: string; name: string; contentType: string; byteSize: number; sha256: string }[]>`
      select version, name, content_type, byte_size, sha256 from platform_mascot_files order by name`;
    const largest = (f: Record<string, string>) =>
      Object.entries(f).sort(([a], [b]) => Number(b) - Number(a))[0]?.[1] ?? null;
    const live =
      r?.manifest && r.version
        ? {
            version: r.version,
            stillScale: r.manifest.stillScale,
            slots: Object.keys(r.manifest.stills).sort(),
            languages: [...new Set(Object.values(r.manifest.stills).flatMap((s) => Object.keys(s.alt)))].sort(),
            speech: r.manifest.speech.map((v) => v.variant),
            files: files
              .filter((f) => f.version === r.version)
              .map(({ name, contentType, byteSize }) => ({ name, contentType, byteSize })),
            bytes: files.filter((f) => f.version === r.version).reduce((s, f) => s + f.byteSize, 0),
            // A still of each slot for the preview grid: its largest picture.
            previews: Object.fromEntries(
              Object.entries(r.manifest.stills).map(([slot, s]) => [slot, largest(s.files)]),
            ),
            alt: Object.fromEntries(Object.entries(r.manifest.stills).map(([slot, s]) => [slot, s.alt])),
            altOrigin: Object.fromEntries(
              Object.entries(r.manifest.stills).flatMap(([slot, s]) => (s.altOrigin ? [[slot, s.altOrigin]] : [])),
            ),
            loops: r.manifest.speech.map((v) => {
              const [size, f] = Object.entries(v.files).sort(([a], [b]) => Number(b) - Number(a))[0]!;
              return {
                variant: v.variant,
                size: Number(size),
                webm: f.webm,
                sprite: f.sprite,
                columns: f.columns,
                rows: f.rows,
                frames: v.frames,
              };
            }),
            persona: r.manifest.persona ?? null,
          }
        : null;
    const pending =
      r?.pendingManifest && r.pendingVersion
        ? (() => {
            const there = new Set(files.filter((f) => f.version === r.pendingVersion).map((f) => f.name));
            const wanted = r.pendingManifest.files.map((f) => f.path);
            return {
              version: r.pendingVersion,
              draft: !!r.pendingManifest.draft,
              files: wanted.length,
              present: wanted.filter((n) => there.has(n)).length,
              missing: wanted.filter((n) => !there.has(n)),
            };
          })()
        : null;
    // Every slot the portal knows, for the page's grid; every language the platform has for content, for the texts.
    const registry = {
      slots: slots.SLOTS.map((s) => ({
        key: s.key,
        group: s.group,
        sizes: s.sizes,
        scale: s.scale,
        png: s.png,
        fallbacks: slots.fallbacks(s.key),
      })),
      speech: [...slots.SPEECH_VARIANTS],
      languages: CONTENT_LANGUAGES.map((code) => ({ code, name: languageName(code), deepl: !!deeplTarget(code) })),
      // The languages a new slot's default alt texts come in.
      altDefaults: [...slots.ALT_LANGUAGES],
    };
    const [deepl] = await sql<{ on: boolean }[]>`select exists (select 1 from platform_deepl) as on`;
    return {
      mascot: r ? { name: r.name, spokenName: r.spokenName, updatedAt: r.updatedAt.toISOString() } : null,
      live,
      pending,
      limits: LIMITS,
      registry,
      // Whether "Translate with DeepL" can work: the platform's DeepL key (AI → DeepL) and the key that opens it.
      deepl: (deepl?.on ?? false) && !!config.consoleKey,
    };
  };
}
