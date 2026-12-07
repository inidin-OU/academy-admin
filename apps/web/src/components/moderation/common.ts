/** What the moderation forms share: the look of a labelled field and the text of a failed platform job. */
import { ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";

/** A form field with its label above it. */
export const label = "grid gap-1 text-sm";
/** The line shown when a platform job failed, with the API's error in words. */
export const failed = (err: unknown) =>
  t("moderation.failed", { error: errorText(err instanceof ApiError ? err.code : "error") });
