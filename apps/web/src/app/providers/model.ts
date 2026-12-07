/** What the providers page reads from the API, its dialog's form values, and the labels of areas and transfers. */
import { t, type MessageKey } from "@/lib/i18n";

/** One service provider that receives personal data, as the register keeps it. */
export interface Provider {
  id: string;
  position: number;
  name: string;
  legalName: string;
  address: string | null;
  country: string | null;
  area: string;
  purpose: Record<string, string>;
  transfer: string;
  retentionDays: number | null;
  noTraining: boolean;
  privacyUrl: string | null;
  inPrivacy: boolean;
  active: boolean;
  dpaSubProcessor: boolean;
  dpaService: string | null;
  dpaLocation: string | null;
  dpaWhen: string | null;
  dpaSince: string | null;
  note: string | null;
  updatedAt: string;
  createdAt: string;
}
/** The page's data: the providers and the choices their fields offer. */
export interface View {
  providers: Provider[];
  areas: string[];
  transfers: string[];
  languages: string[];
  deepl: boolean;
}
/** What a change returns: the register again, and whether Annex 3 changed with it. */
export type Saved = View & { annex3: boolean };

/** An area's name. */
export const areaLabel = (a: string) => t(`providerRegister.areas.${a}` as MessageKey);
/** A kind of transfer's name. */
export const transferLabel = (x: string) => t(`providerRegister.transfers.${x}` as MessageKey);

/** The dialog's values, as its fields hold them. */
export interface Form {
  name: string;
  legalName: string;
  address: string;
  country: string;
  area: string;
  position: string;
  purpose: Record<string, string>;
  transfer: string;
  retentionDays: string;
  noTraining: boolean;
  privacyUrl: string;
  inPrivacy: boolean;
  active: boolean;
  dpaSubProcessor: boolean;
  dpaService: string;
  dpaLocation: string;
  dpaWhen: string;
  dpaSince: string;
  note: string;
}
/** Sets one of the dialog's values. */
export type SetField = <K extends keyof Form>(k: K, v: Form[K]) => void;

/** The dialog's field with its label. */
export const label = "grid gap-1";
/** A field's hint below it. */
export const hint = "text-xs text-slate-500";
/** A checkbox with its text beside it. */
export const box = "flex items-start gap-2";
