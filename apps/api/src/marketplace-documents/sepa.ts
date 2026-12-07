/**
 * The SEPA credit transfer file (pain.001.001.03) the host's bank pays a released run's EUR payouts
 * from, made as the portal makes it.
 */
import { xml } from "./common.js";

/** SEPA allows a restricted character set: Latin letters, digits and a few signs. */
const sepaText = (s: string, max: number) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const amount = (cents: number) => (cents / 100).toFixed(2);

/** One transfer of a SEPA file: its reference, amount, the creditor and the remittance text. */
export interface SepaTransfer {
  endToEndId: string;
  amountCents: number;
  creditorName: string;
  creditorIban: string;
  remittance: string;
}

/** A SEPA credit transfer file (pain.001.001.03) in EUR, paid from the host's account. */
export function sepaFile(input: {
  messageId: string;
  debtorName: string;
  debtorIban: string;
  debtorBic: string | null;
  executionDate: string;
  transfers: SepaTransfer[];
}): string {
  const total = input.transfers.reduce((s, t) => s + t.amountCents, 0);
  // zone: utc – the file's creation as an instant, with its zone, so no bank reads it as its own local time
  const now = `${new Date().toISOString().slice(0, 19)}Z`;
  const tx = input.transfers
    .map(
      (t) => `      <CdtTrfTxInf>
        <PmtId><EndToEndId>${xml(sepaText(t.endToEndId, 35))}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">${amount(t.amountCents)}</InstdAmt></Amt>
        <Cdtr><Nm>${xml(sepaText(t.creditorName, 70))}</Nm></Cdtr>
        <CdtrAcct><Id><IBAN>${xml(t.creditorIban)}</IBAN></Id></CdtrAcct>
        <RmtInf><Ustrd>${xml(sepaText(t.remittance, 140))}</Ustrd></RmtInf>
      </CdtTrfTxInf>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${xml(sepaText(input.messageId, 35))}</MsgId>
      <CreDtTm>${now}</CreDtTm>
      <NbOfTxs>${input.transfers.length}</NbOfTxs>
      <CtrlSum>${amount(total)}</CtrlSum>
      <InitgPty><Nm>${xml(sepaText(input.debtorName, 70))}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${xml(sepaText(input.messageId, 35))}</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <NbOfTxs>${input.transfers.length}</NbOfTxs>
      <CtrlSum>${amount(total)}</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>
      <ReqdExctnDt>${input.executionDate}</ReqdExctnDt>
      <Dbtr><Nm>${xml(sepaText(input.debtorName, 70))}</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>${xml(input.debtorIban)}</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId>${input.debtorBic ? `<BIC>${xml(input.debtorBic)}</BIC>` : "<Othr><Id>NOTPROVIDED</Id></Othr>"}</FinInstnId></DbtrAgt>
      <ChrgBr>SLEV</ChrgBr>
${tx}
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
`;
}
