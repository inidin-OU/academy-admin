/** Removes TypeScript comments for the console's grant scan while preserving strings and SQL templates. */
/** The scanner's state: the code kept so far, the open templates and `${…}` expressions, and the braces open. */
interface Scan {
  out: string;
  stack: ("tpl" | "expr" | "brace")[];
}

/** One step inside a template literal: an escape, its end, an expression's start, or a character kept. */
function templateStep(code: string, i: number, s: Scan): number {
  const c = code[i]!;
  if (c === "\\") {
    s.out += code.slice(i, i + 2);
    return i + 2;
  }
  if (c === "`") {
    s.stack.pop();
    s.out += c;
    return i + 1;
  }
  if (c === "$" && code[i + 1] === "{") {
    s.stack.push("expr");
    s.out += "${";
    return i + 2;
  }
  s.out += c;
  return i + 1;
}

/** Where a comment starting at `i` ends, or -1 when none starts there. */
function commentEnd(code: string, i: number): number {
  const c = code[i]!;
  if (c === "/" && code[i + 1] === "/" && (i === 0 || /[\s;,{}()]/.test(code[i - 1]!))) {
    const end = code.indexOf("\n", i);
    return end < 0 ? code.length : end;
  }
  if (c === "/" && code[i + 1] === "*") {
    const end = code.indexOf("*/", i + 2);
    return end < 0 ? code.length : end + 2;
  }
  return -1;
}

/** One step outside a template: a comment skipped, a string kept whole, a template opened, braces counted. */
function codeStep(code: string, i: number, s: Scan, top: Scan["stack"][number] | undefined): number {
  const end = commentEnd(code, i);
  if (end >= 0) return end;
  const c = code[i]!;
  if (c === "'" || c === '"') {
    let j = i + 1;
    while (j < code.length && code[j] !== c && code[j] !== "\n") j += code[j] === "\\" ? 2 : 1;
    s.out += code.slice(i, j + 1);
    return j + 1;
  }
  if (c === "`") {
    s.stack.push("tpl");
    s.out += c;
    return i + 1;
  }
  if (top === "expr" || top === "brace") {
    if (c === "{") s.stack.push("brace");
    if (c === "}") s.stack.pop();
  }
  s.out += c;
  return i + 1;
}

/** The code without its comments (strings and templates stay: a table may be named in a string). */
export function withoutComments(code: string): string {
  const s: Scan = { out: "", stack: [] };
  let i = 0;
  while (i < code.length) {
    const top = s.stack[s.stack.length - 1];
    i = top === "tpl" ? templateStep(code, i, s) : codeStep(code, i, s, top);
  }
  return s.out;
}
