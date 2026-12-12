/**
 * Debian's version order (deb-version(7)), for the security watch on the servers' own packages (ADR 0027): is the
 * version an advisory names as fixed at most the one apt offers? epoch:upstream-revision, compared part by part;
 * in the text parts "~" sorts before everything, even the end, and letters before other characters.
 */

/** A character's weight in the text parts: "~" lowest, then the end, letters, then everything else. */
const weight = (c: string | undefined): number => {
  if (c === undefined) return 0;
  if (c === "~") return -1;
  if (/[A-Za-z]/.test(c)) return c.charCodeAt(0);
  return c.charCodeAt(0) + 256;
};

/** A part split into its runs: each a text (maybe empty) and the digits after it (maybe none). */
function runs(part: string): [string, string][] {
  const out: [string, string][] = [];
  for (const m of part.matchAll(/(\D*)(\d*)/g)) {
    if (!m[0]) break;
    out.push([m[1] ?? "", m[2] ?? ""]);
  }
  return out;
}

/** Two texts character by character, by weight; the shorter one ends with weight 0. */
function compareText(a: string, b: string): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = weight(a[i]) - weight(b[i]);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** Two digit runs as numbers (none counts as 0). */
const compareNumber = (a: string, b: string) => {
  const x = BigInt(a || "0");
  const y = BigInt(b || "0");
  return x === y ? 0 : x < y ? -1 : 1;
};

/** One part (upstream or revision): its runs in turn, the text first, then the digits as a number. */
function comparePart(a: string, b: string): number {
  const x = runs(a);
  const y = runs(b);
  for (let k = 0; k < Math.max(x.length, y.length); k++) {
    const [ta = "", na = ""] = x[k] ?? [];
    const [tb = "", nb = ""] = y[k] ?? [];
    const d = compareText(ta, tb) || compareNumber(na, nb);
    if (d) return d;
  }
  return 0;
}

/** Splits a version into its epoch, upstream version and revision. */
function parts(v: string): [bigint, string, string] {
  const colon = v.indexOf(":");
  const epoch = colon > 0 && /^\d+$/.test(v.slice(0, colon)) ? BigInt(v.slice(0, colon)) : 0n;
  const rest = colon > 0 ? v.slice(colon + 1) : v;
  const dash = rest.lastIndexOf("-");
  return dash > 0 ? [epoch, rest.slice(0, dash), rest.slice(dash + 1)] : [epoch, rest, ""];
}

/** Below zero when a is older than b, zero when they are the same version, above zero when a is newer. */
export function compareDebian(a: string, b: string): number {
  const [ea, ua, ra] = parts(a);
  const [eb, ub, rb] = parts(b);
  if (ea !== eb) return ea < eb ? -1 : 1;
  return comparePart(ua, ub) || comparePart(ra, rb);
}
