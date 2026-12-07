/** What the XML documents share: escaping text for an element or an attribute. */

/** Escapes the five characters XML reserves; null and undefined become empty text. */
export const xml = (s: string | null | undefined) =>
  (s ?? "").replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
