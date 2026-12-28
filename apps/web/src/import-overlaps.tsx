import { component$, Fragment, useId, useSignal, type Signal } from "@qwik.dev/core";
import { joinedInterval } from "../../../packages/import/overlaps.ts";
import { projectKey } from "../../../packages/import/project-colors.ts";
import { taskText } from "../../../packages/tracking/index.ts";
import { ink } from "../../../packages/ui/contrast.ts";
import { ArrowUpRight, Check, Icon, Intersect, Unite, X } from "../../../packages/ui/icon.tsx";
import { money } from "../../../packages/ui/money.ts";
import { Select } from "../../../packages/ui/select.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { bulkChoice, count, rowKey, type BulkChoice, type Decisions, type OverlapGroup } from "./import-review.ts";
import "./import-overlaps.css";

function elapsed(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return [hours && `${hours}h`, minutes && `${minutes}m`, rest && `${rest}s`].filter(Boolean).join(" ");
}

type Props = {
  groups: OverlapGroup[];
  colors: Map<string, string>;
  zone: string;
  pending: number;
  busy: boolean;
  decisions: Signal<Decisions>;
  selected: Signal<Set<string>>;
  allowed: Set<string>;
};

const actions = [
  { id: "both", label: "Keep both" },
  { id: "first", label: "First entry only" },
  { id: "last", label: "Last entry only" },
  { id: "history", label: "History only" }
] satisfies { id: BulkChoice; label: string }[];
const pageSize = 50;

export const ImportOverlaps = component$(
  ({ groups, colors, zone, pending, busy, decisions, selected, allowed }: Props) => {
    const description = useId();
    const dialog = useSignal<HTMLDialogElement>();
    const open = useSignal(false);
    const visible = useSignal(pageSize);
    const action = useSignal<BulkChoice>("both");
    const applied = useSignal("");
    const reviewable = groups.filter((g) => g.tracked.size < g.rows.length);
    const day = new Intl.DateTimeFormat("en", { timeZone: zone, dateStyle: "medium" });
    const clock = (timeStyle: "short" | "medium") =>
      new Intl.DateTimeFormat("en", { timeZone: zone, timeStyle, hourCycle: "h23" });
    const short = clock("short");
    const precise = clock("medium");

    // Copy the selection once, even for a batch of thousands of overlaps.
    function choose(targets: OverlapGroup[], choice: BulkChoice | string[]) {
      const selection = new Set(selected.value);
      const next = new Map(decisions.value);
      let changed = 0;
      for (const group of targets) {
        const keys = Array.isArray(choice) ? choice : bulkChoice(group, choice);
        if (!keys) continue;
        changed++;
        for (const row of group.rows) selection.delete(rowKey(row));
        for (const id of keys) selection.add(id);
        next.set(group.key, keys);
      }
      selected.value = selection;
      decisions.value = next;
      applied.value = Array.isArray(choice) ? "" : `Applied to ${changed} of ${targets.length}`;
    }

    function sheet(group: OverlapGroup) {
      const { rows, tracked, shared, previous } = group;
      const [first, second] = rows;
      const date = day.format(first.start * 1000);
      const sameRate = rows.every((r) => r.price === first.price && r.currency === first.currency);
      const common = rows.every((r) => r.client === first.client && r.project === first.project);
      const pair = rows.length === 2;
      const joined = pair && !tracked.size && joinedInterval(first, second);
      const chosen = rows.filter((r) => allowed.has(rowKey(r)) && selected.value.has(rowKey(r)));
      const both = pair && chosen.length === 2;
      const locked = tracked.size === rows.length;
      const historyOnly = !chosen.length && decisions.value.has(group.key);
      const at = (seconds: number) => {
        const time = seconds % 60 ? precise : short;
        const on = day.format(seconds * 1000);
        return `${on === date ? "" : on + " · "}${time.format(seconds * 1000)}`;
      };
      const range = (start: number, end?: number | null) => `${at(start)}–${end == null ? "now" : at(end)}`;
      const span = pair ? Math.max(first.end, second.end) - first.start : 0;

      return (
        <fieldset key={group.key} disabled={busy} aria-label={date}>
          <div class="sheet-heading">
            <strong>
              {date}
              {common && (
                <span>
                  {" "}
                  · {first.client} / {first.project}
                </span>
              )}
            </strong>
            {locked ? (
              <small>History only</small>
            ) : (
              <Tooltip
                aria-label="History only"
                tip="Keep these entries in private history. None of these hours will go to your tracker or invoices."
                aria-pressed={historyOnly}
                onClick$={() => choose([group], [])}
              >
                {historyOnly && <Icon icon={Check} size={14} />}
                <span>History only</span>
              </Tooltip>
            )}
          </div>
          {previous && (
            <small>
              {"id" in previous ? "Already in private history" : "In a later batch"} · {previous.project} ·{" "}
              {range(previous.start!, previous.end)}
            </small>
          )}
          <div class="sheet-events" data-pair={String(pair)}>
            {rows.map((row, index) => {
              const id = rowKey(row);
              const existing = tracked.get(id);
              const checked = chosen.includes(row);
              const color = colors.get(projectKey(row.client, row.currency, row.project))!;
              const interval = index === 0 && joined && both ? joined : row;
              const overlaps = chosen.some((r) => r.start < row.end && r.end > row.start);
              return (
                <Fragment key={id}>
                  {index === 1 &&
                    pair &&
                    (joined ? (
                      <Tooltip
                        class="sheet-both"
                        aria-pressed={both}
                        aria-label="Keep both"
                        tip="Keep both and count shared time once"
                        onClick$={() => choose([group], rows.map(rowKey))}
                      >
                        <Icon icon={Unite} size={21} />
                        Both
                      </Tooltip>
                    ) : (
                      <span class="sheet-or">or</span>
                    ))}
                  <button
                    type="button"
                    class="sheet-entry"
                    aria-pressed={checked}
                    disabled={!!existing}
                    style={{ "--project": color, "--event-ink": ink(color) }}
                    onClick$={() => {
                      // Pairs pick a single entry. For longer chains preserve
                      // compatible choices and let a second click remove one.
                      const keys = pair
                        ? []
                        : chosen.filter((r) => r.end <= row.start || r.start >= row.end).map(rowKey);
                      if (pair || !checked) keys.push(id);
                      choose([group], keys);
                    }}
                  >
                    {pair && (
                      <span
                        aria-hidden="true"
                        class="sheet-bar"
                        style={{
                          left: `${((interval.start - first.start) * 100) / span}%`,
                          width: `${((interval.end - interval.start) * 100) / span}%`,
                          top: index ? "14px" : "4px"
                        }}
                      />
                    )}
                    <span class="sheet-name">
                      <strong>{taskText(row) || row.project}</strong>
                      {checked && <Icon icon={Check} size={17} />}
                    </span>
                    {!common && (
                      <span>
                        {row.client} / {row.project}
                      </span>
                    )}
                    <span class="sheet-time">
                      <span>{range(interval.start, interval.end)}</span>
                      <b>{elapsed(interval.end - interval.start)}</b>
                    </span>
                    {!sameRate && (
                      <span>
                        {money(row.price!, row.currency)}/h · {row.currency}
                      </span>
                    )}
                    {existing && <span>Overlaps your tracker · {range(existing.start, existing.end)}</span>}
                    {!existing && !pair && !checked && overlaps && <span>Replaces overlapping selections</span>}
                  </button>
                </Fragment>
              );
            })}
          </div>
          {pair && (
            <small class="sheet-caption">
              {elapsed(shared)} overlap
              {joined
                ? both
                  ? " · Counted once"
                  : joined.start === first.start
                    ? ` · Keeping both ends the first entry at ${at(joined.end)}`
                    : ` · Keeping both starts the longer entry at ${at(joined.start)}`
                : !tracked.size && " · These times can’t be separated. Choose one entry or keep both in history."}
            </small>
          )}
        </fieldset>
      );
    }

    return (
      <Fragment key="overlap-review">
        <button
          class="review-overlaps"
          type="button"
          disabled={busy}
          aria-haspopup="dialog"
          onClick$={(_, button) => {
            button.focus({ preventScroll: true });
            open.value = true;
            dialog.value?.showModal();
          }}
        >
          <Icon icon={Intersect} size={20} />
          <span>Review overlaps</span>
          <strong aria-live="polite">
            {pending ? `${pending} to review` : reviewable.length ? "Reviewed" : "History only"}
            <Icon icon={ArrowUpRight} />
          </strong>
        </button>
        <dialog
          class="workspace-dialog import-overlaps"
          aria-label="Overlapping time"
          aria-describedby={description}
          ref={dialog}
          closedBy="any"
          onClose$={() => {
            open.value = false;
            applied.value = "";
          }}
        >
          <header>
            <div>
              <h2>Overlapping time</h2>
              <small id={description}>
                {reviewable.length ? "Choose the hours to track." : "These hours overlap time already in your tracker."}{" "}
                <strong>History only</strong> keeps the whole group in your private records and out of your tracker and
                invoices.
              </small>
            </div>
            <button type="button" aria-label="Close" onClick$={() => dialog.value?.close()}>
              <Icon icon={X} size={18} />
            </button>
          </header>
          {reviewable.length > 1 && (
            <div class="sheet-bulk">
              <span aria-live="polite">{applied.value || count(groups.length, "overlap")}</span>
              <Select
                label="Which entries to keep"
                options={actions}
                value={action.value}
                disabled={busy}
                change$={(id) => {
                  action.value = id as BulkChoice;
                  applied.value = "";
                }}
              />
              <button
                type="button"
                disabled={busy || !reviewable.some((g) => bulkChoice(g, action.value))}
                onClick$={() => choose(reviewable, action.value)}
              >
                Apply to all
              </button>
            </div>
          )}
          <div class="sheet-list">
            {open.value && groups.slice(0, visible.value).map(sheet)}
            {visible.value < groups.length && (
              <button type="button" onClick$={() => (visible.value += pageSize)}>
                Show more overlaps
              </button>
            )}
          </div>
          <footer>
            <span aria-live="polite">
              {pending ? `${pending} to review` : "All reviewed"}
              <small>Times in {zone}</small>
            </span>
            <button type="button" class="primary" onClick$={() => dialog.value?.close()}>
              Done
            </button>
          </footer>
        </dialog>
      </Fragment>
    );
  }
);
