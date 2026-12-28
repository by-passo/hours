import { $, component$, Slot, sync$, useConstant, useId, useSignal, type JSXChildren } from "@qwik.dev/core";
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
  // Children supply the footer button's content. Actions never become form values.
  action$?: () => void;
  children?: JSXChildren;
};

// The trigger keeps keyboard focus. Highlighting an option never changes the
// committed value, including when the caller declines a change.
export const Select = component$((props: Props) => {
  const { label, options, value, change$, showLabel, disabled, name, display, action$ } = props;
  const id = useId();
  const trigger = useSignal<HTMLButtonElement>();
  const menu = useSignal<HTMLElement>();
  const cursor = useSignal<string | null>();
  const search = useConstant(() => ({ prefix: "", last: 0 }));
  const selected = options.find((item) => item.id === value);
  const open = cursor.value !== undefined;
  const active = options.findIndex((item) => item.id === cursor.value);
  const optionId = (index: number) => `${id}-option-${index}`;

  function close() {
    menu.value?.hidePopover();
    trigger.value?.focus({ preventScroll: true });
  }
  function choose(item: Choice) {
    close();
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
        popovertarget={`${id}-menu`}
        disabled={disabled || (!options.length && !action$)}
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
            if (event.isComposing || event.metaKey || event.ctrlKey) return;
            const key = event.key;
            if (key === "Tab" || key === "Escape") {
              if (!action$ || event.shiftKey || key === "Escape") menu.value?.hidePopover();
              return;
            }
            if (key === "Enter" || key === " ") {
              if (open && options[active]) choose(options[active]);
              return;
            }
            const arrow = key === "ArrowDown" || key === "ArrowUp";
            if (!arrow && key !== "Home" && key !== "End" && (event.altKey || key.length !== 1)) return;
            if (!open) el.click();
            if (!options.length) return;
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
        id={`${id}-menu`}
        ref={menu}
        class="select-menu"
        popover="auto"
        onBeforeToggle$={(event) => {
          search.prefix = "";
          cursor.value = event.newState === "open" ? ((selected ?? options[0])?.id ?? null) : undefined;
        }}
        onToggle$={(_, el) => {
          if (el.matches(":popover-open")) el.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
        }}
      >
        {/* Scrollable lists can otherwise intercept Tab on the way to the footer. */}
        <span role="listbox" id={`${id}-options`} aria-label={label} tabIndex={-1}>
          {/* Qwik drops empty keys. Keep the "Not set" row mounted as the cursor moves. */}
          {options.map((item, index) => (
            <span
              key={`choice:${item.id}`}
              id={optionId(index)}
              role="option"
              class="choice-option"
              aria-label={item.hint ? item.label : undefined}
              aria-describedby={item.hint ? `${optionId(index)}-hint` : undefined}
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
              <span>
                {item.label}
                {item.hint && <small id={`${optionId(index)}-hint`}>{item.hint}</small>}
              </span>
            </span>
          ))}
        </span>
        {action$ && (
          <button
            type="button"
            class="picker-add"
            disabled={disabled}
            onKeyDown$={(event) => {
              if (event.key === "Tab" && !event.shiftKey) menu.value?.hidePopover();
            }}
            onClick$={() => {
              close();
              action$();
            }}
          >
            <Slot />
          </button>
        )}
      </span>
    </span>
  );
});
