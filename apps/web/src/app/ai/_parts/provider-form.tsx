"use client";

/** A provider's form: add or edit. Its state is in use-provider-form.ts, its parts in provider-form-parts.tsx. */
import { Alert, card } from "@/components/shell";
import { t } from "@/lib/i18n";
import { openToInvalid } from "./common";
import { FormButtons, ModelLoad, ModelsFieldset, NameAndBudget, ProviderAccess } from "./provider-form-parts";
import { useProviderActions, useProviderFields, type ProviderFormProps } from "./use-provider-form";

/** Shows the form to add a provider or edit a stored one, and opens a closed section that holds an invalid field. */
export function ProviderForm(p: ProviderFormProps) {
  const { connection } = p;
  const f = useProviderFields(connection);
  const a = useProviderActions(p, f);
  const title = connection ? t("ai.providers.editTitle", { name: connection.name }) : t("ai.providers.addTitle");
  return (
    <form
      onSubmit={a.submit}
      onInvalidCapture={openToInvalid}
      aria-label={title}
      className={`${card} space-y-4 px-4 py-4 text-sm`}
    >
      <h3 className="font-semibold">{title}</h3>
      <ProviderAccess f={f} a={a} />
      <ModelLoad f={f} a={a} />
      <ModelsFieldset f={f} />
      <NameAndBudget f={f} />
      <FormButtons f={f} a={a} p={p} />
      <Alert text={a.error} />
    </form>
  );
}
