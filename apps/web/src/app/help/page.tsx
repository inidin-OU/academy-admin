"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, card, field, Shell, Title, useData } from "@/components/shell";
import { slug } from "@/components/handbook";
import { HandbookPage } from "@/components/handbook-page";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

interface Page {
  id: string;
  title: string;
  area: string;
  markdown: string;
}
const load = () => api<{ pages: Page[] }>("/handbook");

/** Every heading's id on a page (## to ####), for links to a part of it. */
const anchors = (page: Page) => [...page.markdown.matchAll(/^#{2,4}\s+(.+)$/gm)].map((m) => slug(m[1]!));

/** A page's sections: the text under each `##`, for the search. */
function sections(page: Page) {
  return page.markdown.split(/\n(?=## )/).map((part) => {
    const heading = /^## (.+)$/m.exec(part)?.[1] ?? page.title;
    const text = part
      .replace(/^## .+$/m, "")
      .replace(/^:::.*$/gm, "")
      .replace(/[*`#|]/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    return { id: part.startsWith("## ") ? slug(heading) : "", heading, text };
  });
}

/**
 * Help: the platform handbook (docs/handbooks/platform), with the pages of the areas one's roles open,
 * as the API hands them out. A link /help#<page> or /help#<section> opens it; the search covers the
 * pages shown.
 */
/** The address's hash as text; a broken one (e.g. #%E0) as none. */
function hashText(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return "";
  }
}

export default function HelpPage() {
  return (
    <Shell>
      <HelpBody />
    </Shell>
  );
}

function HelpBody() {
  const { data, error } = useData(load);
  const pages = useMemo(() => data?.pages ?? [], [data]);
  const [current, setCurrent] = useState<string | null>(null);
  const shown = useRef<string | null>(null);
  const [query, setQuery] = useState("");

  // The anchor names a page, or a section of one: of the page shown, else the first page that has it.
  const follow = (anchor: string) => {
    const has = (p: Page) => anchors(p).includes(anchor);
    const page =
      pages.find((p) => p.id === anchor) ?? pages.find((p) => p.id === shown.current && has(p)) ?? pages.find(has);
    shown.current = page?.id ?? pages[0]?.id ?? null;
    setCurrent(shown.current);
    setTarget({ anchor: page && page.id !== anchor ? anchor : null });
  };
  // Once the page is drawn: to its top; a part of it opens and scrolls itself (HandbookPage).
  const [target, setTarget] = useState<{ anchor: string | null } | null>(null);
  useEffect(() => {
    if (target && !target.anchor) window.scrollTo(0, 0);
  }, [target, current]);
  useEffect(() => {
    if (!pages.length) return;
    follow(hashText());
    const onHash = () => {
      setQuery("");
      follow(hashText());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages]);

  const results = useMemo(() => {
    const words = query
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 1);
    if (!words.length) return [];
    return pages.flatMap((p) =>
      sections(p)
        .filter((s) => words.every((w) => `${s.heading} ${s.text}`.toLowerCase().includes(w)))
        .map((s) => {
          const at = Math.max(0, s.text.toLowerCase().indexOf(words[0]!) - 60);
          return {
            page: p,
            section: s,
            excerpt: `${at ? "… " : ""}${s.text.slice(at, at + 180)}${s.text.length > at + 180 ? " …" : ""}`,
          };
        }),
    );
  }, [query, pages]);

  const page = pages.find((p) => p.id === current);
  const open = (anchor: string) => {
    setQuery("");
    if (window.location.hash.slice(1) === anchor) follow(anchor);
    else window.location.hash = anchor;
  };

  return (
    <>
      <Title title={t("help.title")} intro={t("help.intro")} />
      <Alert text={error} />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("help.search")}
        aria-label={t("help.search")}
        className={`${field} w-full max-w-sm`}
      />
      {query.trim() ? (
        <section className={`${card} p-5`}>
          <p className="text-sm text-slate-500">{t("help.results", { count: results.length })}</p>
          <ul className="mt-2 divide-y divide-slate-100">
            {results.map((r) => (
              <li key={`${r.page.id}/${r.section.id}`} className="py-2">
                <button type="button" onClick={() => open(r.section.id || r.page.id)} className="text-left">
                  <span className="font-medium text-brand-600 hover:underline">{r.section.heading}</span>
                  <span className="ml-2 text-xs text-slate-400">{r.page.title}</span>
                  <span className="mt-0.5 block text-sm text-slate-600">{r.excerpt}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <nav aria-label={t("help.contents")} className="lg:sticky lg:top-24 lg:self-start">
            <p className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">{t("help.contents")}</p>
            <ul className="space-y-0.5 text-sm">
              {pages.map((p) => (
                <li key={p.id}>
                  <a
                    href={`#${p.id}`}
                    aria-current={p.id === current ? "page" : undefined}
                    className={`block rounded-lg px-3 py-1.5 ${p.id === current ? "bg-slate-100 font-semibold text-brand-600" : "text-slate-600 hover:bg-slate-50 hover:text-brand-600"}`}
                  >
                    {p.title}
                  </a>
                  {p.id === current && (
                    <ul className="mt-0.5 mb-1 ml-3 space-y-0.5 border-l border-slate-200 pl-3">
                      {sections(p)
                        .filter((s) => s.id)
                        .map((s) => (
                          <li key={s.id}>
                            <a href={`#${s.id}`} className="block py-0.5 text-slate-500 hover:text-brand-600">
                              {s.heading}
                            </a>
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </nav>
          {page && <HandbookPage key={page.id} title={page.title} markdown={page.markdown} target={target} />}
        </div>
      )}
    </>
  );
}
