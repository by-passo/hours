import { component$, useConstant, useId, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import type { DescriptionPart } from "../../../packages/contracts/index.ts";
import { invoiceFields, type InvoiceDisplay, type InvoiceField } from "../../../packages/contracts/invoice.ts";
import { Icon, Plus } from "../../../packages/ui/icon.tsx";
import { names } from "./invoice-fields.ts";

type Field = Exclude<DescriptionPart, string>["field"];
const fields = ["project", "period", "time", "client"] as const;
const labels: Record<Field | InvoiceField, string> = { ...names, period: "Period", time: "Time", client: "Client" };

function piece(field: Field | InvoiceField, visible = true) {
  const el = document.createElement("button");
  el.type = "button";
  el.ariaPressed = String(visible);
  el.setAttribute("aria-label", labels[field]);
  el.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight");
  el.dataset.field = field;
  el.contentEditable = "false";
  el.draggable = true;
  el.textContent = labels[field];
  return el;
}

// The browser owns the caret, IME and text nodes. Only text and known fields
// cross the editor boundary, never pasted HTML or the rendered chip markup.
function readParts(editor: HTMLElement) {
  const parts: DescriptionPart[] = [];
  function text(value: string) {
    if (!value) return;
    const last = parts.at(-1);
    if (typeof last === "string") parts[parts.length - 1] = last + value;
    else parts.push(value);
  }
  function visit(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) return text(node.textContent ?? "");
    if (!(node instanceof HTMLElement)) return;
    const field = fields.find((key) => key === node.dataset.field);
    if (field) parts.push(node.ariaPressed === "false" ? { field, visible: false } : { field });
    else if (node.tagName === "BR") {
      if (node.nextSibling) text("\n");
    } else {
      if (node.tagName === "DIV" && node.previousSibling) text("\n");
      node.childNodes.forEach(visit);
    }
  }
  editor.childNodes.forEach(visit);
  return parts;
}

function readFields(editor: HTMLElement) {
  const items: InvoiceDisplay["fields"] = [];
  for (const child of editor.children) {
    const field = invoiceFields.find((key) => key === child.getAttribute("data-field"));
    if (field) items.push({ field, visible: child.ariaPressed === "true" });
  }
  return items;
}

// Moving between field positions must leave the intervening text in place,
// especially the separator between Project and Period in the default summary.
function moveField(editor: HTMLElement, source: HTMLElement, target: HTMLElement) {
  const chips = Array.from(editor.querySelectorAll<HTMLElement>("[data-field]"));
  const from = chips.indexOf(source);
  const to = chips.indexOf(target);
  if (from === to || from < 0 || to < 0) return;
  const positions = chips.map((chip) => {
    const marker = document.createTextNode("");
    chip.replaceWith(marker);
    return marker;
  });
  chips.splice(to, 0, ...chips.splice(from, 1));
  positions.forEach((marker, i) => marker.replaceWith(chips[i]));
}

function selectedRange(editor: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (editor.contains(range.commonAncestorContainer)) return range.cloneRange();
}

function dropRange(x: number, y: number) {
  const position = document.caretPositionFromPoint?.(x, y);
  if (!position) return document.caretRangeFromPoint?.(x, y);
  const range = document.createRange();
  range.setStart(position.offsetNode, position.offset);
  range.collapse(true);
  return range;
}

function insert(editor: HTMLElement, node: Node, range?: Range) {
  editor.focus();
  if (range && editor.contains(range.commonAncestorContainer)) {
    range.deleteContents();
    range.insertNode(node);
  } else editor.append(node);
  const caret = document.createRange();
  caret.setStartAfter(node);
  caret.collapse(true);
  editor.normalize();
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(caret);
  editor.dispatchEvent(new Event("input", { bubbles: true }));
}

type Props =
  | { parts: DescriptionPart[]; text: string; reused: boolean; change$: (parts: DescriptionPart[]) => void }
  | { fields: InvoiceDisplay["fields"]; change$: (fields: InvoiceDisplay["fields"]) => void };

// Both formats use the same draggable toggle buttons. The line format has
// one of each field in a fixed set, while the summary also accepts free text.
export const InvoiceFieldEditor = component$((props: Props) => {
  const freeText = "parts" in props;
  const id = useId();
  const root = useSignal<HTMLElement>();
  const editor = useSignal<HTMLDivElement>();
  const initial = useConstant(() => (freeText ? props.parts : props.fields));
  const caret = useConstant(() => ({ range: undefined as Range | undefined }));
  useVisibleTask$(
    ({ cleanup }) => {
      const el = editor.value!;
      const panel = root.value!;
      // Qwik RC6's contentEditable type predates the plaintext-only mode.
      if (freeText) el.contentEditable = "plaintext-only";
      el.replaceChildren(...initial.map((part) => (typeof part === "string" ? part : piece(part.field, part.visible))));
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      cleanup(() => listeners.abort());
      const changed = () => el.dispatchEvent(new Event("input", { bubbles: true }));
      el.addEventListener(
        "click",
        (event) => {
          const chip = event.target;
          if (!(chip instanceof HTMLButtonElement)) return;
          chip.ariaPressed = String(chip.ariaPressed !== "true");
          changed();
        },
        options
      );
      el.addEventListener(
        "keydown",
        (event) => {
          const chip = event.target;
          if (!(chip instanceof HTMLButtonElement) || !event.altKey) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const left = event.key === "ArrowLeft";
          const neighbor = left ? chip.previousElementSibling : chip.nextElementSibling;
          if (neighbor instanceof HTMLButtonElement) moveField(el, chip, neighbor);
          else if (left && chip.previousSibling) chip.previousSibling.before(chip);
          else if (!left && chip.nextSibling) chip.nextSibling.after(chip);
          else return;
          chip.focus();
          changed();
        },
        options
      );
      if (freeText) {
        el.addEventListener(
          "blur",
          () => {
            caret.range = selectedRange(el);
          },
          options
        );
        el.addEventListener(
          "beforeinput",
          (event) => {
            if (event.inputType !== "insertParagraph" && event.inputType !== "insertLineBreak") return;
            const range = selectedRange(el);
            // Chromium inserts two newlines before a non-editable inline field in
            // plaintext-only mode. Keep native end-of-field caret handling otherwise.
            if (!range || !range.collapsed) return;
            const { startContainer: node, startOffset: offset } = range;
            const next =
              node === el ? el.childNodes[offset] : offset === node.textContent?.length ? node.nextSibling : null;
            if (next instanceof HTMLElement && next.dataset.field) {
              event.preventDefault();
              insert(el, document.createTextNode("\n"), range);
            }
          },
          options
        );
      }

      // DataTransfer and the drop caret are available only synchronously.
      let dragging: HTMLElement | undefined;
      panel.addEventListener(
        "dragstart",
        (event) => {
          const item = event.target instanceof HTMLElement && event.target.closest<HTMLElement>("[data-field]");
          if (!item || !event.dataTransfer) return;
          dragging = item;
          event.dataTransfer.setData("text/plain", item.textContent ?? "");
          event.dataTransfer.effectAllowed = el.contains(item) ? "move" : "copy";
        },
        options
      );
      panel.addEventListener(
        "dragend",
        () => {
          dragging = undefined;
          delete el.dataset.dropping;
        },
        options
      );
      el.addEventListener(
        "dragover",
        (event) => {
          event.preventDefault();
          if (dragging) el.dataset.dropping = "true";
        },
        options
      );
      el.addEventListener(
        "dragleave",
        () => {
          delete el.dataset.dropping;
        },
        options
      );
      el.addEventListener(
        "drop",
        (event) => {
          event.preventDefault();
          delete el.dataset.dropping;
          const source = dragging;
          dragging = undefined;
          if (!source || source === event.target) return;
          if (el.contains(source) && event.target instanceof HTMLButtonElement) {
            moveField(el, source, event.target);
            changed();
            return;
          }
          if (!freeText) {
            el.append(source);
            changed();
            return;
          }
          const field = fields.find((key) => key === source.dataset.field);
          if (!field) return;
          const range = dropRange(event.clientX, event.clientY);
          if (!range || !el.contains(range.startContainer) || source.contains(range.startContainer)) return;
          const target = range.startContainer.parentElement?.closest<HTMLElement>("[data-field]");
          if (target) {
            const box = target.getBoundingClientRect();
            if (event.clientX < box.left + box.width / 2) range.setStartBefore(target);
            else range.setStartAfter(target);
            range.collapse(true);
          }
          insert(el, el.contains(source) ? source : piece(field), range);
        },
        options
      );
    },
    { strategy: "document-ready" }
  );

  return (
    <section class={freeText ? "invoice-description" : "invoice-options"} ref={root}>
      {freeText ? (
        <div class="row">
          <h2 id={id}>Public description</h2>
          <small data-invalid={props.text.length > 300}>{props.text.length}/300</small>
        </div>
      ) : (
        <strong id={id}>Show in invoice</strong>
      )}
      {freeText && props.reused && <small>From this project’s last invoice. Check the wording and dates.</small>}
      <div
        key="editor"
        ref={editor}
        class={freeText ? "field-editor description-editor" : "field-editor line-editor"}
        role={freeText ? "textbox" : "group"}
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
        aria-multiline={freeText || undefined}
        aria-required={freeText || undefined}
        aria-invalid={freeText ? props.text.length > 300 : undefined}
        onInput$={(_, el) => (freeText ? props.change$(readParts(el)) : props.change$(readFields(el)))}
      />
      {freeText && (
        <div class="description-tools" role="group" aria-label="Insert a field">
          {fields.map((field) => (
            <button
              key={field}
              type="button"
              draggable
              data-field={field}
              aria-label={`Insert ${labels[field].toLowerCase()}`}
              onClick$={() => {
                const el = editor.value!;
                insert(el, piece(field), selectedRange(el) ?? caret.range);
              }}
            >
              <Icon icon={Plus} size={12} /> {labels[field]}
            </button>
          ))}
        </div>
      )}
      <small id={`${id}-hint`}>Click a field to show or hide it. Drag or use Alt + ← / → to reorder.</small>
    </section>
  );
});
