import Link from "next/link";
import type { ReactNode } from "react";
import { slug } from "@/lib/menu";
import { t } from "@/lib/i18n";

/**
 * The platform handbook's Markdown (docs/handbooks/platform/README.md says what it may hold): headings,
 * paragraphs, lists, tables, **bold**, `code`, links to the console's own pages and :::tip blocks. It
 * becomes React elements, never HTML, so a page can't run anything; whatever else it holds shows as text.
 * Laid out to be read, not scanned for: a list of "**Field:** what it does" becomes two columns, numbered
 * steps get round numbers, a tip or caution its title (handbook-page.tsx folds a page into its sections).
 */

/** A heading's id, as the README promises: lower case, dashes (lib/menu.ts, which the header's Help uses too). */
export { slug };

/** **bold**, `code` and [links](/path) within a line. */
export function inline(text: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined)
      out.push(
        <strong key={k} className="font-semibold text-slate-900">
          {inline(m[1], k)}
        </strong>,
      );
    else if (m[2] !== undefined)
      out.push(
        <code key={k} className="rounded bg-slate-100 px-1 py-0.5 text-[0.9em] text-slate-800">
          {m[2]}
        </code>,
      );
    // Only the console's own pages: anything else stays text.
    else if (m[4] !== undefined && /^\/[\w\-/]*(#[\w-]+)?$/.test(m[4]))
      out.push(
        <Link
          key={k}
          href={m[4]}
          className="font-medium text-brand-600 underline decoration-brand-200 underline-offset-2 hover:decoration-brand-600"
        >
          {inline(m[3] ?? "", k)}
        </Link>,
      );
    else out.push(m[0]);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** A picture on a line of its own: `![What it shows](images/<name>.jpg)` (apps/api/src/handbook.ts serves it). */
export const PICTURE_LINE = /^!\[([^\]]*)\]\(images\/([a-z0-9][a-z0-9-]*\.(?:jpg|png))\)\s*$/;

/** A list item that names a field, a button or a state first: "**Name:** what it does". */
export const LABELLED = /^\*\*([^*]+?):\*\*\s*(.*)$|^\*\*([^*]+?)\*\*:\s*(.*)$/;

const ASIDE = {
  tip: {
    tone: "border-teal-400 bg-teal-50 text-teal-950",
    mark: "text-teal-600",
    d: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z",
  },
  note: {
    tone: "border-sky-400 bg-sky-50 text-sky-950",
    mark: "text-sky-600",
    d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5M12 8h.01",
  },
  caution: {
    tone: "border-amber-400 bg-amber-50 text-amber-950",
    mark: "text-amber-600",
    d: "M12 4 2.5 20h19L12 4ZM12 10v4M12 17h.01",
  },
} as const;
type AsideKind = keyof typeof ASIDE;

/** A line drawing of 24×24, in the text's colour. */
function Mark({ d, className }: { d: string; className: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

/** Line i, or nothing past the end. */
const at = (lines: string[], i: number) => lines[i] ?? "";

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

/** A block that is one line: a heading, or a picture of the page (images/ beside the handbook, served by the API). */
function lineBlock(line: string, key: string): ReactNode {
  const heading = /^(#{2,4})\s+(.+)$/.exec(line);
  if (heading) return headingBlock((heading[1] ?? "").length, heading[2] ?? "", key);
  const picture = PICTURE_LINE.exec(line);
  if (!picture) return null;
  const src = `/api/handbook/images/${picture[2]}`;
  // Its text is its caption; a click shows it at full size.
  return (
    <figure key={key} className="my-5 rounded-xl border border-slate-200 bg-slate-50 p-2">
      <a href={src} target="_blank" rel="noreferrer" title={t("help.enlarge")}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the API serves it, behind the sign-in */}
        <img src={src} alt={picture[1]} loading="lazy" className="w-full rounded-lg border border-slate-200 bg-white" />
      </a>
      {picture[1] ? (
        <figcaption className="px-1 pt-2 text-center text-xs text-slate-500">{inline(picture[1], key)}</figcaption>
      ) : null}
    </figure>
  );
}

function headingBlock(level: number, title: string, key: string): ReactNode {
  const id = slug(title);
  if (level === 2)
    return (
      <h2 key={key} id={id} className="mt-8 scroll-mt-24 text-lg font-semibold text-slate-900">
        {inline(title, key)}
      </h2>
    );
  if (level === 3)
    return (
      <h3
        key={key}
        id={id}
        className="mt-8 mb-2 flex scroll-mt-24 items-center gap-2.5 text-base font-semibold text-slate-900"
      >
        <span aria-hidden="true" className="h-5 w-1 shrink-0 rounded-full bg-brand-500" />
        <span>{inline(title, key)}</span>
      </h3>
    );
  return (
    <h4
      key={key}
      id={id}
      className="mt-6 mb-1.5 scroll-mt-24 text-xs font-semibold tracking-wide text-slate-500 uppercase"
    >
      {inline(title, key)}
    </h4>
  );
}

/** :::tip, :::note or :::caution up to :::, with its kind's title and mark. */
function asideBlock(kind: AsideKind, body: string, key: string): ReactNode {
  const a = ASIDE[kind];
  return (
    <aside key={key} className={`my-5 rounded-r-xl border-l-4 px-4 py-3 text-sm ${a.tone}`}>
      <p className="mb-1 flex items-center gap-1.5 font-semibold">
        <Mark d={a.d} className={`size-4 ${a.mark}`} />
        {t(`help.aside.${kind}`)}
      </p>
      <div className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
        <Markdown text={body} />
      </div>
    </aside>
  );
}

/** The items of a list from line i on; a wrapped item's next lines are indented. */
function listItems(lines: string[], i: number, ordered: boolean): { items: string[]; next: number } {
  const items: string[] = [];
  const start = ordered ? /^\s*\d+\.\s+/ : /^\s*[-*]\s+/;
  while (i < lines.length && start.test(at(lines, i))) {
    let item = at(lines, i).replace(/^\s*(?:[-*]|\d+\.)\s+/, "");
    i++;
    while (i < lines.length && /^\s{2,}\S/.test(at(lines, i)) && !/^\s*(?:[-*]|\d+\.)\s+/.test(at(lines, i)))
      item += ` ${at(lines, i++).trim()}`;
    items.push(item);
  }
  return { items, next: i };
}

/** Numbered steps: a round number before each, as in the console's own setup steps. */
function stepsBlock(items: string[], key: string): ReactNode {
  return (
    <ol key={key} className="my-4 space-y-3">
      {items.map((x, n) => (
        <li key={n} className="flex gap-3">
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white"
          >
            {n + 1}
          </span>
          <div className="min-w-0 pt-0.5 leading-relaxed">{inline(x, `${key}-${n}`)}</div>
        </li>
      ))}
    </ol>
  );
}

/** "**Field:** what it does" in two columns, the name on the left; an item without a name spans both. */
function fieldsBlock(items: string[], key: string): ReactNode {
  return (
    <dl key={key} className="my-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
      {items.map((x, n) => {
        const m = LABELLED.exec(x);
        const k = `${key}-${n}`;
        return (
          <div key={n} className="grid gap-x-5 gap-y-0.5 px-4 py-2.5 sm:grid-cols-[minmax(8rem,13rem)_minmax(0,1fr)]">
            {m ? (
              <>
                <dt className="font-semibold text-slate-900">{inline(m[1] ?? m[3] ?? "", `${k}t`)}</dt>
                <dd className="leading-relaxed">{inline(m[2] ?? m[4] ?? "", k)}</dd>
              </>
            ) : (
              <dd className="leading-relaxed sm:col-span-2">{inline(x, k)}</dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}

function listBlock(items: string[], ordered: boolean, key: string): ReactNode {
  if (ordered) return stepsBlock(items, key);
  if (items.filter((x) => LABELLED.test(x)).length * 2 > items.length) return fieldsBlock(items, key);
  return (
    <ul key={key} className="my-3 list-disc space-y-1.5 pl-5 leading-relaxed marker:text-brand-500">
      {items.map((x, n) => (
        <li key={n}>{inline(x, `${key}-${n}`)}</li>
      ))}
    </ul>
  );
}

function tableBlock(head: string[], rows: string[][], key: string): ReactNode {
  return (
    <div key={key} className="my-5 overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50">
          <tr>
            {head.map((h, n) => (
              <th key={n} className="px-3 py-2 text-xs font-semibold tracking-wide text-slate-600 uppercase">
                {inline(h, `${key}h${n}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, rn) => (
            <tr key={rn}>
              {r.map((c, n) => (
                <td key={n} className="px-3 py-2 align-top leading-relaxed">
                  {inline(c, `${key}-${rn}-${n}`)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PIN = "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z";

/** A paragraph; "**Where:** …" is the way to the page, set apart with a pin. */
function paragraphBlock(text: string, key: string): ReactNode {
  const where = /^\*\*Where:\*\*\s*(.*)$/.exec(text);
  if (where)
    return (
      <p key={key} className="my-3 flex items-start gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-slate-800">
        <Mark d={PIN} className="mt-0.5 size-4 shrink-0 text-brand-500" />
        <span>
          <span className="font-semibold text-slate-900">{t("help.where")} </span>
          {inline(where[1] ?? "", key)}
        </span>
      </p>
    );
  return (
    <p key={key} className="my-3 leading-relaxed">
      {inline(text, key)}
    </p>
  );
}

const PARAGRAPH_ENDS = /^(#{2,4}\s|:::|!\[|\s*[-*]\s+|\s*\d+\.\s+|\s*\|)/;

/** The block that starts at line i, and the line after it. */
function block(lines: string[], i: number, key: string): { node: ReactNode; next: number } {
  const line = at(lines, i);
  const single = lineBlock(line, key);
  if (single) return { node: single, next: i + 1 };
  const aside = /^:::(tip|note|caution)\s*$/.exec(line);
  if (aside) {
    const body: string[] = [];
    let j = i + 1;
    while (j < lines.length && at(lines, j).trim() !== ":::") body.push(at(lines, j++));
    return { node: asideBlock(aside[1] as AsideKind, body.join("\n"), key), next: j + 1 };
  }
  if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
    const ordered = /^\s*\d+\./.test(line);
    const { items, next } = listItems(lines, i, ordered);
    return { node: listBlock(items, ordered, key), next };
  }
  if (line.trim().startsWith("|") && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? "")) {
    let j = i + 2;
    const rows: string[][] = [];
    while (j < lines.length && at(lines, j).trim().startsWith("|")) rows.push(cells(at(lines, j++)));
    return { node: tableBlock(cells(line), rows, key), next: j };
  }
  const para: string[] = [line.trim()];
  let j = i + 1;
  while (j < lines.length && at(lines, j).trim() && !PARAGRAPH_ENDS.test(at(lines, j)))
    para.push(at(lines, j++).trim());
  return { node: paragraphBlock(para.join(" "), key), next: j };
}

/** A page's blocks. */
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!at(lines, i).trim()) {
      i++;
      continue;
    }
    const { node, next } = block(lines, i, `b${i}`);
    blocks.push(node);
    i = next;
  }
  return <>{blocks}</>;
}
