import { component$, Fragment, useSignal, type Signal } from "@qwik.dev/core";
import type { ImportTime } from "../../../packages/contracts/index.ts";
import { projectKey } from "../../../packages/import/project-colors.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/common.tsx";
import { Briefcase, CaretRight, Clock, Folder, Icon, Receipt, User } from "../../../packages/ui/icon.tsx";
import { type clientTree, count, rowKey, selectable, type Conflicts } from "./import-review.ts";
import { setChecked } from "./selection.ts";
import "./import-tree.css";

export function timeLabel(row: ImportTime) {
  if (row.confirmed) return "In tracker";
  if (row.start === undefined) return "Summary";
  if (row.billing === "billed" || row.invoiceNumber) return "Already billed";
  if (row.unassigned) return "Unassigned";
  if (!row.billable) return "Non-billable";
  if (!row.price) return "No rate";
  return row.billing === "unknown" ? "Billing unknown" : "Uninvoiced";
}

export const dateTime = (timeZone: string) =>
  new Intl.DateTimeFormat("en", { timeZone, dateStyle: "medium", timeStyle: "short", hourCycle: "h23" });

type Selection = Signal<Set<string>>;

function toggle(set: Selection, id: string) {
  const next = new Set(set.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  set.value = next;
}

export function choice(selection: Selection, id: string, pending: boolean) {
  return (
    <input
      type="checkbox"
      checked={selection.value.has(id)}
      disabled={pending}
      onChange$={() => toggle(selection, id)}
    />
  );
}

type Props = {
  clients: ReturnType<typeof clientTree>;
  zone: string;
  selection?: Selection;
  expansion?: Selection;
  pending?: boolean;
  conflicts?: Conflicts;
  colors?: Map<string, string>;
  adjusted?: Map<string, number>;
  allowed?: Set<string>;
  unresolved?: Set<string>;
};

export const ImportTree = component$(
  ({
    clients,
    zone,
    selection,
    expansion,
    pending = false,
    conflicts,
    allowed,
    unresolved,
    colors,
    adjusted
  }: Props) => {
    // Only clients start expanded. Don't mount thousands of hidden log rows.
    const localExpansion = useSignal(new Set<string>());
    const toggled = expansion ?? localExpansion;
    const at = dateTime(zone);
    const all = selection ? clients.flatMap((client) => client.eligible) : [];
    function groupChoice(ids: string[], label: string, header = false) {
      if (!selection || !ids.length) return null;
      const selected = ids.reduce((total, id) => total + Number(selection.value.has(id)), 0);
      return (
        <label class={header ? "tree-all" : "tree-choice"}>
          <input
            type="checkbox"
            aria-label={label}
            checked={selected === ids.length}
            ref={(el) => {
              el.indeterminate = selected > 0 && selected < ids.length;
            }}
            disabled={pending}
            onChange$={(_, el) => (selection.value = setChecked(selection.value, ids, el.checked))}
          />
          {header && (
            <span>
              Select all{" "}
              <b>
                {selected}/{ids.length}
              </b>
            </span>
          )}
        </label>
      );
    }
    const open = (id: string, initial = false) => initial !== toggled.value.has(id);
    function branch(id: string, icon: string, name: string, meta: string, expandable: boolean, initial = false) {
      const contents = (
        <>
          <Icon icon={CaretRight} size={14} />
          <Icon icon={icon} size={17} />
          <span>
            {name}
            {meta && <small>{meta}</small>}
          </span>
        </>
      );
      return expandable ? (
        <button
          class="tree-branch"
          type="button"
          aria-expanded={open(id, initial)}
          onClick$={() => toggle(toggled, id)}
        >
          {contents}
        </button>
      ) : (
        <span class="tree-branch">{contents}</span>
      );
    }

    // Each level records whether another sibling follows. Draw through all
    // visible descendants, including when an expanded branch wraps on mobile.
    function lines(path: boolean[]) {
      return (
        <span class="tree-lines" aria-hidden="true">
          {path.map((continues, level) => (
            <span key={level} data-continues={String(continues)} />
          ))}
        </span>
      );
    }

    function status(row: ImportTime) {
      const id = rowKey(row);
      if (unresolved?.has(id)) return "Review overlap in preview";
      if (conflicts?.has(id) && !allowed?.has(id)) return "History only";
      return timeLabel(row);
    }

    function log(row: ImportTime, path: boolean[]) {
      const check = selection && selectable(row, conflicts, allowed) && choice(selection, rowKey(row), pending);
      const kept = adjusted?.get(rowKey(row));
      const Label = check ? "label" : "span";
      const when = row.start === undefined ? "Summary only" : at.format(row.start * 1000);
      return (
        <tr class="tree-log" key={rowKey(row)} style={{ "--level": path.length }}>
          <th scope="row">
            {lines(path)}
            <Label class="tree-log-label">
              {check && <span class="tree-choice">{check}</span>}
              <span class="tree-leaf">
                <Icon icon={Clock} />
                <span>{when}</span>
              </span>
            </Label>
          </th>
          <td>
            {duration(row.seconds)}
            {kept !== undefined && <small>{duration(kept)} to tracker</small>}
          </td>
          <td>
            {status(row)}
            <small>{row.invoiceNumber ?? (row.price ? `${money(row.price, row.currency)}/h` : "")}</small>
          </td>
        </tr>
      );
    }

    return (
      <div class="import-tree" data-selectable={String(all.length > 0)}>
        <table aria-label="Imported records by client">
          <thead>
            <tr>
              <th scope="col">
                {groupChoice(all, "Select all eligible time in this batch", true) ?? "Client / project"}
              </th>
              <th scope="col">Time</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          {clients.map((client) => {
            const { key, projects, currency, invoices } = client;
            const bills = `${key}:invoices`;
            return (
              <tbody key={key}>
                <tr class="tree-client">
                  <th scope="row">
                    {groupChoice(client.eligible, `Select client ${client.name} · ${currency}`)}
                    {branch(
                      key,
                      User,
                      client.name,
                      client.archived ? "Archived" : "",
                      !!(projects.size || invoices.length),
                      true
                    )}
                  </th>
                  <td>{client.seconds ? duration(client.seconds) : "—"}</td>
                  <td>{currency}</td>
                </tr>
                {open(key, true) &&
                  Array.from(projects, ([name, group], projectIndex) => {
                    const id = JSON.stringify([key, name]);
                    const path = [projectIndex < projects.size - 1 || invoices.length > 0];
                    const record = group.project;
                    const meta = [record?.archived && "Archived", group.count && count(group.count, "entry", "entries")]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <Fragment key={id}>
                        <tr
                          class="tree-project"
                          style={{ "--project-color": colors?.get(projectKey(client.name, currency, name)) }}
                        >
                          <th scope="row">
                            {lines(path)}
                            {groupChoice(group.eligible, `Select project ${name} · ${client.name} · ${currency}`)}
                            {branch(id, Folder, name, meta, !!group.count)}
                          </th>
                          <td>
                            {group.seconds ? duration(group.seconds) : "—"}
                            {group.billed > 0 && <small>{duration(group.billed)} billed</small>}
                          </td>
                          <td>{record?.price ? `${money(record.price, currency)}/h` : record ? "No rate" : "—"}</td>
                        </tr>
                        {open(id) &&
                          Array.from(group.tasks, ([task, logs], index) => {
                            const more = index < group.tasks.size - 1;
                            const title = task || "Untitled";
                            const first = status(logs.rows[0]);
                            const taskId = JSON.stringify([key, name, task]);
                            const taskPath = [...path, more];
                            return (
                              <Fragment key={taskId}>
                                <tr class="tree-task">
                                  <th scope="row">
                                    {lines(taskPath)}
                                    {groupChoice(
                                      logs.eligible,
                                      `Select task ${title} · ${name} · ${client.name} · ${currency}`
                                    )}
                                    {branch(
                                      taskId,
                                      Briefcase,
                                      title,
                                      count(logs.rows.length, "entry", "entries"),
                                      true
                                    )}
                                  </th>
                                  <td>{logs.seconds ? duration(logs.seconds) : "—"}</td>
                                  <td>{logs.rows.every((row) => status(row) === first) ? first : "Mixed status"}</td>
                                </tr>
                                {open(taskId) &&
                                  logs.rows.map((row, i) => log(row, [...taskPath, i < logs.rows.length - 1]))}
                              </Fragment>
                            );
                          })}
                      </Fragment>
                    );
                  })}
                {open(key, true) && invoices.length > 0 && (
                  <Fragment key="invoices">
                    <tr class="tree-invoices">
                      <th scope="row">
                        {lines([false])}
                        {branch(bills, Receipt, "Invoices", count(invoices.length, "invoice"), true)}
                      </th>
                      <td>—</td>
                      <td>
                        {money(client.balance, currency)} open
                        <small>of {money(client.invoiced, currency)}</small>
                      </td>
                    </tr>
                    {open(bills) &&
                      invoices.map((bill, index) => (
                        <tr key={rowKey(bill)} style={{ "--level": 2 }}>
                          <th scope="row">
                            {lines([false, index < invoices.length - 1])}
                            <span class="tree-leaf">
                              <Icon icon={Receipt} />
                              <span>
                                {bill.number}
                                <small>
                                  {bill.issued} · {bill.status}
                                </small>
                              </span>
                            </span>
                          </th>
                          <td>—</td>
                          <td>
                            {money(bill.balance, currency)}
                            <small>of {money(bill.total, currency)}</small>
                          </td>
                        </tr>
                      ))}
                  </Fragment>
                )}
              </tbody>
            );
          })}
        </table>
      </div>
    );
  }
);
