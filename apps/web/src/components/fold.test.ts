// Exercises a folded part's open state with server-rendered markup.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Fold } from "./fold";

const html = (props: { open?: boolean; defaultOpen?: boolean }) =>
  renderToStaticMarkup(createElement(Fold, { title: "row", ...props }, "fields"));

describe("a folded part's open state", () => {
  it("opens from defaultOpen on its first showing, and from open", () => {
    expect(html({ defaultOpen: true })).toMatch(/^<details open=""/);
    expect(html({ defaultOpen: false })).not.toMatch(/^<details open/);
    expect(html({ open: true })).toMatch(/^<details open=""/);
    expect(html({})).not.toMatch(/^<details open/);
  });

  it("a site assistant model row does not hang its open state on the typed model", () => {
    // A new row used open={!e.model}: the first typed letter closed it and took the focus away.
    const src = readFileSync(new URL("./site-assistant/models.tsx", import.meta.url), "utf8");
    const folds = [...src.matchAll(/<Fold\b[^>]*?\bopen=\{([^}]*)\}/g)].map((m) => m[1]);
    expect(folds).toEqual([]);
    expect(src).toContain("defaultOpen={!e.model}");
  });
});
