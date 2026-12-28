"use client";

/** The operator's brand in the header and on the sign-in page: its product name and logo, asked once per page load. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";

/** The operator's product name and logo (the Operator page), as /api/brand gives them to every team member. */
export interface Brand {
  productName: string | null;
  logo: { width: number | null; height: number | null; alt: string | null; updatedAt: string | null } | null;
}

// Asked once per page load: the header is drawn again on every page, and the brand rarely changes.
let asked: Promise<Brand | null> | null = null;
// swallow-ok: without the brand the header shows the default name
const brandOnce = () => (asked ??= api<Brand>("/brand").catch(() => null));

/** The product name as plain text in the brand's colour; the sign-in page shows only this. */
export function BrandText({ name, size = 32 }: { name?: string | null; size?: number }) {
  return (
    <span
      className="shrink-0 font-bold tracking-tight whitespace-nowrap text-brand-600"
      style={{ fontSize: Math.round(size * 0.6), lineHeight: `${size}px` }}
    >
      {name || t("brand.name")}
    </span>
  );
}

/**
 * The header's brand after sign-in: the operator's logo when one is set, else its product name as
 * text. `size` is the height in pixels. Until the answer comes, and without one, the text shows.
 */
export function BrandLogo({ href, size = 32 }: { href?: string; size?: number }) {
  const [brand, setBrand] = useState<Brand | null>(null);
  useEffect(() => {
    let live = true;
    void brandOnce().then((b) => {
      if (live) setBrand(b);
    });
    return () => {
      live = false;
    };
  }, []);
  const logo = brand?.logo;
  const width = Math.round((logo?.width && logo.height ? logo.width / logo.height : 3) * size);
  const alt = logo?.alt || brand?.productName || t("brand.name");
  const src = `/api/brand/logo?v=${encodeURIComponent(logo?.updatedAt ?? "")}`;
  // A plain img: the console's own API serves the logo, nothing for next/image to optimise.
  // eslint-disable-next-line @next/next/no-img-element
  const img = <img src={src} width={width} height={size} alt={alt} className="shrink-0" />;
  const mark = logo ? img : <BrandText name={brand?.productName} size={size} />;
  return href ? (
    <Link href={href} className="flex shrink-0 items-center rounded-md">
      {mark}
    </Link>
  ) : (
    mark
  );
}
