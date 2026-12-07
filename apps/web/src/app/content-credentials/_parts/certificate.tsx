"use client";

/** The certificate tab: a test certificate, or the real one from a request (CSR) and the chain the authority returns. */
import { useState } from "react";
import { CopyLine } from "@/components/copy-line";
import { FormDialog, useDialog } from "@/components/dialog";
import { Fold } from "@/components/fold";
import { Fact, Facts } from "@/components/parts";
import { Alert, card, field, quiet } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { ASCII, day, moment, why, type Act, type Settings } from "./model";
import type { DialogState } from "@/components/dialog";

const mono = `${field} font-mono text-xs`;
type Attempt = (call: () => Promise<unknown>) => Promise<false | undefined>;
type Run = (call: () => Promise<unknown>) => void;

/** Who signs, who issued it, until when. */
function CertFacts({ c }: { c: Settings }) {
  return (
    <div className={`${card} px-4 py-3`}>
      <h2 className="mb-2 text-sm font-semibold text-slate-900">{t("contentCredentials.certTitle")}</h2>
      <Facts>
        <Fact label={t("contentCredentials.signer")}>
          {c.chain ? (
            <>
              <span className="break-all">{c.chain.subject ?? "…"}</span>
              {c.chain.isTest ? (
                <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                  {t("contentCredentials.testMark")}
                </span>
              ) : null}
            </>
          ) : (
            t("contentCredentials.noChain")
          )}
        </Fact>
        {c.chain && (
          <Fact label={t("contentCredentials.issuer")}>
            <span className="break-all">{c.chain.issuer ?? "…"}</span>
          </Fact>
        )}
        {c.chain && (
          <Fact label={t("contentCredentials.validUntil")}>{c.chain.notAfter ? day(c.chain.notAfter) : "…"}</Fact>
        )}
      </Facts>
    </div>
  );
}

/** A test certificate, made by the portal, for the test mode. */
function TestChainFold({ c, busy, run }: { c: Settings; busy: boolean; run: Run }) {
  return (
    <Fold
      id="test-chain"
      title={t("contentCredentials.testChainTitle")}
      tone={c.testChain.error ? "warn" : "default"}
      meta={
        c.testChain.pending
          ? t("contentCredentials.testChainPending")
          : c.testChain.error
            ? t("contentCredentials.testChainFailed", { why: c.testChain.error })
            : c.chain?.isTest
              ? t("contentCredentials.testMark")
              : undefined
      }
      aside={
        <button
          type="button"
          className={quiet}
          disabled={busy || c.testChain.pending || c.mode === "production"}
          onClick={() => run(() => api("/content-credentials/test-chain", {}))}
        >
          {t("contentCredentials.testChainMake")}
        </button>
      }
    >
      <p className="text-slate-600">{t("contentCredentials.testChainHow")}</p>
      {c.testChain.pending ? (
        <p role="status" className="text-amber-800">
          {t("contentCredentials.testChainPending")}
        </p>
      ) : null}
      {c.testChain.error ? (
        <p role="status" className="text-red-800">
          {t("contentCredentials.testChainFailed", { why: c.testChain.error })}
        </p>
      ) : null}
    </Fold>
  );
}

/** What the request's fold says when folded: waiting, failed, ready or none yet. */
function requestMetaOf(r: Settings["request"]): string {
  return r?.state === "pending"
    ? t("contentCredentials.requestPending")
    : r?.state === "failed"
      ? t("contentCredentials.requestFailed", { why: r.error ?? "" })
      : r?.state === "ready"
        ? t("contentCredentials.requestReady", {
            name: r.subject?.commonName ?? "",
            at: moment(r.requestedAt),
          }).replace(/:$/, "")
        : t("contentCredentials.parts.requestNone");
}

/** The request as it stands: waiting, failed, or ready to copy and download. */
function RequestState({ r }: { r: Settings["request"] }) {
  return (
    <>
      {r?.state === "pending" ? (
        <p role="status" className="text-amber-800">
          {t("contentCredentials.requestPending")}
        </p>
      ) : null}
      {r?.state === "failed" ? (
        <p role="status" className="text-red-800">
          {t("contentCredentials.requestFailed", { why: r.error ?? "" })}
        </p>
      ) : null}
      {r?.state === "ready" && r.pem ? (
        <div className="grid gap-2">
          <p>
            {t("contentCredentials.requestReady", { name: r.subject?.commonName ?? "", at: moment(r.requestedAt) })}
          </p>
          <CopyLine value={r.pem} label={t("contentCredentials.requestTitle")} />
          <div>
            <a
              className={quiet}
              download="content-credentials.csr"
              href={`data:application/pkcs10;charset=utf-8,${encodeURIComponent(r.pem)}`}
            >
              {t("contentCredentials.download")}
            </a>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Step 1: the certificate request (CSR) for the authority, to copy or download. */
function RequestFold({ r, busy, onOpen }: { r: Settings["request"]; busy: boolean; onOpen: () => void }) {
  const requestMeta = requestMetaOf(r);
  return (
    <Fold
      id="request"
      title={`1. ${t("contentCredentials.requestTitle")}`}
      meta={requestMeta}
      open={r?.state === "ready"}
      tone={r?.state === "failed" ? "warn" : "default"}
      aside={
        <button type="button" className={quiet} disabled={busy || r?.state === "pending"} onClick={onOpen}>
          {t("contentCredentials.requestMake")}
        </button>
      }
    >
      <p className="text-slate-600">{t("contentCredentials.requestHow")}</p>
      <RequestState r={r} />
    </Fold>
  );
}

/** The request's form: the names the certificate is to carry. */
function RequestDialog({
  dialog,
  r,
  attempt,
  problem,
}: {
  dialog: DialogState;
  r: Settings["request"];
  attempt: Attempt;
  problem: string | null;
}) {
  return (
    <FormDialog
      {...dialog.props}
      title={t("contentCredentials.requestTitle")}
      description={t("contentCredentials.requestHow")}
      size="lg"
      submitLabel={t("contentCredentials.requestMake")}
      onSubmit={(f) => {
        const text = (name: string) => String(f.get(name) ?? "").trim();
        return attempt(() =>
          api("/content-credentials/request", {
            country: text("country").toUpperCase(),
            organization: text("organization"),
            commonName: text("commonName"),
            ...(text("unit") ? { organizationalUnit: text("unit") } : {}),
          }),
        );
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          {t("contentCredentials.country")}
          <input
            className={field}
            name="country"
            required
            pattern="[A-Za-z]{2}"
            maxLength={2}
            defaultValue={r?.subject?.country ?? ""}
          />
        </label>
        <label className="grid gap-1">
          {t("contentCredentials.organization")}
          <input
            className={field}
            name="organization"
            required
            pattern={ASCII}
            maxLength={64}
            defaultValue={r?.subject?.organization ?? ""}
          />
        </label>
        <label className="grid gap-1">
          {t("contentCredentials.commonName")}
          <input
            className={field}
            name="commonName"
            required
            pattern={ASCII}
            maxLength={64}
            defaultValue={r?.subject?.commonName ?? ""}
          />
        </label>
        <label className="grid gap-1">
          {t("contentCredentials.unit")}
          <input
            className={field}
            name="unit"
            pattern={ASCII}
            maxLength={64}
            defaultValue={r?.subject?.organizationalUnit ?? ""}
          />
        </label>
      </div>
      <p className="text-xs text-slate-500">{t("contentCredentials.asciiHint")}</p>
      <Alert text={problem} />
    </FormDialog>
  );
}

/** Step 2: the chain the authority returned. */
function ChainFold({ c, busy, onOpen }: { c: Settings; busy: boolean; onOpen: () => void }) {
  return (
    <Fold
      id="chain"
      title={`2. ${t("contentCredentials.chainTitle")}`}
      meta={
        c.chain
          ? `${c.chain.subject ?? "…"}${c.chain.isTest ? ` · ${t("contentCredentials.testMark")}` : ""}${c.chain.notAfter ? ` · ${t("contentCredentials.validUntil")} ${day(c.chain.notAfter)}` : ""}`
          : t("contentCredentials.parts.chainNone")
      }
      aside={
        <button type="button" className={quiet} disabled={busy} onClick={onOpen}>
          {t("contentCredentials.parts.chainOpen")}
        </button>
      }
    >
      <p className="text-slate-600">{t("contentCredentials.chainHow")}</p>
    </Fold>
  );
}

/** The chain's form: the certificates, pasted. */
function ChainDialog({ dialog, attempt, problem }: { dialog: DialogState; attempt: Attempt; problem: string | null }) {
  return (
    <FormDialog
      {...dialog.props}
      title={t("contentCredentials.chainTitle")}
      description={t("contentCredentials.chainHow")}
      size="lg"
      submitLabel={t("contentCredentials.chainSave")}
      onSubmit={(f) =>
        attempt(() => api("/content-credentials/chain", undefined, "PUT", { certChain: String(f.get("certChain")) }))
      }
    >
      <label className="grid gap-1">
        {t("contentCredentials.chain")}
        <textarea
          className={mono}
          name="certChain"
          required
          rows={8}
          spellCheck={false}
          placeholder="-----BEGIN CERTIFICATE-----"
        />
      </label>
      <Alert text={problem} />
    </FormDialog>
  );
}

/**
 * The certificate for the key in the key service: a test certificate, or the real one in two steps,
 * the request (CSR) and the chain the authority returns. Each step folded; its form in a pop-up.
 */
export function Certificate({
  c,
  busy,
  act,
  reload,
}: {
  c: Settings | null;
  busy: boolean;
  act: Act;
  reload: () => Promise<unknown>;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [dialogProblem, setDialogProblem] = useState<string | null>(null);
  const requesting = useDialog();
  const installing = useDialog();
  const run = (call: () => Promise<unknown>) => {
    setProblem(null);
    void call()
      .then(() => act(async () => undefined))
      .catch((err: unknown) => setProblem(why(err)));
  };
  /** A dialog's call: what the server says stays in the dialog, as it says it. */
  const attempt = async (call: () => Promise<unknown>) => {
    setDialogProblem(null);
    try {
      await call();
    } catch (err) {
      setDialogProblem(why(err));
      return false;
    }
    await reload();
  };
  if (c?.keySource !== "okms") {
    return <p className="text-sm text-slate-600">{t("contentCredentials.certNeedsKms")}</p>;
  }
  const r = c.request;
  const openRequest = () => {
    setDialogProblem(null);
    requesting.show();
  };
  const openChain = () => {
    setDialogProblem(null);
    installing.show();
  };
  return (
    <section className="space-y-3 text-sm" aria-label={t("contentCredentials.certTitle")}>
      <CertFacts c={c} />
      <Alert text={problem} />

      <TestChainFold c={c} busy={busy} run={run} />

      <RequestFold r={r} busy={busy} onOpen={openRequest} />
      <RequestDialog dialog={requesting} r={r} attempt={attempt} problem={dialogProblem} />

      <ChainFold c={c} busy={busy} onOpen={openChain} />
      <ChainDialog dialog={installing} attempt={attempt} problem={dialogProblem} />
    </section>
  );
}
