import type { InvoiceSection, PaymentLink } from "../../../packages/contracts/invoice.ts";
import { paymentBlocks } from "../../../packages/ui/invoice-document.tsx";

type Layout = { order: InvoiceSection[]; paymentLinks: PaymentLink[]; instructionIndex: number };

export function moveBlock(layout: Layout, from: string, to: string): Partial<Layout> | undefined {
  if (from === to) return;
  const order = [...layout.order];
  const source = order.findIndex((item) => item === from);
  const target = order.findIndex((item) => item === to);
  if (source >= 0 && target >= 0) {
    order.splice(target, 0, ...order.splice(source, 1));
    return { order };
  }
  const blocks = paymentBlocks(layout.paymentLinks.length, layout.instructionIndex);
  const start = blocks.indexOf(from);
  const end = blocks.indexOf(to);
  if (start < 0 || end < 0) return;
  blocks.splice(end, 0, ...blocks.splice(start, 1));
  return {
    paymentLinks: blocks.filter((item) => item !== "text").map((item) => layout.paymentLinks[Number(item)]),
    instructionIndex: blocks.indexOf("text")
  };
}

// Accept only a drag started in this editor. External HTML and URLs must
// never supply a payment destination or edit the document.
export function previewDrops(root: HTMLElement, move: (from: string, to: string) => void) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let source: string | undefined;
  let selector = "";
  let over: HTMLElement | undefined;
  const clear = () => {
    if (over) delete over.dataset.dropping;
    over = undefined;
  };
  function target(event: DragEvent) {
    const element = event.target;
    if (source === undefined || !(element instanceof HTMLElement) || !element.closest(".invoice-live")) return;
    return element.closest<HTMLElement>(selector);
  }
  root.addEventListener(
    "dragstart",
    (event) => {
      if (!(event.target instanceof HTMLElement)) return;
      const el = event.target.closest<HTMLElement>("[data-payment-block], [data-document-block]");
      if (!el || event.target instanceof HTMLAnchorElement) return;
      const payment = el.dataset.paymentBlock;
      selector = payment === undefined ? "[data-document-block]" : "[data-payment-block]";
      source = payment ?? el.dataset.documentBlock;
      event.dataTransfer?.setData("application/x-invoice-block", source ?? "");
    },
    options
  );
  root.addEventListener(
    "dragover",
    (event) => {
      const el = target(event);
      if (el !== over) clear();
      if (!el) return;
      event.preventDefault();
      over = el;
      el.dataset.dropping = "true";
    },
    options
  );
  root.addEventListener(
    "drop",
    (event) => {
      const el = target(event);
      if (!el || source === undefined) return;
      event.preventDefault();
      const to = el.dataset.paymentBlock ?? el.dataset.documentBlock;
      if (to !== undefined) move(source, to);
      clear();
      source = undefined;
    },
    options
  );
  root.addEventListener(
    "dragend",
    () => {
      clear();
      source = undefined;
    },
    options
  );
  return () => controller.abort();
}
