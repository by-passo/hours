import type { InvoiceDraft } from "../../../packages/contracts/index.ts";

type Target = NonNullable<InvoiceDraft["draft"]>;
export type SaveDraft = (input: InvoiceDraft, operation: string) => Promise<Target>;
export type InvoiceGuard = { leave?: () => Promise<boolean> };
export type DraftStatus = { state: "pending" | "saving" | "saved" | "blocked" | "failed"; message: string };

// Only one request can own a draft revision. Keep the exact request until
// acknowledged, but replace any queued keystrokes with the latest form.
export function draftAutosave(
  initial: Target | undefined,
  reserved: string[],
  save: SaveDraft,
  report: (status: DraftStatus) => void
) {
  let draft = initial;
  let held = new Set(reserved);
  const advances = new Map<string, number>();
  let latest: InvoiceDraft | undefined;
  let pending: { input: InvoiceDraft; operation: string } | undefined;
  let running: Promise<boolean> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let blocked = "";

  function change(input: InvoiceDraft, problem = "") {
    clearTimeout(timer);
    latest = input;
    blocked = problem;
    if (blocked) {
      report({ state: "blocked", message: `Draft not saved. ${blocked}` });
      return;
    }
    report({ state: "pending", message: "Unsaved changes" });
    timer = setTimeout(flush, 600);
  }

  async function drain() {
    while (pending || latest) {
      if (blocked) return false;
      if (!pending && latest) {
        const entries = latest.entries.map((entry) => ({
          ...entry,
          revision: entry.revision + (advances.get(entry.id) ?? 0)
        }));
        pending = { input: { ...latest, draft, entries }, operation: crypto.randomUUID() };
        latest = undefined;
      }
      if (!pending) break;
      report({ state: "saving", message: "Saving draft…" });
      try {
        draft = await save(pending.input, pending.operation);
      } catch (error) {
        report({ state: "failed", message: `Draft save not confirmed. ${(error as Error).message}` });
        return false;
      }
      // Reserving or releasing advances an entry exactly once. Never adopt
      // revisions from unrelated edits that happened during a workspace poll.
      const selected = new Set(pending.input.entries.map((e) => e.id));
      for (const id of new Set([...held, ...selected])) {
        if (held.has(id) !== selected.has(id)) advances.set(id, (advances.get(id) ?? 0) + 1);
      }
      held = selected;
      pending = undefined;
    }
    if (draft) report({ state: "saved", message: "Draft saved" });
    return true;
  }

  function flush() {
    clearTimeout(timer);
    return (running ??= drain().finally(() => {
      running = undefined;
    }));
  }

  return {
    change,
    flush,
    target: () => draft,
    dirty: () => !!(latest || pending),
    dispose: () => clearTimeout(timer)
  };
}
