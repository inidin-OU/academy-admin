"use client";

import { useEffect, useMemo, useState } from "react";
import { inline, Markdown, slug } from "@/components/handbook";
import { t } from "@/lib/i18n";

/** A page's `##` part: its id (the heading's anchor), title and text, and the anchors under it. */
export interface Section {
  id: string;
  title: string;
  body: string;
  anchors: string[];
}

/** A page split at its `##` headings: the text before the first one, then the sections. */
export function splitSections(markdown: string): { intro: string; sections: Section[] } {
  const parts = markdown.replace(/\r\n/g, "\n").split(/\n(?=## )/);
  const intro = parts[0]?.startsWith("## ") === false ? (parts.shift() ?? "") : "";
  const sections = parts.map((part) => {
    const title = (/^## (.+)$/m.exec(part)?.[1] ?? "").trim();
    const body = part.replace(/^## .+\n?/, "");
    const anchors = [...body.matchAll(/^#{3,4}\s+(.+)$/gm)].map((m) => slug(m[1] ?? ""));
    return { id: slug(title), title, body, anchors };
  });
  return { intro, sections };
}

/** The words of a line without its marks: **bold**, `code` and [links](…). */
const plain = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*`]/g, "")
    .trim();

/**
 * What a folded section shows under its title: the headings in it, else its first sentence (a picture,
 * a list or a tip doesn't make one).
 */
export function summaryOf(body: string): string {
  const parts = [...body.matchAll(/^###\s+(.+)$/gm)].map((m) => plain(m[1] ?? ""));
  if (parts.length > 1) return parts.join(" · ");
  const lines = body.split("\n");
  const { start, end } = firstParagraph(lines);
  if (start < 0) return parts.join(" · ");
  const text = plain(lines.slice(start, end).join(" ").replace(/\s+/g, " "));
  const stop = text.search(/\.(\s|$)/);
  let sentence = stop > 0 ? text.slice(0, stop + 1) : text;
  // "… come together here:" says what follows: the names of the list after it.
  if (sentence.endsWith(":")) sentence = `${sentence} ${listNames(lines, end).join(", ")}`.trim();
  return sentence.length > 180 ? `${sentence.slice(0, 177)}…` : sentence;
}

const NOT_TEXT = /^(\s|#|!\[|:::|[-*|]\s|\d+\.\s|\*\*Where:\*\*)/;

/** The lines of the first paragraph of plain text: not a heading, picture, list, table or tip. */
function firstParagraph(lines: string[]): { start: number; end: number } {
  let aside = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? "";
    // A tip's text isn't the section's.
    if (l.startsWith(":::")) aside = l.trim() !== ":::";
    if (aside || !l.trim() || NOT_TEXT.test(l)) continue;
    let end = i + 1;
    while ((lines[end] ?? "").trim() && !NOT_TEXT.test(lines[end] ?? "")) end++;
    return { start: i, end };
  }
  return { start: -1, end: -1 };
}

/** The names of the list right after line `from`: each item's bold name, else its first words. */
function listNames(lines: string[], from: number): string[] {
  const names: string[] = [];
  for (let i = from; i < lines.length && names.length < 6; i++) {
    const line = lines[i] ?? "";
    const text = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line)?.[1];
    if (text === undefined) {
      if (names.length && !/^\s/.test(line)) break;
      continue;
    }
    const bold = /^\*\*([^*]+?):?\*\*/.exec(text)?.[1];
    names.push(bold ? bold.replace(/:$/, "") : plain(text).split(" ").slice(0, 5).join(" "));
  }
  return names;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className={`mt-1 size-5 shrink-0 text-slate-400 transition-transform ${open ? "rotate-90" : ""}`}
    >
      <path
        fill="currentColor"
        d="M7.2 4.7a1 1 0 0 1 1.4 0l4.6 4.6a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 1 1-1.4-1.4L11.1 10 7.2 6.1a1 1 0 0 1 0-1.4Z"
      />
    </svg>
  );
}

function SectionCard({
  section,
  number,
  open,
  onToggle,
}: {
  section: Section;
  number: number;
  open: boolean;
  onToggle: () => void;
}) {
  const summary = useMemo(() => summaryOf(section.body), [section.body]);
  return (
    <section
      id={section.id}
      className={`scroll-mt-24 rounded-2xl border bg-white shadow-sm ${open ? "border-brand-200" : "border-slate-200"}`}
    >
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${section.id}-text`}
          onClick={onToggle}
          className="flex w-full items-start gap-3 rounded-2xl px-4 py-3.5 text-left hover:bg-slate-50 sm:px-5"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-bold text-brand-600">
            {number}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-slate-900">{inline(section.title, section.id)}</span>
            {!open && summary && <span className="mt-0.5 block text-sm text-slate-500">{summary}</span>}
          </span>
          <Chevron open={open} />
        </button>
      </h2>
      {open && (
        <div
          id={`${section.id}-text`}
          className="border-t border-slate-100 px-4 pt-1 pb-5 text-[15px] text-slate-700 sm:px-6"
        >
          <Markdown text={section.body} />
        </div>
      )}
    </section>
  );
}

/**
 * A handbook page to read: its title and opening text, then each `##` section as a card of its own,
 * folded to its title and first sentence, so where one part ends and the next begins is plain. A link
 * to a section or a heading in it (`target`) opens that section and goes there.
 */
export function HandbookPage({
  title,
  markdown,
  target,
}: {
  title: string;
  markdown: string;
  target: { anchor: string | null } | null;
}) {
  const { intro, sections } = useMemo(() => splitSections(markdown), [markdown]);
  const holding = (anchor: string | null | undefined) =>
    anchor ? sections.find((s) => s.id === anchor || s.anchors.includes(anchor))?.id : undefined;
  // A page of one section has nothing to fold; a link opens the section it points into.
  const [opened, setOpened] = useState<Set<string>>(() => {
    const first = sections.length === 1 ? sections[0]?.id : holding(target?.anchor);
    return new Set(first ? [first] : []);
  });
  // A new link opens its section in the same render, so the heading is there to scroll to.
  const [linked, setLinked] = useState(target);
  if (target !== linked) {
    setLinked(target);
    const id = holding(target?.anchor);
    if (id && !opened.has(id)) setOpened(new Set([...opened, id]));
  }
  useEffect(() => {
    if (target?.anchor) document.getElementById(target.anchor)?.scrollIntoView();
  }, [target]);

  const all = sections.length > 0 && sections.every((s) => opened.has(s.id));
  const toggle = (id: string) =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <article className="min-w-0 space-y-3">
      <header className="rounded-2xl border border-slate-200 bg-white p-5 text-[15px] text-slate-700 shadow-sm sm:p-6">
        <h2 className="text-2xl font-bold text-slate-900">{title}</h2>
        <div className="[&>*:last-child]:mb-0">
          <Markdown text={intro} />
        </div>
      </header>
      {sections.length > 1 && (
        <div className="flex items-center justify-between px-1 pt-2">
          <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
            {t("help.sections", { count: sections.length })}
          </p>
          <button
            type="button"
            onClick={() => setOpened(new Set(all ? [] : sections.map((s) => s.id)))}
            className="text-sm font-medium text-brand-600 hover:underline"
          >
            {all ? t("help.closeAll") : t("help.openAll")}
          </button>
        </div>
      )}
      {sections.map((s, n) => (
        <SectionCard key={s.id} section={s} number={n + 1} open={opened.has(s.id)} onToggle={() => toggle(s.id)} />
      ))}
    </article>
  );
}
