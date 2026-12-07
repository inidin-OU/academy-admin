import { NextResponse, type NextRequest } from "next/server";

/**
 * Every page gets a fresh script nonce and a strict Content Security Policy: scripts only from the
 * console itself with this response's nonce, data only from the console's own host (its API is
 * /api on the same host), never framed. Text the portal's users wrote (tickets, posts, names) is
 * shown in these pages; the policy keeps markup that slips into it from running (ADR 0261).
 */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

export const config = {
  // Pages only: not Next's own files, the API (nginx sends it elsewhere) or files with an extension.
  matcher: [{ source: "/((?!_next/static|_next/image|api/|.*\\.[a-zA-Z0-9]+$).*)" }],
};
