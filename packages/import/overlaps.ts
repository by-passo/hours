import { requireValid, type Entry, type ImportTime } from "../contracts/index.ts";

export type Timed = ImportTime & { start: number; end: number };

export function reviewable(row: ImportTime): row is Timed {
  return (
    row.billable &&
    !row.unassigned &&
    !row.invoiceNumber &&
    row.billing !== "billed" &&
    row.start !== undefined &&
    row.end !== undefined &&
    !!row.price
  );
}

// Half-open intervals: a session can start at the exact second another ends.
// A running timer occupies everything after its start. For overlapping source
// rows, hold both rather than picking a winner based on API pagination order.
export function overlappingTime(rows: ImportTime[], entries: Entry[]) {
  const conflicts = new Map<ImportTime, ImportTime | Entry>();
  const tracked = [...entries].sort((a, b) => a.start - b.start);
  const ordered = rows.filter(reviewable).sort((a, b) => a.start - b.start || b.end - a.end);
  let index = 0;
  let furthest: Timed | undefined;
  for (const row of ordered) {
    if (furthest && row.start < furthest.end) {
      if (!conflicts.has(furthest)) conflicts.set(furthest, row);
      conflicts.set(row, furthest);
    }
    if (!furthest || row.end > furthest.end) furthest = row;
    while (index < tracked.length && (tracked[index].end ?? Infinity) <= row.start) index++;
    if (tracked[index]?.start < row.end) conflicts.set(row, tracked[index]);
  }
  return conflicts;
}

// Ordered as in overlapGroups. The second session owns the shared seconds.
// With equal starts the shorter session goes first. Identical or strictly
// nested intervals have no single boundary that preserves all unique time.
export function joinedInterval(first: Timed, second: Timed) {
  if (first.start === second.start && first.end > second.end) return { start: second.end, end: first.end };
  if (first.start < second.start && second.start < first.end && first.end <= second.end)
    return { start: first.start, end: second.start };
}

// A provider can request a join by ID only. Recompute the boundary here
// and never change the archived interval or trim around live tracker time.
export function validateSelection(
  time: ImportTime[],
  entries: Entry[],
  conflicts: Map<ImportTime, ImportTime | Entry>,
  reviewedOverlaps: string[] = [],
  joinedOverlaps: [string, string][] = []
) {
  const adjustments = new Map<ImportTime, { start: number; end: number }>();
  const selected = time.filter((row): row is Timed => !!row.confirmed && reviewable(row));
  if (!time.length) return adjustments;
  const reviewed = new Set(reviewedOverlaps);
  const error = "These hours overlap another entry. Review your choices before importing.";
  for (const row of selected) {
    const other = conflicts.get(row);
    requireValid(!other || ("kind" in other && row.sourceId && reviewed.has(row.sourceId)), error);
  }
  if (joinedOverlaps.length) {
    const byId = new Map(selected.map((r) => [r.sourceId, r]));
    for (const [a, b] of joinedOverlaps) {
      const first = byId.get(a);
      const second = byId.get(b);
      requireValid(first && second && reviewed.has(a) && reviewed.has(b), error);
      const interval = joinedInterval(first, second);
      requireValid(interval, error);
      adjustments.set(first, interval);
      byId.delete(a);
      byId.delete(b);
    }
  }
  const proposed = selected.map((row) => ({ ...row, ...adjustments.get(row) }));
  requireValid(!overlappingTime(proposed, entries).size, error);
  return adjustments;
}

// Collect connected intervals once. In a chain A–B–C the owner may be able
// to keep both A and C. Counting pairs would show B twice.
export function overlapGroups(rows: Timed[]) {
  const groups: { rows: Timed[]; end: number; shared: number }[] = [];
  for (const row of rows.toSorted((a, b) => a.start - b.start || b.end - a.end)) {
    const group = groups.at(-1);
    if (!group || row.start >= group.end) {
      groups.push({ rows: [row], end: row.end, shared: 0 });
    } else {
      group.rows.push(row);
      group.shared += Math.min(group.end, row.end) - row.start;
      group.end = Math.max(group.end, row.end);
    }
  }
  return groups;
}
