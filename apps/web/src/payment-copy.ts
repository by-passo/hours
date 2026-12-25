import { z } from "zod";
import { invoiceLink } from "../../../packages/billing/instructions.ts";
import { requireValid, type Currency, type InvoiceDraft } from "../../../packages/contracts/index.ts";

export type InstructionLanguage = NonNullable<InvoiceDraft["instructionLanguage"]>;

export function paymentDefaults(client: { language?: string; currency: Currency; methods?: readonly string[] }) {
  const language: InstructionLanguage = /^(pt(?:-br)?|portugu[eê]s(?:e)?)$/i.test(client.language ?? "") ? "pt" : "en";
  return {
    language,
    payment: client.currency === "USD" && !!client.methods?.includes("Higlobe"),
    pix: !!client.methods?.includes("Pix")
  };
}

type Details = {
  provider?: string;
  payment?: string;
  accepted?: string;
  pix?: string;
  rate?: string;
  date?: string;
  source?: string;
  key?: string;
  keyType?: string;
  recipient?: string;
  institution?: string;
  time?: string;
  invoices?: string;
};

// Generate text once, not a live binding. The owner can rearrange or rewrite
// any paragraph without a later change to the client rewriting this invoice.
export function buildPaymentCopy(language: InstructionLanguage, currency: Currency, details: Details) {
  const { payment, accepted, pix, rate, date, source, key, keyType, recipient, institution, time, invoices } = details;
  const pt = language === "pt";
  for (const link of [payment, pix, invoices, time]) {
    if (link) requireValid(invoiceLink(link), "Use an HTTPS link without login details or a private portal token.");
  }
  const paragraphs: string[] = [];
  if (invoices) {
    const intro = pt ? "Consulte suas faturas em aberto aqui:" : "View your outstanding invoices here:";
    paragraphs.push(`${intro}\n${invoices}`);
  }
  if (payment) {
    const via = details.provider ? (pt ? " com " : " with ") + details.provider : "";
    const intro = pt
      ? `Para pagar esta fatura${via}, use o link abaixo:`
      : `To pay this invoice${via}, use the following link:`;
    const methods = accepted ? `\n(${pt ? "Aceita" : "Accepts"} ${accepted})` : "";
    paragraphs.push(`${intro}\n${payment}${methods}`);
  }
  if (pix) {
    const intro = pt
      ? payment
        ? "Se preferir pagar via Pix, use o link abaixo:"
        : "Para pagar via Pix, use o link abaixo:"
      : payment
        ? "If you prefer to pay via Pix, use the following link:"
        : "To pay via Pix, use the following link:";
    let conversion = "";
    if (rate || date || source) {
      requireValid(
        currency === "USD" &&
          rate &&
          /^\d{1,6}([.,]\d{1,8})?$/.test(rate) &&
          Number(rate.replace(",", ".")) > 0 &&
          date &&
          z.iso.date().safeParse(date).success,
        "Enter a positive BRL rate and the date of the USD quote."
      );
      const day = new Date(`${date}T00:00:00Z`).toLocaleDateString(pt ? "pt-BR" : "en-US", {
        dateStyle: "medium",
        timeZone: "UTC"
      });
      const value = rate.replace(/[.,]/, pt ? "," : ".");
      conversion = `\n(${pt ? "Câmbio" : "Exchange rate"}${source ? ` · ${source}` : ""}: US$1 = R$${value} · ${day})`;
    }
    paragraphs.push(`${intro}${conversion}\n${pix}`);
  }
  if (key) {
    requireValid(recipient && institution, "Enter the Pix recipient and institution.");
    const intro = pt
      ? pix || payment
        ? "Caso prefira, transfira diretamente para a chave Pix abaixo:"
        : "Transfira diretamente para a chave Pix abaixo:"
      : "For a direct Pix transfer, use the details below:";
    paragraphs.push(
      [
        intro,
        `${pt ? "Chave Pix" : "Pix key"}${keyType ? ` (${keyType})` : ""}: ${key}`,
        `${pt ? "Favorecido" : "Recipient"}: ${recipient}`,
        `${pt ? "Instituição" : "Institution"}: ${institution}`
      ].join("\n")
    );
  }
  if (time) {
    const intro = pt
      ? "Veja o detalhamento das horas trabalhadas aqui:"
      : "View a detailed breakdown of the time tracked here:";
    paragraphs.push(`${intro}\n${time}`);
  }
  requireValid(paragraphs.length, "Select at least one section to add.");
  return paragraphs.join("\n\n");
}
