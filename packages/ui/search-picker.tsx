import { $, component$, sync$, useId, useSignal } from "@qwik.dev/core";
import { CaretDown, Check, Icon, Plus, Search } from "./icon.tsx";
import "./choice.css";
import "./search-picker.css";

export type Choice = { id: string; label: string; detail?: string; hint?: string };
type Props = {
  label: string;
  list: string;
  placeholder: string;
  selected: Choice;
  icon?: string;
  compact?: boolean;
  disabled?: boolean;
  matches: (query: string) => Choice[];
  change$: (id: string) => void;
  addLabel?: string;
  add$?: () => void;
};

// The committed value lives outside the search box. Escape, Tab and
// light-dismiss can discard a search without editing a form field.
export const SearchPicker = component$(
  ({ label, list, placeholder, selected, icon, compact, disabled, matches, change$, addLabel, add$ }: Props) => {
    const id = useId();
    const picker = useSignal<HTMLDivElement>();
    const trigger = useSignal<HTMLButtonElement>();
    const search = useSignal<HTMLInputElement>();
    const results = useSignal<HTMLDivElement>();
    const options = useSignal<Choice[]>([]);
    const active = useSignal(0);
    function filter(query: string) {
      options.value = matches(query);
      active.value = query.trim()
        ? 0
        : Math.max(
            0,
            options.value.findIndex((item) => item.id === selected.id)
          );
      results.value?.scrollTo(0, 0);
    }
    function choose(value: string) {
      change$(value);
      picker.value?.hidePopover();
      trigger.value?.focus({ preventScroll: true });
    }
    return (
      <div class="picker-field">
        {!compact && <label for={id}>{label}</label>}
        <button
          type="button"
          disabled={disabled}
          id={id}
          ref={trigger}
          class="picker-trigger"
          popovertarget={`${id}-picker`}
          aria-haspopup="dialog"
          aria-label={`${label}: ${selected.label}${selected.detail ? `, ${selected.detail}` : ""}`}
        >
          {icon && <Icon icon={icon} size={19} />}
          <span class="picker-name">{selected.label}</span>
          {!compact && selected.detail && <span class="picker-detail">{selected.detail}</span>}
          {!disabled && <Icon icon={CaretDown} size={14} />}
        </button>
        <div
          class="search-picker"
          popover="auto"
          role="dialog"
          id={`${id}-picker`}
          ref={picker}
          aria-label={label}
          onBeforeToggle$={(event) => {
            // `toggle` can coalesce a close and quick reopen, or arrive after
            // typing starts. Reset before each transition, not after focus.
            if (event.newState === "open") {
              filter("");
            } else {
              if (search.value) search.value.value = "";
            }
          }}
          onToggle$={(_, el) => {
            // Native autofocus runs before toggle. Don't take focus back from the Add action.
            if (el.matches(":popover-open:not(:focus-within)")) search.value?.focus({ preventScroll: true });
          }}
        >
          <div class="picker-search">
            <Icon icon={Search} size={18} />
            <input
              type="text"
              ref={search}
              role="combobox"
              aria-label={`Search ${list.toLowerCase()}`}
              autoFocus
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={`${id}-results`}
              aria-activedescendant={options.value.length ? `${id}-${active.value}` : undefined}
              autoComplete="off"
              spellcheck={false}
              placeholder={placeholder}
              onInput$={(_, el) => filter(el.value)}
              onKeyDown$={[
                sync$((e: KeyboardEvent) => {
                  if (!e.isComposing && ["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) e.preventDefault();
                }),
                $((event: KeyboardEvent) => {
                  if (event.isComposing) return;
                  if (event.key === "Tab") {
                    if (!add$ || event.shiftKey) picker.value?.hidePopover();
                    return;
                  }
                  const items = options.value;
                  if (!items.length) return;
                  if (event.key === "Enter") {
                    choose(items[active.value].id);
                    return;
                  }
                  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                  active.value = (active.value + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
                  document.getElementById(`${id}-${active.value}`)?.scrollIntoView({ block: "nearest" });
                })
              ]}
            />
          </div>
          <div class="picker-results" ref={results} role="listbox" aria-label={list} id={`${id}-results`} tabIndex={-1}>
            {options.value.map((item, index) => (
              <div
                role="option"
                class="picker-option choice-option"
                key={`choice:${item.id}`}
                id={`${id}-${index}`}
                aria-selected={item.id === selected.id}
                data-active={active.value === index}
                preventdefault:mousedown
                onPointerMove$={(event) => {
                  if (event.pointerType === "mouse") active.value = index;
                }}
                onClick$={() => choose(item.id)}
              >
                <span class="choice-check">
                  <Icon icon={Check} />
                </span>
                <span class="picker-name">
                  {item.label}
                  {item.hint && <small>{item.hint}</small>}
                </span>
                {item.detail && <span class="picker-detail">{item.detail}</span>}
              </div>
            ))}
          </div>
          {!options.value.length && <div role="status">No matching {list.toLowerCase()}.</div>}
          {add$ && addLabel && (
            <button
              type="button"
              class="picker-add"
              onKeyDown$={(event) => {
                if (event.key === "Tab" && !event.shiftKey) picker.value?.hidePopover();
              }}
              onClick$={() => {
                picker.value?.hidePopover();
                add$();
              }}
            >
              <Icon icon={Plus} size={16} />
              {addLabel}
            </button>
          )}
        </div>
      </div>
    );
  }
);
