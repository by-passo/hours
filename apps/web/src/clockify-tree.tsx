import { component$, Fragment, useSignal, type Signal } from "@qwik.dev/core";
import type { ClockifyTime, ImportRow } from "../../../packages/contracts/index.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/common.tsx";
import { Briefcase, CaretRight, Clock, Folder, Icon, Receipt, User } from "../../../packages/ui/icon.tsx";
import { clientTree, count, rowKey, selectable, type Conflicts } from "./import-review.ts";
import { setChecked } from "./selection.ts";
import "./clockify-tree.css";

export function timeLabel(row: ClockifyTime) {
  if (row.confirmed) return "In tracker";
  if (row.start === undefined) return "Summary";
  if (row.billing === "billed" || row.invoiceNumber) return "Already billed";
  if (row.unassigned) return "Unassigned";
  if (!row.billable) return "Non-billable";
  if (!row.price) return "No rate";
  return row.billing === "unknown" ? "Unconfirmed" : "Uninvoiced";
}

export const dateTime = (timeZone: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" });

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
  rows: ImportRow[];
  zone: string;
  selection?: Selection;
  expansion?: Selection;
  pending?: boolean;
  conflicts?: Conflicts;
};

export const ClockifyTree = component$(({ rows, zone, selection, expansion, pending = false, conflicts }: Props) => {
  // Only clients start expanded. Don't mount thousands of hidden log rows.
  const localExpansion = useSignal(new Set<string>());
  const toggled = expansion ?? localExpansion;
  const at = dateTime(zone);
  const clients = clientTree(rows, conflicts);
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
      <button class="tree-branch" type="button" aria-expanded={open(id, initial)} onClick$={() => toggle(toggled, id)}>
        {contents}
      </button>
    ) : (
      <span class="tree-branch">{contents}</span>
    );
  }

  function log(row: ClockifyTime) {
    const check = selection && selectable(row, conflicts) && choice(selection, rowKey(row), pending);
    const Label = check ? "label" : "span";
    return (
      <tr class={row.task ? "tree-log tree-task-log" : "tree-log"} key={rowKey(row)}>
        <th scope="row">
          <Label class="tree-log-label">
            {check && <span class="tree-choice">{check}</span>}
            <span class="tree-leaf">
              <Icon icon={Clock} />
              <span>
                {row.memo || row.task || "Time entry"}
                <small>{row.start === undefined ? "Summary only" : at.format(row.start * 1000)}</small>
              </span>
            </span>
          </Label>
        </th>
        <td>{duration(row.seconds)}</td>
        <td>
          {conflicts?.has(rowKey(row)) ? `Overlap · Row ${row.line}` : timeLabel(row)}
          <small>{row.invoiceNumber ?? (row.price ? `${money(row.price, row.currency)}/h` : "")}</small>
        </td>
      </tr>
    );
  }

  return (
    <div class="clockify-tree" data-selectable={String(all.length > 0)}>
      <table aria-label="Clockify records by client">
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
                Array.from(projects, ([name, group]) => {
                  const id = JSON.stringify([key, name]);
                  const record = group.project;
                  const meta = [record?.archived && "Archived", group.count && count(group.count, "entry", "entries")]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <Fragment key={id}>
                      <tr class="tree-project">
                        <th scope="row">
                          {groupChoice(group.eligible, `Select project ${name} · ${client.name} · ${currency}`)}
                          {branch(id, Folder, name, meta, !!group.count)}
                        </th>
                        <td>{group.seconds ? duration(group.seconds) : "—"}</td>
                        <td>{record?.price ? `${money(record.price, currency)}/h` : record ? "No rate" : "—"}</td>
                      </tr>
                      {open(id) &&
                        Array.from(group.tasks, ([task, logs]) => {
                          if (!task) return logs.rows.map(log);
                          const taskId = JSON.stringify([key, name, task]);
                          return (
                            <Fragment key={taskId}>
                              <tr class="tree-task">
                                <th scope="row">
                                  {groupChoice(
                                    logs.eligible,
                                    `Select task ${task} · ${name} · ${client.name} · ${currency}`
                                  )}
                                  {branch(taskId, Briefcase, task, "", true)}
                                </th>
                                <td>{logs.seconds ? duration(logs.seconds) : "—"}</td>
                                <td>{count(logs.rows.length, "entry", "entries")}</td>
                              </tr>
                              {open(taskId) && logs.rows.map(log)}
                            </Fragment>
                          );
                        })}
                    </Fragment>
                  );
                })}
              {open(key, true) && invoices.length > 0 && (
                <Fragment key="invoices">
                  <tr class="tree-invoices">
                    <th scope="row">{branch(bills, Receipt, "Invoices", count(invoices.length, "invoice"), true)}</th>
                    <td>—</td>
                    <td>
                      {money(client.balance, currency)}
                      <small>Open balance</small>
                    </td>
                  </tr>
                  {open(bills) &&
                    invoices.map((bill) => (
                      <tr key={rowKey(bill)}>
                        <th scope="row">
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
});
