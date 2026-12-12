// Guard (portal ADR 0615): the console reaches a database on another machine only with sslmode=verify-full.
import { describe, expect, it } from "vitest";
import { checkDatabaseTls, databaseTlsProblem, fixDatabaseTls, withVerifyFull } from "../src/db-tls-policy.js";

const db = (url: string) => databaseTlsProblem("DATABASE_URL", url);

describe("the console's database TLS policy", () => {
  it("lets a database on this machine go without TLS", () => {
    for (const url of [
      "postgres://a:b@localhost:5432/x",
      "postgres://a:b@127.0.0.1:5432/x?sslmode=disable",
      "postgres://a@/academy?host=/run/postgresql",
      "postgres://a@postgres:5432/academy",
    ])
      expect(db(url), url).toBeUndefined();
  });

  it("asks verify-full of any other host: sslmode can't be weaker than verify-full", () => {
    for (const mode of ["", "?sslmode=disable", "?sslmode=prefer", "?sslmode=require", "?sslmode=verify-ca"])
      expect(db(`postgres://a:b@10.20.30.20:5432/academy${mode}`), mode).toMatch(/needs \?sslmode=verify-full/);
    expect(db("postgres://a:b@10.20.30.20:5432/academy?sslmode=verify-full")).toBeUndefined();
    expect(db("postgres://a@10.0.0.2/x?sslmode=verify-full&sslmode=require")).toMatch(/sslmode=require/);
    expect(db("postgres://a@127.db.example/x")).toMatch(/verify-full/);
  });

  it("checks both roles' URLs at start", () => {
    const local = "postgres://a@localhost/x";
    expect(() => checkDatabaseTls({ DATABASE_URL: local })).not.toThrow();
    expect(() =>
      checkDatabaseTls({ DATABASE_URL: local, CORE_DATABASE_URL: "postgres://a@10.0.0.9/x?sslmode=require" }),
    ).toThrow(/^CORE_DATABASE_URL:/);
  });

  it("brings an update's settings to verify-full only where the server's CA is named", () => {
    const remote = "postgres://academy_admin:Pw$1@10.20.30.20:5432/academy";
    const text = `A=1\nDATABASE_URL=${remote}?sslmode=require\nCORE_DATABASE_URL=${remote}?sslmode=require\nDATABASE_SSL_CA_FILE=/etc/academy/db-ca.crt\n`;
    const r = fixDatabaseTls(text, () => true);
    expect(r.problem).toBeUndefined();
    expect(r.text).toBe(text.replaceAll("sslmode=require", "sslmode=verify-full"));
    expect(r.changed).toHaveLength(2);
    expect(fixDatabaseTls(`DATABASE_URL=${remote}?sslmode=require\n`, () => true).problem).toMatch(/verify-full/);
    expect(withVerifyFull(remote)).toBe(`${remote}?sslmode=verify-full`);
  });
});
