import type { InvoiceSection, PaymentLink } from "../../../packages/contracts/invoice.ts";

type Layout = { order: InvoiceSection[]; paymentLinks: PaymentLink[] };

export function moveBlock(layout: Layout, from: string, to: string): Partial<Layout> | undefined {
  if (from === to) return;
  const order = [...layout.order];
  const source = order.findIndex((item) => item === from);
  const target = order.findIndex((item) => item === to);
  if (source >= 0 && target >= 0) {
    order.splice(target, 0, ...order.splice(source, 1));
    return { order };
  }
  // Moving buttons preserves the position of any existing free-form text.
  const links = [...layout.paymentLinks];
  const start = links.findIndex((_, index) => String(index) === from);
  const end = links.findIndex((_, index) => String(index) === to);
  if (start < 0 || end < 0) return;
  links.splice(end, 0, ...links.splice(start, 1));
  return { paymentLinks: links };
}

// Accept only a drag started in this editor. External HTML and URLs must
// never supply a payment destination or edit the document.
export function paymentDrops(root: HTMLElement, move: (from: string, to: string) => void) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let source: string | undefined;
  let over: HTMLElement | undefined;
  const clear = () => {
    if (over) delete over.dataset.dropping;
    over = undefined;
  };
  function target(event: DragEvent) {
    const element = event.target;
    if (source === undefined || !(element instanceof HTMLElement)) return;
    return element.closest<HTMLElement>("[data-payment-chip]");
  }
  root.addEventListener(
    "dragstart",
    (event) => {
      if (!(event.target instanceof HTMLElement)) return;
      source = event.target.dataset.paymentChip;
      if (source === undefined) return;
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      event.dataTransfer?.setData("application/x-invoice-block", source);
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
    "dragleave",
    (event) => {
      if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))) clear();
    },
    options
  );
  root.addEventListener(
    "drop",
    (event) => {
      const el = target(event);
      if (!el || source === undefined) return;
      event.preventDefault();
      const to = el.dataset.paymentChip;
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
