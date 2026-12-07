"use client";

/** The first person of an erasure on instruction: the button and its pop-up, a dialog of its own. */
import { useState } from "react";
import { noPurpose, PurposeBar, purposeBody, purposeReady, type AccessPurpose } from "@/components/access-purpose";
import { ConfirmAgain } from "@/components/confirm-again";
import { FormDialog, useDialog } from "@/components/dialog";
import { field } from "@/components/shell";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { danger, type Leaving } from "./model";

/**
 * The first person: an earlier erasure on the controller's instruction, checked by hand in its open
 * data_request ticket. A fresh second step, the purpose with that ticket, the instruction's reference,
 * the tick that it was checked, the name typed in. Nothing is erased: it waits for a second person.
 */
export function EnterInstruction({
  org,
  days,
  onDone,
}: {
  org: Leaving;
  days: number;
  onDone: () => Promise<void> | void;
}) {
  const dialog = useDialog();
  const [access, setAccess] = useState<AccessPurpose>({ ...noPurpose, accessPurpose: "data_request" });
  const [name, setName] = useState("");
  const [reference, setReference] = useState("");
  const [checked, setChecked] = useState(false);
  const ready =
    purposeReady(access) &&
    access.accessPurpose === "data_request" &&
    !!access.ticket &&
    reference.trim().length >= 10 &&
    checked &&
    name.trim() === org.name.trim();
  const close = () => {
    setName("");
    setReference("");
    setChecked(false);
    dialog.close();
  };
  async function enter() {
    await api(`/organisations/${org.tenantId}/erasure-instructions`, {
      ...purposeBody(access),
      confirmName: name,
      reference,
      confirmed: true,
    });
    close();
    await onDone();
  }
  return (
    <div className="mt-2">
      <button type="button" className={danger} onClick={() => dialog.show()}>
        {t("erasures.instruction.enter")}
      </button>
      <FormDialog
        open={dialog.open}
        onClose={close}
        title={t("erasures.instruction.enterTitle", { name: org.name })}
        size="md"
        danger
        submitLabel={t("erasures.instruction.enterSubmit")}
        disabled={!ready}
        onSubmit={enter}
      >
        <p className="text-slate-700">{t("erasures.instruction.enterHint", { days })}</p>
        <PurposeBar value={access} onChange={setAccess} bare />
        <ConfirmAgain hint={t("erasures.instruction.confirmHint")} mode="nested" titled={false} />
        <label className="grid gap-1">
          {t("erasures.instruction.reference")}
          <textarea
            className={field}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            rows={3}
            maxLength={500}
            required
          />
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>{t("erasures.instruction.checked")}</span>
        </label>
        <label className="grid gap-1">
          {t("erasures.confirmName")}
          <input
            className={field}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            required
          />
        </label>
        {access.accessPurpose !== "data_request" && (
          <p className="text-xs text-slate-500">{t("erasures.instruction.purposeHint")}</p>
        )}
      </FormDialog>
    </div>
  );
}
