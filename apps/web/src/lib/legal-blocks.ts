import { withdrawalTemplate } from "./withdrawal-templates";

/**
 * The operator's own legal texts (the portal's platform_legal_texts) as the console edits them: a
 * block is an optional heading and paragraphs, a paragraph its lines. In the editor that is plain
 * text: "## " starts a heading, an empty line ends a paragraph, a line break stays a line break.
 * {company}, {address}, {email}, {phone}, {cancelUrl} and {product} are filled in by the portal.
 */
export interface LegalBlock {
  heading?: string;
  paragraphs: string[][];
}

export function blocksToText(blocks: LegalBlock[]): string {
  return blocks
    .map((b) =>
      [b.heading ? `## ${b.heading}` : null, ...b.paragraphs.map((p) => p.join("\n"))]
        .filter((x) => x !== null)
        .join("\n\n"),
    )
    .join("\n\n");
}

export function textToBlocks(text: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  let current: LegalBlock | null = null;
  for (const chunk of text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    const lines = chunk
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.trim());
    if (!lines.length) continue;
    let rest = lines;
    if (lines[0]!.startsWith("## ")) {
      current = { heading: lines[0]!.slice(3).trim(), paragraphs: [] };
      blocks.push(current);
      rest = lines.slice(1);
    }
    if (!rest.length) continue;
    if (!current) {
      current = { paragraphs: [] };
      blocks.push(current);
    }
    current.paragraphs.push(rest);
  }
  // A heading without a paragraph is not a block the portal shows.
  return blocks.filter((b) => b.paragraphs.length);
}

/**
 * Blocks as Markdown (the portal's ADR 0280: own texts are Markdown): "## " headings, a paragraph's
 * lines joined by hard line breaks, and the characters Markdown would read as marks escaped.
 */
export function blocksToMarkdown(blocks: LegalBlock[], stand?: string | null): string {
  const esc = (s: string) => s.replace(/([*_#])/g, "\\$1");
  const parts = stand ? [`*${esc(stand)}*`] : [];
  for (const b of blocks) {
    if (b.heading) parts.push(`## ${esc(b.heading)}`);
    for (const lines of b.paragraphs) parts.push(lines.map(esc).join("  \n"));
  }
  return parts.join("\n\n");
}

/**
 * What "Start from the portal's template" puts into the editor: the template in the language being
 * written (else English, portal ADR 0563; withdrawal-templates.ts is the portal's file, copies.json) as
 * Markdown, and its title unless one is typed already.
 */
export function withdrawalStart(language: string, title: string): { title: string; markdown: string } {
  const template = withdrawalTemplate(language);
  return { title: title || template.title, markdown: blocksToMarkdown(template.blocks, template.stand) };
}
