"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { Alert, button, field, heading, quiet, Shell, Title, useData, when } from "@/components/shell";
import { ConfirmAgain } from "@/components/confirm-again";
import { TimeZoneChoice } from "@/components/time-zone-choice";
import { Dialog, FormDialog, useConfirm, useDialog } from "@/components/dialog";
import { Rows, SummaryRow } from "@/components/parts";
import { api } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";
import { addPasskey, deviceName, passkeyErrorCode, passkeysSupported } from "@/lib/passkeys";

interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}
interface Account {
  /** The zone the member chose for dates and times; null: their device's. */
  timeZone: string | null;
  passkeys: Passkey[];
  maxPasskeys: number;
  freshUntil: string | null;
}
const load = () => api<Account>("/account");

/**
 * The signed-in person's own account: their passkeys in the console, one row each (rename, remove), and the time
 * zone the console shows them dates and times in.
 * Adding one opens a dialog: it needs a second step in the last ten minutes, so the dialog first asks
 * to confirm with password and code, or a passkey, then for the new passkey's name.
 */
export default function AccountPage() {
  return (
    <Shell>
      <AccountBody />
    </Shell>
  );
}

function AccountBody() {
  const { data, error, busy, act, reload } = useData(load);
  const [supported, setSupported] = useState(false);
  const adding = useDialog();
  const renaming = useDialog<Passkey>();
  const ask = useConfirm();
  useEffect(() => {
    setSupported(passkeysSupported());
  }, []);

  if (!data)
    return (
      <>
        <Title title={t("account.title")} />
        <Alert text={error} />
      </>
    );
  const full = data.passkeys.length >= data.maxPasskeys;
  return (
    <>
      <Title
        title={t("account.title")}
        intro={t("account.intro")}
        actions={
          <button type="button" className={button} disabled={!supported || full} onClick={() => adding.show()}>
            {t("account.addButton")}
          </button>
        }
      />
      {!supported ? (
        <p className="text-sm text-slate-500">{t("account.unsupported")}</p>
      ) : (
        full && <p className="text-sm text-slate-500">{t("account.full", { max: data.maxPasskeys })}</p>
      )}
      <Alert text={error} />
      {ask.element}

      <section className="space-y-2">
        <h2 className={heading}>{t("account.passkeys")}</h2>
        <Rows empty={t("account.none")}>
          {data.passkeys.map((p) => (
            <SummaryRow
              key={p.id}
              title={p.name}
              meta={`${t("account.added")} ${when(p.createdAt)} · ${t("account.used")} ${p.lastUsedAt ? when(p.lastUsedAt) : t("account.never")}`}
              aside={
                <>
                  <button type="button" className={quiet} disabled={busy} onClick={() => renaming.show(p)}>
                    {t("account.rename")}
                  </button>
                  <button
                    type="button"
                    className={quiet}
                    disabled={busy}
                    onClick={() =>
                      void (async () => {
                        if (
                          await ask.confirm({
                            title: t("account.remove"),
                            body: <p>{t("account.removeConfirm", { name: p.name })}</p>,
                            confirmLabel: t("account.remove"),
                            danger: true,
                          })
                        ) {
                          await act(() => api(`/account/passkeys/${p.id}/remove`, {}));
                        }
                      })()
                    }
                  >
                    {t("account.remove")}
                  </button>
                </>
              }
            />
          ))}
        </Rows>
      </section>

      <TimeZoneChoice chosen={data.timeZone} />

      <FormDialog
        {...renaming.props}
        title={t("account.rename")}
        size="sm"
        onSubmit={async (f) => {
          const next = String(f.get("name") ?? "").trim();
          if (next && next !== renaming.value?.name)
            await api(`/account/passkeys/${renaming.value!.id}`, undefined, "PATCH", { name: next.slice(0, 100) });
          await reload();
        }}
      >
        <label className="grid gap-1">
          {t("account.renamePrompt")}
          <input
            className={field}
            name="name"
            required
            maxLength={100}
            defaultValue={renaming.value?.name ?? ""}
            autoComplete="off"
          />
        </label>
      </FormDialog>

      <AddPasskey open={adding.open} onClose={adding.close} account={data} onChanged={reload} />
    </>
  );
}

/** Adding a passkey: confirming it's you first when the session isn't confirmed, then its name. */
function AddPasskey({
  open,
  onClose,
  account,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  account: Account;
  onChanged: () => Promise<unknown>;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setName(deviceName(navigator.userAgent));
      setProblem(null);
    }
  }, [open]);
  const fresh = !!account.freshUntil && new Date(account.freshUntil) > new Date();

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await addPasskey(name.trim() || "Passkey");
      await onChanged();
      onClose();
    } catch (err) {
      // The browser's own errors (a closed prompt) are shown like the API's.
      setProblem(errorText(passkeyErrorCode(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("account.add")}
      size="md"
      footer={
        fresh && (
          <>
            <button type="button" className={quiet} onClick={onClose}>
              {t("ui.cancel")}
            </button>
            <button type="submit" form={id} className={button} disabled={busy}>
              {t("account.addButton")}
            </button>
          </>
        )
      }
    >
      {fresh ? (
        <form id={id} className="space-y-3" onSubmit={(e) => void add(e)}>
          <p className="text-slate-600">{t("account.addHint", { until: when(account.freshUntil) })}</p>
          <label className="grid gap-1">
            {t("account.name")}
            <input
              className={field}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={100}
              autoComplete="off"
            />
          </label>
          <Alert text={problem} />
        </form>
      ) : (
        <ConfirmAgain hint={t("account.confirmHint")} mode="bare" onFresh={() => void onChanged()} />
      )}
    </Dialog>
  );
}
