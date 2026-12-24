import { $, component$, sync$, useConstant, useId, useSignal } from "@qwik.dev/core";
import { CaretDown, Check, Icon } from "./icon.tsx";
import type { Choice } from "./search-picker.tsx";
import "./choice.css";
import "./select.css";

type Props = {
  label: string;
  options: readonly Choice[];
  value: string;
  change$: (id: string) => void;
  showLabel?: boolean;
  disabled?: boolean;
  name?: string;
  display?: string;
};

// The trigger keeps keyboard focus. Highlighting an option never changes the
// committed value, including when the caller declines a change.
export const Select = component$(({ label, options, value, change$, showLabel, disabled, name, display }: Props) => {
  const id = useId();
  const trigger = useSignal<HTMLButtonElement>();
  const menu = useSignal<HTMLElement>();
  const cursor = useSignal<string>();
  const search = useConstant(() => ({ prefix: "", last: 0 }));
  const selected = options.find((item) => item.id === value);
  const open = cursor.value !== undefined;
  const active = options.findIndex((item) => item.id === cursor.value);
  const optionId = (index: number) => `${id}-option-${index}`;

  function choose(item: Choice) {
    menu.value?.hidePopover();
    trigger.value?.focus({ preventScroll: true });
    if (!disabled && item.id !== value) change$(item.id);
  }
  function highlight(index: number) {
    cursor.value = options[index].id;
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  }
  return (
    <span class="ui-select" data-empty={value === ""}>
      {showLabel && <label for={id}>{label}</label>}
      {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
      <button
        type="button"
        class="select-trigger"
        id={id}
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={active < 0 ? undefined : optionId(active)}
        popovertarget={`${id}-options`}
        disabled={disabled || !options.length}
        ref={trigger}
        onKeyDown$={[
          sync$((event: KeyboardEvent, el: HTMLButtonElement) => {
            if (event.isComposing || event.metaKey || event.ctrlKey) return;
            if (["Home", "End", "ArrowDown", "ArrowUp"].includes(event.key)) event.preventDefault();
            if (el.popoverTargetElement?.matches(":popover-open") && ["Enter", " ", "Escape"].includes(event.key)) {
              event.preventDefault();
            }
          }),
          $((event: KeyboardEvent, el: HTMLButtonElement) => {
            if (event.isComposing || event.metaKey || event.ctrlKey || !options.length) return;
            const key = event.key;
            if (key === "Tab" || key === "Escape") {
              menu.value?.hidePopover();
              return;
            }
            if (key === "Enter" || key === " ") {
              if (open && options[active]) choose(options[active]);
              return;
            }
            const arrow = key === "ArrowDown" || key === "ArrowUp";
            if (!arrow && key !== "Home" && key !== "End" && (event.altKey || key.length !== 1)) return;
            if (!open) el.click();
            if (arrow) {
              if (open) highlight((active + (key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
            } else if (key === "Home" || key === "End") {
              highlight(key === "Home" ? 0 : options.length - 1);
            } else {
              const letter = key.toLocaleLowerCase();
              search.prefix = event.timeStamp - search.last < 650 ? search.prefix + letter : letter;
              search.last = event.timeStamp;
              if (search.prefix === letter + letter) search.prefix = letter;
              for (let offset = 0; offset < options.length; offset++) {
                const index =
                  (Math.max(0, active) + offset + Number(search.prefix.length === 1 && open)) % options.length;
                if (options[index].label.toLocaleLowerCase().startsWith(search.prefix)) {
                  highlight(index);
                  break;
                }
              }
            }
          })
        ]}
      >
        <span>{display ?? selected?.label}</span>
        <Icon icon={CaretDown} size={14} />
      </button>
      <span
        id={`${id}-options`}
        ref={menu}
        class="select-menu"
        popover="auto"
        role="listbox"
        aria-label={label}
        onBeforeToggle$={(event) => {
          search.prefix = "";
          cursor.value = event.newState === "open" ? (selected ?? options[0])?.id : undefined;
        }}
        onToggle$={(_, el) => {
          if (el.matches(":popover-open")) el.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
        }}
      >
        {/* Qwik drops empty keys. Keep the "Not set" row mounted as the cursor moves. */}
        {options.map((item, index) => (
          <span
            key={`choice:${item.id}`}
            id={optionId(index)}
            role="option"
            class="choice-option"
            aria-selected={item.id === value}
            data-active={index === active}
            preventdefault:mousedown
            onPointerMove$={(event) => {
              if (event.pointerType === "mouse") cursor.value = item.id;
            }}
            onClick$={() => choose(item)}
          >
            <span class="choice-check">
              <Icon icon={Check} />
            </span>
            <span>{item.label}</span>
          </span>
        ))}
      </span>
    </span>
  );
});
