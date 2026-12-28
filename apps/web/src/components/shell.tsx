"use client";

/**
 * The console's frame and what every page takes from it: the header, the menu of the areas one's roles
 * open, who is signed in, the shared hooks, alert, title and class strings. The frame's parts (rail,
 * header buttons, account menu, the menu's pieces) and the hooks and class strings sit in components/shell/.
 */
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { type MessageKey, t } from "@/lib/i18n";
import { BrandLogo } from "@/components/brand";
import { Icon } from "@/components/icons";
import { MaintenanceBar } from "@/components/maintenance-bar";
import { PageSearch, type PageItem } from "@/components/page-search";
import { GROUPS, helpFor, OWN_PAGES, present, type Need, type Page } from "@/lib/menu";
import { More } from "@/components/parts";
import { AccountMenu } from "./shell/account-menu";
import { MeContext, withZone, type Me } from "./shell/context";
import { useFolded } from "./shell/folded";
import { FoldToggle, MenuToggle, MobileMenu } from "./shell/header";
import { activeHref, label, type Group, type NavState } from "./shell/nav";
import { Rail } from "./shell/rail";
import { TONES } from "./shell/tones";

export { useMe } from "./shell/context";
export { useData, useMay } from "./shell/data";
export { button, card, danger, field, heading, number, quiet } from "./shell/styles";
export { when } from "@/lib/dates";
export { bytes } from "@/lib/bytes";

/**
 * The groups with the pages one's roles open and the installation has: pinned first, then alphabetical;
 * a page under one not shown stands alone.
 */
function menuOf(opens: (fn: string) => boolean, lacks: ReadonlySet<Need>): Group[] {
  return GROUPS.map((g) => {
    const pages = g.pages.filter((p) => (opens(p.fn) || !!p.also?.some(opens)) && present(p, lacks));
    const tops = pages.filter((p) => !p.under || !pages.some((q) => q.href === p.under));
    const entries = tops
      .map((p) => ({ ...p, children: pages.filter((c) => c.under === p.href) }))
      .sort((a, b) => Number(!!b.pin) - Number(!!a.pin) || label(a).localeCompare(label(b), "en"));
    return { group: g.group, icon: g.icon, entries };
  }).filter((g) => g.entries.length);
}

/** A text kept under `key`, or nothing when there is none. */
function textOr(key: string) {
  const text = t(key as MessageKey);
  return text === key ? "" : text;
}

/**
 * What the header's search finds: the menu's pages one's roles open (so the search opens no more than
 * the menu), the tabs of those pages, and the own pages everyone signed in has (Help, Account, MCP access).
 */
function searchItems(groups: Group[]): PageItem[] {
  const items: PageItem[] = [];
  const add = (p: Page, area: string, trail: string[]) => {
    const chip = TONES[area]!.chip;
    items.push({
      href: p.href,
      title: label(p),
      trail,
      keywords: textOr(`search.keywords.${p.key}`),
      about: t(p.about),
      icon: p.icon,
      chip,
    });
    for (const k of p.tabs?.keys ?? [])
      items.push({
        href: `${p.href}#${k}`,
        title: t(`${p.tabs!.of}.${k}` as MessageKey),
        trail: [...trail, label(p)],
        keywords: "",
        about: "",
        icon: p.icon,
        chip,
      });
  };
  for (const g of groups) {
    const area = t(`menu.${g.group}` as MessageKey);
    for (const e of g.entries) {
      add(e, g.group, [area]);
      for (const c of e.children) add(c, g.group, [area, label(e)]);
    }
  }
  for (const p of OWN_PAGES)
    items.push({
      href: p.href,
      title: t(`shell.${p.key}`),
      trail: p.key === "help" ? [] : [t("shell.yourAccount")],
      keywords: textOr(`search.keywords.${p.key}`),
      about: t(p.about),
      icon: p.icon,
      chip: "bg-slate-100 text-slate-600",
    });
  return items;
}

/** The console's frame: the Academy's header with who is signed in, the rail of the areas their roles open, and the page. */
export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // The area picked in the rail; when none is, the one of the open page.
  const [picked, setPicked] = useState<string | null>(null);
  // Folded: the area whose pages float beside the rail.
  const [flyout, setFlyout] = useState<string | null>(null);
  // Entries with pages under them, unfolded or folded by hand (otherwise unfolded while one of their pages is open).
  const [unfolded, setUnfolded] = useState<Record<string, boolean>>({});
  const [folded, toggleFolded] = useFolded(me?.staff.id);
  // The parts this installation lacks (lib/menu.ts, Need): their pages leave the menu and the search.
  const [lacks, setLacks] = useState<ReadonlySet<Need>>(() => new Set());
  const readsAi = me?.areas.includes("ai") ?? false;

  useEffect(() => {
    api<Me>("/me").then(withZone(setMe), (err: unknown) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) router.replace("/login");
    });
  }, [router]);
  // Without the website's schema the website assistant's API answers available: false. Any other
  // answer, an error among them, keeps the page in the menu: the page itself says what is wrong.
  useEffect(() => {
    if (!readsAi) return;
    let live = true;
    api<{ available: boolean }>("/site-assistant").then(
      (v) => {
        if (live && v.available === false) setLacks(new Set(["site"]));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [readsAi]);
  useEffect(() => {
    setMenuOpen(false);
    setPicked(null);
    setFlyout(null);
  }, [path]);

  // A sign-out the API didn't confirm leaves the session alive: the page says so and stays (the console's ADR 0049).
  // An answer of 401 means the session had ended already.
  async function signOut() {
    try {
      await api("/auth/logout", {});
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        window.alert(t("shell.signOutFailed"));
        return;
      }
    }
    router.replace("/login");
  }

  if (!me) return null;
  const opens = (fn: string) => me.permissions.includes(fn);
  const groups = menuOf(opens, lacks);
  const active = activeHref(groups, path);
  const nav: NavState = { active, unfolded, setUnfolded };

  return (
    <MeContext.Provider value={me}>
      <div className="flex min-h-dvh">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
        >
          {t("shell.skipToContent")}
        </a>
        <Rail
          groups={groups}
          folded={folded}
          picked={picked}
          setPicked={setPicked}
          flyout={flyout}
          setFlyout={setFlyout}
          {...nav}
        />
        <div className="app-canvas flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
            <div className="flex h-16 items-center gap-3 px-4 lg:px-10">
              <MenuToggle open={menuOpen} onToggle={() => setMenuOpen((o) => !o)} />
              <FoldToggle folded={folded} onToggle={toggleFolded} />
              <BrandLogo href="/" size={32} />
              <span className="hidden h-7 w-px bg-slate-200 sm:block" aria-hidden />
              <span className="shrink-0 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
                <span className="hidden sm:inline">{t("shell.platformAdmin")}</span>
                <span className="sm:hidden">{t("shell.platformAdminShort")}</span>
              </span>
              {/* The search: a field on a wide screen, a button on a tablet; a phone's header has no room left, there it heads the menu. */}
              <div className="hidden min-w-0 flex-1 justify-end sm:flex lg:justify-center lg:px-2">
                <PageSearch items={searchItems(groups)} />
              </div>
              <div className="ml-auto flex items-center gap-3 sm:ml-0">
                <Link
                  href={helpFor(path)}
                  aria-label={t("shell.help")}
                  aria-current={path === "/help" ? "page" : undefined}
                  className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-slate-100 ${path === "/help" ? "text-brand-600" : "text-slate-600 hover:text-brand-600"}`}
                >
                  <Icon name="help" />
                  <span className="hidden sm:inline">{t("shell.help")}</span>
                </Link>
                <AccountMenu staff={me.staff} path={path} onSignOut={() => void signOut()} />
              </div>
            </div>
            {menuOpen && (
              <MobileMenu
                groups={groups}
                search={<PageSearch items={searchItems(groups)} inMenu onGo={() => setMenuOpen(false)} />}
                nav={nav}
              />
            )}
          </header>
          <main id="main" className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 sm:py-8 lg:px-10">
            {me.watches && <MaintenanceBar />}
            {children}
          </main>
        </div>
      </div>
    </MeContext.Provider>
  );
}

/** An error's text in red, or nothing when there is none. */
export function Alert({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      {text}
    </p>
  ) : null;
}

/**
 * A page's name and intro. The intro shows its first sentence and a "more" for the rest, so every page
 * starts with its parts and not with a paragraph. `actions` sit on the right (add, fetch now).
 */
export function Title({
  title,
  intro,
  actions,
  meta,
}: {
  title: string;
  intro?: string;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
      <div className="min-w-[min(20rem,100%)] flex-1">
        <h1 className="text-2xl font-bold tracking-tight text-brand-600 sm:text-3xl">{title}</h1>
        {meta && <div className="mt-1 text-sm text-slate-500">{meta}</div>}
        {intro && <More text={intro} className="mt-1.5 max-w-3xl text-slate-500" />}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
