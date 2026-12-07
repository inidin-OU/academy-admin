import { createHash } from "node:crypto";
import sanitizeHtml from "sanitize-html";
import type { Sql } from "./db.js";

/*
 * The platform's Termly policies, kept in the database (the portal's ADR 0275). The console fetches a
 * linked policy from Termly's public API (the one Termly's own viewer reads, no key) when it is
 * saved, on request and once a day, cleans the HTML down to plain structure and writes a row into
 * `legal_document_texts` whenever the text changed. The portal and the marketing site show the
 * newest row in their own styles and link Termly's viewer as the source. A failed fetch keeps the
 * last good text and records the error on the document.
 */

/** How long a text stays good before the console looks at Termly again. */
export const CHECK_EVERY_HOURS = 24;
const TIMEOUT_MS = 20_000;
/** Termly's answers are a few hundred KB at most; more is no policy. */
const MAX_BYTES = 4 * 1024 * 1024;
/** A cleaned text shorter than this lost its content (a changed format at Termly): keep the last good one. */
const MIN_TEXT = 40;

export interface TermlyPolicy {
  name: string;
  locale: string;
  locales: string[];
  version: number | null;
  releasedAt: string | null;
  html: string;
}

export class TermlyError extends Error {
  constructor(
    readonly code: "termly_not_found" | "termly_unreachable" | "termly_unexpected",
    message: string,
  ) {
    super(message);
  }
}

const LOCALE = /^[a-z]{2}(-[a-z]{2})?$/;
const locale = (v: unknown) => (typeof v === "string" && LOCALE.test(v.toLowerCase()) ? v.toLowerCase() : null);

async function getJson(base: string, path: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      headers: { accept: "application/json", "user-agent": "AcademyAdmin/1.0 (legal texts)" },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new TermlyError("termly_unreachable", `Termly can't be reached: ${(err as Error).message}`.slice(0, 300));
  }
  if (res.status === 404) throw new TermlyError("termly_not_found", "Termly knows no published policy with this id");
  if (!res.ok) throw new TermlyError("termly_unreachable", `Termly answered ${res.status}`);
  const body = await res.text();
  if (body.length > MAX_BYTES) throw new TermlyError("termly_unexpected", "Termly's answer is too large");
  try {
    const json = JSON.parse(body) as unknown;
    if (json && typeof json === "object" && !Array.isArray(json)) return json as Record<string, unknown>;
  } catch {
    // Below.
  }
  throw new TermlyError("termly_unexpected", "Termly's answer isn't the expected JSON");
}

/** A published policy from Termly: its facts and its HTML in the policy's own language (no translation). */
export async function fetchTermlyPolicy(base: string, id: string): Promise<TermlyPolicy> {
  const path = `/v1/consumer/policies/${encodeURIComponent(id)}`;
  const meta = await getJson(base, path);
  if (meta.total_published_count === 0 || meta.expired === true)
    throw new TermlyError("termly_not_found", "The policy isn't published at Termly");
  const content = await getJson(base, `${path}/content`);
  if (typeof content.content !== "string" || !content.content.trim())
    throw new TermlyError("termly_unexpected", "Termly sent no text");
  const released =
    typeof meta.released_date === "string" && !Number.isNaN(Date.parse(meta.released_date))
      ? new Date(meta.released_date).toISOString()
      : null;
  const offered = Array.isArray(content.created_locales)
    ? content.created_locales
    : Array.isArray(meta.created_locales)
      ? meta.created_locales
      : [];
  return {
    name: typeof meta.name === "string" && meta.name.trim() ? meta.name.trim().slice(0, 300) : "Policy",
    locale: locale(content.locale) ?? "en",
    locales: [...new Set(offered.map(locale).filter((l): l is string => !!l))].sort(),
    version:
      typeof meta.document_version === "number" && Number.isInteger(meta.document_version)
        ? meta.document_version
        : null,
    releasedAt: released,
    html: content.content,
  };
}

const ID_PREFIX = "legal-";
const anchor = (v: string) => ID_PREFIX + v.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);

/**
 * Termly's HTML as plain structure: headings, paragraphs, lists, tables, links and emphasis. Its
 * styles, classes, template tags (`<bdt>`) and spans go; its own title goes (the page shows its own
 * heading); ids get a prefix so they can't clash with the page's, and in-page links follow them;
 * other links open in a new tab. Only http(s), mailto and in-page links stay.
 */
export function cleanTermlyHtml(raw: string): string {
  const html = sanitizeHtml(raw, {
    allowedTags: [
      "termly-title",
      "h2",
      "h3",
      "h4",
      "p",
      "div",
      "br",
      "strong",
      "b",
      "em",
      "i",
      "u",
      "ul",
      "ol",
      "li",
      "a",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
    ],
    allowedAttributes: { a: ["href", "id", "target", "rel"], "*": ["id"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesAppliedToAttributes: ["href"],
    allowProtocolRelative: false,
    // Text inside these goes with them: Termly's style blocks.
    nonTextTags: ["style", "script", "textarea", "option", "noscript", "title"],
    transformTags: {
      "*": (tagName, attribs) => {
        if (attribs["data-custom-class"] === "title") return { tagName: "termly-title", attribs: {} };
        const out: Record<string, string> = {};
        if (attribs.id) out.id = anchor(attribs.id);
        const tag = tagName === "h1" ? "h2" : tagName;
        if (tag === "a" && attribs.href) {
          const href = attribs.href.trim();
          if (href.startsWith("#")) out.href = "#" + anchor(href.slice(1));
          else {
            out.href = href;
            if (/^https?:/i.test(href)) Object.assign(out, { target: "_blank", rel: "noopener noreferrer" });
          }
        }
        if (tag === "a" && attribs.name && !out.id) out.id = anchor(attribs.name);
        return { tagName: tag, attribs: out };
      },
    },
    // Blocks with nothing to read in them (Termly's spacers); the text counted includes the block's children.
    exclusiveFilter: (frame) =>
      ["div", "p", "strong", "b", "em", "i", "u", "li", "h2", "h3", "h4"].includes(frame.tag) &&
      !frame.text.trim() &&
      !frame.mediaChildren.length,
  });
  return (
    html
      // Termly's own title (renamed above): the page shows its own heading.
      .replace(/<termly-title>[\s\S]*?<\/termly-title>/g, "")
      // A heading Termly put inside emphasis stands on its own.
      .replace(/<(strong|b|em)>\s*(<h[234][^>]*>[\s\S]*?<\/h[234]>)\s*<\/\1>/g, "$2")
      // Emphasis around nothing, and blocks left empty by it.
      .replace(/<(strong|b|em|i|u)>\s*<\/\1>/g, "")
      .replace(/<div>\s*<\/div>/g, "")
      .replace(/(<br \/>\s*){3,}/g, "<br /><br />")
      .replace(/^(\s*<br \/>)+|(<br \/>\s*)+$/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

export interface FetchOutcome {
  key: string;
  termlyId: string;
  ok: boolean;
  /** Whether the text differed from the newest one kept (a new row). */
  changed?: boolean;
  error?: string;
}

/** Fetches one document's policy and keeps its text; records the outcome on the document. */
async function refreshOne(sql: Sql, base: string, key: string, termlyId: string): Promise<FetchOutcome> {
  try {
    const policy = await fetchTermlyPolicy(base, termlyId);
    const html = cleanTermlyHtml(policy.html);
    if (html.replace(/<[^>]+>/g, "").trim().length < MIN_TEXT)
      throw new TermlyError("termly_unexpected", "Termly's text came out empty after cleaning");
    const hash = createHash("sha256").update(html).digest("hex");
    const [row] = await sql<{ inserted: boolean }[]>`
      insert into legal_document_texts (termly_id, locale, locales, name, document_version, released_at, html, content_hash)
      values (${termlyId}, ${policy.locale}, ${policy.locales}, ${policy.name}, ${policy.version}, ${policy.releasedAt}, ${html}, ${hash})
      on conflict (termly_id, content_hash) do update set checked_at = now(), locales = excluded.locales,
        name = excluded.name, document_version = excluded.document_version, released_at = excluded.released_at
      returning (xmax = 0) as inserted`;
    await sql`update legal_documents set checked_at = now(), check_error = null where key = ${key} and termly_id = ${termlyId}`;
    return { key, termlyId, ok: true, changed: !!row?.inserted };
  } catch (err) {
    const message = (err instanceof TermlyError ? err.message : `Fetching failed: ${(err as Error).message}`).slice(
      0,
      500,
    );
    await sql`update legal_documents set checked_at = now(), check_error = ${message} where key = ${key} and termly_id = ${termlyId}`;
    return { key, termlyId, ok: false, error: message };
  }
}

/**
 * Fetches the policies of the documents set to Termly: the given keys or all of them (on request,
 * synced or not), or (`due`) the synced ones not looked at in the last day (portal ADR 0280: sync
 * off keeps the last fetched text). One at a time, so Termly sees no burst.
 */
export async function refreshLegalTexts(
  sql: Sql,
  base: string,
  which: { keys: string[] } | "all" | "due",
): Promise<FetchOutcome[]> {
  const rows = await sql<{ key: string; termlyId: string }[]>`
    select key, termly_id from legal_documents
    where source = 'termly' and termly_id is not null and ${
      which === "all"
        ? sql`true`
        : which === "due"
          ? sql`sync and (checked_at is null or checked_at < now() - make_interval(hours => ${CHECK_EVERY_HOURS}))`
          : sql`key = any(${which.keys})`
    }
    order by key`;
  const out: FetchOutcome[] = [];
  for (const r of rows) out.push(await refreshOne(sql, base, r.key, r.termlyId));
  return out;
}

/** Each document's state for the console's page: when it was last looked at, what came of it, the text kept. */
export async function legalTextStatus(sql: Sql): Promise<
  Record<
    string,
    {
      checkedAt: string | null;
      error: string | null;
      text: {
        name: string;
        version: number | null;
        releasedAt: string | null;
        fetchedAt: string;
        checkedAt: string;
        length: number;
      } | null;
    }
  >
> {
  const rows = await sql<
    {
      key: string;
      checkedAt: Date | null;
      checkError: string | null;
      name: string | null;
      documentVersion: number | null;
      releasedAt: Date | null;
      fetchedAt: Date | null;
      textCheckedAt: Date | null;
      length: number | null;
    }[]
  >`
    select d.key, d.checked_at, d.check_error, t.name, t.document_version, t.released_at, t.fetched_at, t.checked_at as text_checked_at, length(t.html) as length
    from legal_documents d
    left join lateral (select * from legal_document_texts x where x.termly_id = d.termly_id order by x.checked_at desc, x.id desc limit 1) t on true
    where d.source = 'termly'`;
  return Object.fromEntries(
    rows.map((r) => [
      r.key,
      {
        checkedAt: r.checkedAt?.toISOString() ?? null,
        error: r.checkError,
        text: r.fetchedAt
          ? {
              name: r.name!,
              version: r.documentVersion,
              releasedAt: r.releasedAt?.toISOString() ?? null,
              fetchedAt: r.fetchedAt.toISOString(),
              checkedAt: r.textCheckedAt!.toISOString(),
              length: r.length ?? 0,
            }
          : null,
      },
    ]),
  );
}

/**
 * The daily look at Termly: every hour, the documents whose last look is a day old. Two looks at
 * once (a second console process) do no harm: the same text is the same row.
 */
export function startLegalTextRefresh(
  sql: Sql,
  base: string,
  log: { error(obj: unknown, msg?: string): void },
  everyMs = 3_600_000,
): () => void {
  let running: Promise<unknown> | undefined;
  const tick = () => {
    running ??= refreshLegalTexts(sql, base, "due")
      .then((out) => {
        for (const o of out)
          if (!o.ok) log.error({ key: o.key, termlyId: o.termlyId, error: o.error }, "legal text fetch failed");
      })
      .catch((err: unknown) => log.error({ err }, "legal text refresh failed"))
      .finally(() => (running = undefined));
  };
  const first = setTimeout(tick, 30_000);
  const timer = setInterval(tick, everyMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
