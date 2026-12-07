// Covers the Mail page's SMTP server, including the case “takes No TLS and port 25 for a server on this machine, as a local Postfix needs”.
import { describe, expect, it } from "vitest";
import { loopbackHost, privateHost, withHost, type Draft } from "./mail-types";

const draft: Draft = {
  route: "smtp",
  fromAddress: "",
  fromName: "",
  smtpHost: "",
  smtpPort: "587",
  smtpTls: "starttls",
  smtpUser: "",
  smtpPassword: "",
  tenantId: "",
  clientId: "",
  sender: "",
  clientSecret: "",
};

describe("the Mail page's SMTP server", () => {
  it("takes No TLS and port 25 for a server on this machine, as a local Postfix needs", () => {
    expect(withHost(draft, "localhost")).toMatchObject({ smtpHost: "localhost", smtpTls: "none", smtpPort: "25" });
    expect(withHost(draft, "127.0.0.1")).toMatchObject({ smtpTls: "none" });
    expect(withHost(draft, "[::1]")).toMatchObject({ smtpTls: "none" });
    // A port someone set stays; so does a TLS mode they chose.
    expect(withHost({ ...draft, smtpPort: "2525" }, "localhost")).toMatchObject({ smtpTls: "none", smtpPort: "2525" });
    expect(withHost({ ...draft, smtpTls: "implicit" }, "localhost")).toMatchObject({ smtpTls: "implicit" });
    // Typing on within this machine doesn't undo a STARTTLS chosen after the switch.
    expect(withHost({ ...draft, smtpHost: "127.0.0.1" }, "127.0.0.12")).toMatchObject({ smtpTls: "starttls" });
  });

  it("keeps TLS required anywhere else, the private network included", () => {
    expect(withHost(draft, "smtp.example.com")).toMatchObject({ smtpTls: "starttls", smtpPort: "587" });
    expect(withHost(draft, "192.168.1.20")).toMatchObject({ smtpTls: "starttls" });
    expect(loopbackHost("192.168.1.20")).toBe(false);
    expect(privateHost("192.168.1.20")).toBe(true);
    expect(loopbackHost("localhost.example.com")).toBe(false);
  });
});
