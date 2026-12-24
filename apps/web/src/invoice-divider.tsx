import { component$, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import "./invoice-divider.css";

const splitKey = (account: string) => `hours:invoice-split:${account}`;

function readSplit(account: string) {
  try {
    const ratio = Number(localStorage.getItem(splitKey(account)));
    if (ratio > 0 && ratio < 1) return ratio;
  } catch {
    // Storage can be unavailable in a private window.
  }
}

export function saveInvoiceSplit(account: string, ratio?: number) {
  try {
    if (ratio === undefined) localStorage.removeItem(splitKey(account));
    else localStorage.setItem(splitKey(account), String(ratio));
  } catch {
    // Keep the current split usable without persistence.
  }
}

export const InvoiceDivider = component$(({ account }: { account: string }) => {
  const divider = useSignal<HTMLDivElement>();
  useVisibleTask$(
    ({ cleanup }) => {
      const handle = divider.value!;
      const editor = handle.parentElement!;
      const events = new AbortController();
      const options = { signal: events.signal };
      let preferred = readSplit(account);
      let drag: { id: number; start: number; width: number } | undefined;
      let width = 0;
      let min = 0;
      let max = 0;
      let size = 0;

      // Update the grid directly during a drag, without rerendering the form,
      // focused inputs or preview. Only a deliberate resize changes the preference.
      function resize(next: number, animate = false) {
        size = Math.min(max, Math.max(min, next));
        editor.toggleAttribute("data-adjust-split", animate);
        editor.style.setProperty("--form-width", `${size}px`);
        const percent = Math.round((100 * size) / width);
        handle.setAttribute("aria-valuenow", String(percent));
        handle.setAttribute("aria-valuetext", `${percent}% form, ${100 - percent}% preview`);
      }
      function layout(animate = false) {
        width = editor.clientWidth;
        if (!width || !handle.getClientRects().length) return;
        min = Math.max(380, 0.45 * width);
        max = Math.min(width - 280, 0.75 * width);
        handle.setAttribute("aria-valuemin", String(Math.round((100 * min) / width)));
        handle.setAttribute("aria-valuemax", String(Math.round((100 * max) / width)));
        const preview = Math.min(width * 0.42, Math.max(300, editor.clientHeight * 0.7), 610);
        resize(preferred === undefined ? width - preview : preferred * width, animate);
      }
      function commit() {
        preferred = size / width;
        saveInvoiceSplit(account, preferred);
      }
      function reset() {
        preferred = undefined;
        saveInvoiceSplit(account);
        layout(true);
      }
      handle.addEventListener(
        "pointerdown",
        (event) => {
          if (drag || !event.isPrimary || event.button !== 0) return;
          event.preventDefault();
          handle.focus({ preventScroll: true });
          handle.setPointerCapture(event.pointerId);
          drag = { id: event.pointerId, start: event.clientX, width: size };
          handle.setAttribute("data-dragging", "");
        },
        options
      );
      handle.addEventListener(
        "pointermove",
        (event) => {
          if (drag?.id === event.pointerId) resize(drag.width + event.clientX - drag.start);
        },
        options
      );
      handle.addEventListener(
        "pointerup",
        (event) => {
          if (drag?.id !== event.pointerId) return;
          if (size !== drag.width) commit();
          drag = undefined;
          handle.removeAttribute("data-dragging");
        },
        options
      );
      handle.addEventListener(
        "lostpointercapture",
        () => {
          if (!drag) return;
          drag = undefined;
          handle.removeAttribute("data-dragging");
          layout(true);
        },
        options
      );
      handle.addEventListener("dblclick", reset, options);
      handle.addEventListener(
        "keydown",
        (event) => {
          if (drag || event.ctrlKey || event.metaKey || event.altKey) return;
          const step = event.shiftKey ? 48 : 16;
          const next: Record<string, number> = { ArrowLeft: size - step, ArrowRight: size + step, Home: min, End: max };
          if (event.key !== "Enter" && !Object.hasOwn(next, event.key)) return;
          event.preventDefault();
          if (event.key === "Enter") return reset();
          resize(next[event.key], true);
          commit();
        },
        options
      );
      const observer = new ResizeObserver(() => layout());
      observer.observe(editor);
      layout();
      cleanup(() => {
        observer.disconnect();
        events.abort();
      });
    },
    { strategy: "document-ready" }
  );
  return (
    <div
      ref={divider}
      class="invoice-divider"
      role="separator"
      aria-label="Resize invoice preview"
      aria-description="Drag or use the arrow keys. Double-click or press Enter to reset."
      aria-controls="invoice-form"
      aria-orientation="vertical"
      tabIndex={0}
    />
  );
});
