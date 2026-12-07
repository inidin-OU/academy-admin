// Run a loopback SMTP server that records deliveries and can exercise mail refusal and TLS negotiation.
import { createServer, type Server } from "node:net";

/**
 * A plain SMTP server on 127.0.0.1 for the tests (no TLS: a loopback address, the one place the
 * platform's mail may go without it): it takes every message and keeps it, or refuses each with 550.
 * It offers no STARTTLS; asked for it anyway, it says 250 (and then can't), or with `noStarttls` 502
 * as a local Postfix without TLS does.
 */
export async function smtpStub(
  opts: { refuse?: boolean; noStarttls?: boolean } = {},
): Promise<{ port: number; messages: { from: string; to: string[]; data: string }[]; close: () => Promise<void> }> {
  const messages: { from: string; to: string[]; data: string }[] = [];
  const server: Server = createServer((socket) => {
    let from = "";
    let to: string[] = [];
    let data: string | null = null;
    let buffer = "";
    socket.write("220 stub ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let i: number;
      while ((i = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data !== null) {
          if (line === ".") {
            messages.push({ from, to, data });
            data = null;
            socket.write("250 queued as STUB1\r\n");
          } else data += `${line}\n`;
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO") socket.write("250-stub\r\n250 8BITMIME\r\n");
        else if (verb === "MAIL") {
          from = line.slice(10).trim();
          to = [];
          socket.write(opts.refuse ? "550 sender refused\r\n" : "250 ok\r\n");
        } else if (verb === "RCPT") {
          to.push(line.slice(8).trim());
          socket.write("250 ok\r\n");
        } else if (verb === "DATA") {
          data = "";
          socket.write("354 go on\r\n");
        } else if (line.toUpperCase() === "STARTTLS" && opts.noStarttls) {
          socket.write("502 5.5.1 Error: command not implemented\r\n");
        } else if (verb === "QUIT") {
          socket.end("221 bye\r\n");
        } else socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return { port, messages, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
