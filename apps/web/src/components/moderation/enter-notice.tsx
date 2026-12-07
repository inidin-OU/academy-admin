"use client";

/** The pop-up that enters a notice which came by email; a part of its own for its many fields. */
import { useState } from "react";
import { purposeBody, purposeReady, type AccessPurpose } from "@/components/access-purpose";
import { FormDialog } from "@/components/dialog";
import { field } from "@/components/shell";
import { t, type MessageKey } from "@/lib/i18n";
import { runJob } from "@/lib/jobs";
import { categoriesOf, idInLink, isoOf, NOTICE_KINDS, NOTICE_LOCALES, type NoticeKind } from "@/lib/moderation";
import { NoteLine, type Note } from "@/components/moderation-statement";
import { ZonedInput } from "@/components/zone-hint";
import { failed, label } from "./common";

/**
 * A notice that came by email to the contact point address, entered as the email gives it: the
 * portal files it, routes it and mails the reporter the receipt. A pasted portal link fills in the
 * item's id (the last id in its path), shown before sending. In a pop-up; what was entered shows
 * there until Done.
 */
export function EnterNoticeDialog({
  open,
  onClose,
  access,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  access: AccessPurpose;
  onDone: (ref: number | null) => void;
}) {
  const [ground, setGround] = useState<"illegal" | "terms">("illegal");
  const [kind, setKind] = useState<NoticeKind>("course");
  const [link, setLink] = useState("");
  const [itemId, setItemId] = useState("");
  const [note, setNote] = useState<Note>(null);
  const fromLink = link ? idInLink(link) : null;
  const id = itemId.trim() || fromLink || "";
  const close = () => {
    setGround("illegal");
    setKind("course");
    setLink("");
    setItemId("");
    setNote(null);
    onClose();
  };

  async function submit(f: FormData) {
    setNote(null);
    try {
      const { result } = await runJob<{ ref?: number; handler?: string; receiptSent?: boolean }>("/notices", {
        ...purposeBody(access),
        reporterName: String(f.get("reporterName") ?? ""),
        reporterEmail: String(f.get("reporterEmail") ?? ""),
        reporterLocale: String(f.get("reporterLocale") ?? "") || null,
        kind,
        itemId: kind === "other" ? null : id || null,
        link: link.trim() || null,
        label: String(f.get("label") ?? ""),
        ground,
        category: String(f.get("category") ?? ""),
        explanation: String(f.get("explanation") ?? ""),
        goodFaith: f.get("goodFaith") === "on",
        receivedAt: isoOf(String(f.get("receivedAt") ?? "")),
      });
      onDone(result.ref ?? null);
      return (
        <NoteLine
          note={{
            ok: true,
            text:
              t("moderation.enter.done", {
                ref: result.ref ?? "?",
                handler: t(`moderation.handler.${result.handler ?? "platform"}` as MessageKey),
              }) + (result.receiptSent ? ` ${t("moderation.receiptSent")}` : ` ${t("moderation.receiptPending")}`),
          }}
        />
      );
    } catch (err) {
      setNote({ ok: false, text: failed(err) });
      return false;
    }
  }

  return (
    <FormDialog
      open={open}
      onClose={close}
      title={t("moderation.enter.title")}
      description={t("moderation.enter.intro")}
      size="lg"
      submitLabel={t("moderation.enter.submit")}
      busyLabel={t("moderation.working")}
      disabled={!purposeReady(access) || (kind !== "other" && !id && !link.trim())}
      onSubmit={submit}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          {t("moderation.enter.reporterName")}
          <input name="reporterName" className={field} maxLength={200} />
        </label>
        <label className={label}>
          {t("moderation.enter.reporterEmail")}
          <input name="reporterEmail" type="email" className={field} required maxLength={320} />
        </label>
        <label className={label}>
          {t("moderation.enter.language")}
          <select name="reporterLocale" className={field} defaultValue="">
            <option value="">{t("moderation.enter.languageUnknown")}</option>
            {NOTICE_LOCALES.map((l) => (
              <option key={l} value={l}>
                {t(`moderation.locales.${l}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("moderation.enter.receivedAt")}
          <ZonedInput name="receivedAt" required />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          {t("moderation.enter.kind")}
          <select className={field} value={kind} onChange={(e) => setKind(e.target.value as NoticeKind)}>
            {NOTICE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`moderation.kinds.${k}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("moderation.enter.link")}
          <input
            className={field}
            maxLength={2000}
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://…"
          />
        </label>
        {kind !== "other" && (
          <label className={`${label} sm:col-span-2`}>
            {t("moderation.enter.itemId")}
            <input
              className={`${field} font-mono`}
              value={itemId}
              onChange={(e) => setItemId(e.target.value)}
              placeholder={fromLink ?? ""}
            />
          </label>
        )}
      </div>
      {kind !== "other" && fromLink && !itemId.trim() && (
        <p className="text-xs text-slate-500">{t("moderation.enter.idFromLink", { id: fromLink })}</p>
      )}
      <label className={label}>
        {t("moderation.enter.label")}
        <input name="label" className={field} maxLength={300} placeholder={t("moderation.enter.labelHint")} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          {t("moderation.enter.ground")}
          <select className={field} value={ground} onChange={(e) => setGround(e.target.value as "illegal" | "terms")}>
            <option value="illegal">{t("moderation.noticeGrounds.illegal")}</option>
            <option value="terms">{t("moderation.noticeGrounds.terms")}</option>
          </select>
        </label>
        <label className={label}>
          {t("moderation.enter.category")}
          <select name="category" className={field} key={ground} required>
            {categoriesOf(ground).map((c) => (
              <option key={c} value={c}>
                {t(`moderation.categories.${c}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={label}>
        {t("moderation.enter.explanation")}
        <textarea name="explanation" className={field} rows={4} required minLength={10} maxLength={5000} />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="goodFaith" required className="mt-1" />
        {t("moderation.enter.goodFaith")}
      </label>
      {!purposeReady(access) && <p className="text-xs text-slate-500">{t("moderation.purposeFirst")}</p>}
      <NoteLine note={note} />
    </FormDialog>
  );
}
