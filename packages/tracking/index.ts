import { find, requireValid, type Workspace, type Command, type Work, type Entry } from "../contracts/index.ts";

// One description identifies the task within a project. Source systems can
// supply a separate task name when releasing a log with no description.
export function taskText({ memo, task }: Pick<Work, "memo"> & { task?: string }) {
  return memo.trim() || task?.trim() || "";
}

export function checkedZone(zone: string) {
  // Browsers and the Worker may use different versions of IANA's alias list.
  requireValid(/^[A-Za-z]/.test(zone), "Unknown time zone.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    requireValid(false, "Unknown time zone.");
  }
  return zone;
}

export function localDay(seconds: number, zone: string) {
  return new Date(seconds * 1000).toLocaleDateString("sv-SE", { timeZone: zone });
}
export function duration(s: number) {
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}
export function track(w: Workspace, c: Command, now: number) {
  const running = w.entries.find((e) => e.end === null);
  function save(work: Work, start: number, end: number | null, current?: Entry) {
    const projectRecord = find(w.projects, work.project);
    if (work.rate) find(projectRecord.rates, work.rate);
    requireValid(
      !work.billable || (projectRecord.client && work.rate),
      "Billable time needs a client and an hourly rate."
    );
    requireValid(start <= now && (end === null || (start < end && end <= now)), "Check start and end times.");
    requireValid(
      !w.entries.some((e) => e !== current && start < (e.end ?? Infinity) && (end ?? Infinity) > e.start),
      "Time overlaps another session."
    );
    const { project, rate, memo, billable } = work;
    const values = { project, rate, memo, billable, start, end };
    if (current) {
      requireValid(!current.invoice, "Reserved for invoicing.");
      return Object.assign(current, values, { revision: current.revision + 1 });
    }
    const entry = { ...values, id: crypto.randomUUID(), revision: 1 };
    w.entries.unshift(entry);
    return entry;
  }
  switch (c.action) {
    case "stop_timer":
    case "switch_timer": {
      requireValid(running && running.id === c.input.id && running.revision === c.input.revision);
      const stopped = save(running, running.start, now, running);
      return c.action === "stop_timer" ? stopped : save(c.input, now, null);
    }
    case "start_timer":
      return save(c.input, now, null);
    case "add_entry":
      return save(c.input, c.input.start, c.input.end);
    case "edit_entry": {
      const entry = find(w.entries, c.input.id, c.input.revision);
      requireValid(entry.end !== null);
      return save(c.input, c.input.start, c.input.end, entry);
    }
    default:
      throw new Error("Not a tracking command");
  }
}
