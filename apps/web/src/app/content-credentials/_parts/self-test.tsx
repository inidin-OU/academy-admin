"use client";

/** The portal's self-test: one made-up file of each kind, signed and read back. */
import { useState } from "react";
import { Fold } from "@/components/fold";
import { More } from "@/components/parts";
import { Alert, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { moment, size, why, type Act, type Sample, type Settings } from "./model";

/** What a test file read back as, in words, and whether that is good. */
function finding(f: Sample): { text: string; tone: string } {
  if (f.error) return { text: t("contentCredentials.test.failed", { why: f.error }), tone: "text-red-800" };
  if (f.outcome !== "ours")
    return {
      text: t(`contentCredentials.test.${f.outcome === "refused" ? "refused" : "unsigned"}`),
      tone: f.outcome === "refused" ? "text-red-800" : "text-amber-800",
    };
  if (f.state === "invalid" || f.state === "none")
    return { text: t("contentCredentials.test.invalid"), tone: "text-red-800" };
  if (f.state === null) return { text: t("contentCredentials.test.unread"), tone: "text-amber-800" };
  const ai = f.saysAi ? "" : t("contentCredentials.cameNoAi");
  return f.state === "trusted"
    ? { text: t("contentCredentials.test.trusted") + ai, tone: f.saysAi ? "text-emerald-800" : "text-red-800" }
    : { text: t("contentCredentials.test.unrecognised") + ai, tone: f.saysAi ? "text-emerald-800" : "text-red-800" };
}

/**
 * The portal's self-test (its ADR 0367): on request it makes one made-up file of each kind it signs,
 * signs each with the settings as they are and reads it back as a verifier would. The files are here
 * to download, for a verifier or C2PA's conformance tool. Folded to its last result.
 */
export function SelfTest({ c, admin, busy, act }: { c: Settings; admin: boolean; busy: boolean; act: Act }) {
  const [problem, setProblem] = useState<string | null>(null);
  const s = c.selfTest;
  const cell = "px-2 py-1.5 align-top";
  const ask = () => {
    setProblem(null);
    void api("/content-credentials/self-test", {})
      .then(() => act(async () => undefined))
      .catch((err: unknown) => setProblem(why(err)));
  };
  const good = s.files.filter((f) => finding(f).tone === "text-emerald-800").length;
  const meta =
    s.state === "pending"
      ? t("contentCredentials.test.pending")
      : s.state === "failed"
        ? t("contentCredentials.test.runFailed", { why: s.error ?? "" })
        : s.files.length
          ? `${t("contentCredentials.test.summary", { good: String(good), total: String(s.files.length) })} · ${t("contentCredentials.test.madeAt", { at: moment(s.files[0]!.madeAt) })}`
          : t("contentCredentials.test.never");
  return (
    <Fold
      id="self-test"
      card
      title={t("contentCredentials.test.title")}
      meta={meta}
      tone={s.state === "failed" || (s.files.length > 0 && good < s.files.length) ? "warn" : "default"}
      aside={
        admin ? (
          <button type="button" className={quiet} disabled={busy || s.state === "pending"} onClick={ask}>
            {t("contentCredentials.test.run")}
          </button>
        ) : undefined
      }
    >
      <More text={t("contentCredentials.test.intro")} className="text-slate-600" />
      <Alert text={problem} />
      {s.state === "pending" ? (
        <p role="status" className="text-amber-800">
          {t("contentCredentials.test.pending")}
        </p>
      ) : null}
      {s.state === "failed" ? (
        <p role="status" className="text-red-800">
          {t("contentCredentials.test.runFailed", { why: s.error ?? "" })}
        </p>
      ) : null}
      {s.files.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className={cell}>{t("contentCredentials.test.kind")}</th>
                <th className={cell}>{t("contentCredentials.test.result")}</th>
                <th className={cell}>{t("contentCredentials.test.signer")}</th>
                <th className={cell}>{t("contentCredentials.tsa")}</th>
                <th className={cell}>{t("contentCredentials.test.version")}</th>
                <th className={cell}>{t("contentCredentials.logSize")}</th>
                <th className={cell} />
              </tr>
            </thead>
            <tbody>
              {s.files.map((f) => {
                const found = finding(f);
                return (
                  <tr key={f.format} className="border-t border-slate-100">
                    <td className={cell}>
                      {t(`contentCredentials.test.formats.${f.format}`)}
                      <span className="block text-xs text-slate-500">{f.mediaType}</span>
                    </td>
                    <td className={`${cell} ${found.tone}`}>{found.text}</td>
                    <td className={`${cell} break-all`}>{f.signer ?? ""}</td>
                    <td className={cell}>
                      {f.timeStamped === null
                        ? ""
                        : f.timeStamped
                          ? t("contentCredentials.test.stamped")
                          : t("contentCredentials.tsaNone")}
                    </td>
                    <td className={`${cell} font-mono text-xs`}>{f.version ?? ""}</td>
                    <td className={`${cell} whitespace-nowrap`}>{f.hasFile ? size(f.bytes) : ""}</td>
                    <td className={cell}>
                      {f.hasFile ? (
                        <a className={quiet} href={`/api/content-credentials/self-test/${f.format}`} download>
                          {t("contentCredentials.download")}
                        </a>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {s.files.length ? (
        <p className="text-xs text-slate-500">
          {t("contentCredentials.test.madeAt", { at: moment(s.files[0]!.madeAt) })}{" "}
          {t("contentCredentials.test.verify")}
        </p>
      ) : null}
    </Fold>
  );
}
