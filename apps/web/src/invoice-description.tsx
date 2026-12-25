import { component$, useConstant, useId, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import type { DescriptionPart } from "../../../packages/contracts/index.ts";
import { Icon, Plus } from "../../../packages/ui/icon.tsx";

type Field = Exclude<DescriptionPart, string>["field"];
const labels: Record<Field, string> = { project: "Project", period: "Period", time: "Time", client: "Client" };
const fields = Object.keys(labels) as Field[];

export function descriptionText(parts: DescriptionPart[], values: Record<Field, string>) {
  return parts
    .map((part) => (typeof part === "string" ? part : values[part.field]))
    .join("")
    .trim();
}

function piece(field: Field) {
  const el = document.createElement("span");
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
    if (field) parts.push({ field });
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

type Props = { parts: DescriptionPart[]; text: string; change$: (parts: DescriptionPart[]) => void };

export const InvoiceDescription = component$(({ parts, text, change$ }: Props) => {
  const id = useId();
  const root = useSignal<HTMLElement>();
  const editor = useSignal<HTMLDivElement>();
  const initial = useConstant(() => parts);
  const caret = useConstant(() => ({ range: undefined as Range | undefined }));
  useVisibleTask$(
    ({ cleanup }) => {
      const el = editor.value!;
      const panel = root.value!;
      // Qwik RC6's contentEditable type predates the plaintext-only mode.
      el.contentEditable = "plaintext-only";
      el.replaceChildren(...initial.map((part) => (typeof part === "string" ? part : piece(part.field))));
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      cleanup(() => listeners.abort());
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
          // Chromium inserts two newlines before a non-editable inline span in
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
      // The preview is another drop target for the same public fields.
      // Use the editor's insertion path so the preview and autosave agree.
      const preview = panel.closest(".invoice-editor")?.querySelector(".invoice-live");
      preview?.addEventListener(
        "dragover",
        (event) => {
          if (!dragging || !(event.target instanceof Element)) return;
          const work = event.target.closest<HTMLElement>("[data-document-block=work]");
          if (!work) return;
          event.preventDefault();
          work.dataset.dropping = "true";
        },
        options
      );
      const clearPreview = () => preview?.querySelector("[data-document-block=work]")?.removeAttribute("data-dropping");
      panel.addEventListener("dragend", clearPreview, options);
      preview?.addEventListener(
        "drop",
        (event) => {
          if (!dragging || !(event.target instanceof Element) || !event.target.closest("[data-document-block=work]"))
            return;
          event.preventDefault();
          clearPreview();
          const field = fields.find((key) => key === dragging?.dataset.field);
          if (field) insert(el, el.contains(dragging) ? dragging : piece(field));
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
          const field = fields.find((key) => key === dragging?.dataset.field);
          if (!dragging || !field) return;
          const range = dropRange(event.clientX, event.clientY);
          if (!range || !el.contains(range.startContainer) || dragging.contains(range.startContainer)) return;
          const target = range.startContainer.parentElement?.closest<HTMLElement>("[data-field]");
          if (target) {
            const box = target.getBoundingClientRect();
            if (event.clientX < box.left + box.width / 2) range.setStartBefore(target);
            else range.setStartAfter(target);
            range.collapse(true);
          }
          insert(el, el.contains(dragging) ? dragging : piece(field), range);
        },
        options
      );
    },
    { strategy: "document-ready" }
  );

  return (
    <section class="invoice-description" ref={root}>
      <div class="row">
        <h2 id={id}>Public description</h2>
        <small data-invalid={text.length > 300}>{text.length}/300</small>
      </div>
      <div
        ref={editor}
        class="description-editor"
        role="textbox"
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
        aria-multiline="true"
        aria-required="true"
        aria-invalid={text.length > 300}
        onInput$={(_, el) => change$(readParts(el))}
      />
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
        <small id={`${id}-hint`}>Click or drag a field into the text or invoice preview.</small>
      </div>
      <div class="description-output" draggable data-document-block="work">
        <small>Client sees</small>
        <p>{text || "Add a description."}</p>
      </div>
    </section>
  );
});
