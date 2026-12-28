import { component$, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import {
  InvoiceDocument,
  type DocumentEditor,
  type InvoiceDocumentModel
} from "../../../packages/ui/invoice-document.tsx";
import "./invoice-preview.css";

type Props = { invoice: InvoiceDocumentModel; edit?: DocumentEditor };

export const InvoicePreview = component$(({ invoice, edit }: Props) => {
  const preview = useSignal<HTMLDivElement>();
  const count = useSignal(1);
  useVisibleTask$(({ cleanup }) => {
    if (!CSS.supports("(column-height: 1px) and (column-wrap: wrap)")) return;
    const stack = preview.value!;
    // The browser flows the real document across pages. Only the paper and
    // page numbers repeat, so there is one set of controls and one print tree.
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width) return;
      const gap = parseFloat(getComputedStyle(stack).rowGap);
      count.value = Math.max(1, Math.round((height + gap) / ((width * 297) / 210 + gap)));
    });
    observer.observe(stack);
    cleanup(() => observer.disconnect());
  });
  return (
    <div class="invoice-preview" ref={preview}>
      <div class="invoice-sheets" aria-hidden="true">
        {Array.from({ length: count.value }, (_, index) => (
          <div key={index} class="invoice-sheet">
            {count.value > 1 && (
              <span>
                Page {index + 1} of {count.value}
              </span>
            )}
          </div>
        ))}
      </div>
      <InvoiceDocument invoice={invoice} edit={edit} />
    </div>
  );
});
