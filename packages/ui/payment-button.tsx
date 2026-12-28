import type { PaymentLink } from "../contracts/invoice.ts";
import { paymentPalette } from "./contrast.ts";
import { ArrowSquareOut, Icon } from "./icon.tsx";
import "./payment-button.css";

export function paymentStyle(color: string) {
  const light = paymentPalette(color, false);
  const dark = paymentPalette(color, true);
  return {
    "--provider-fill": `light-dark(${light.fill}, ${dark.fill})`,
    "--provider-text": `light-dark(${light.foreground}, ${dark.foreground})`,
    "--provider-accent": `light-dark(${light.accent}, ${dark.accent})`
  };
}

export function paymentLabel(link: PaymentLink, pt = false) {
  if (link.kind === "invoices") return pt ? "Ver faturas em aberto" : "View outstanding invoices";
  if (link.kind === "time") return pt ? "Ver relatório de horas" : "View time report";
  return (pt ? "Pagar com " : "Pay with ") + link.provider;
}

export function ProviderIcon({ link }: { link: Pick<PaymentLink, "icon" | "provider"> }) {
  return (
    <span class="provider-icon" aria-hidden="true">
      {link.icon ? (
        <img draggable={false} width={18} height={18} alt="" src={link.icon} />
      ) : (
        link.provider.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

export function PaymentButton({ link, pt, preview }: { link: PaymentLink; pt?: boolean; preview?: boolean }) {
  const content = (
    <>
      <ProviderIcon link={link} />
      {paymentLabel(link, pt)}
      <Icon icon={ArrowSquareOut} size={15} />
    </>
  );
  const props = { class: "payment-button", style: paymentStyle(link.color) };
  return preview ? (
    <span {...props}>{content}</span>
  ) : (
    <a {...props} href={link.url} target="_blank" rel="noopener noreferrer">
      {content}
    </a>
  );
}
