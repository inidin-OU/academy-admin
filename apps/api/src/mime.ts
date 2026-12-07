import { simpleParser } from "mailparser";

/*
 * What the console takes from an answer to a ticket by email (its ADR 0006), parsed by mailparser
 * (no MIME parser of our own): the header lines as they came
 * (unfolded, by name, topmost first), the sender's address, the text (text/plain, else the HTML made
 * plain) and how many attachments it carries. Nothing is followed or executed; the attachments' bytes
 * are not kept.
 */

export interface ParsedMail {
  /** Every header line, lower-case name → its values in order (topmost first), not decoded. */
  headers: Map<string, string[]>;
  from: string | null;
  text: string;
  attachments: number;
}

/** The header lines by name, each value unfolded and as it came (Authentication-Results, To …). */
function headersOf(lines: readonly { key: string; line: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { key, line } of lines) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const value = line
      .slice(i + 1)
      .replace(/\r?\n[ \t]+/g, " ")
      .trim();
    const list = out.get(key.toLowerCase()) ?? [];
    list.push(value);
    out.set(key.toLowerCase(), list);
  }
  return out;
}

export async function parseMail(raw: Buffer): Promise<ParsedMail> {
  const m = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
  const from = m.from?.value[0]?.address?.toLowerCase() ?? null;
  const text = (m.text ?? "").replace(/\r\n?/g, "\n");
  return { headers: headersOf(m.headerLines), from, text, attachments: m.attachments.length };
}
