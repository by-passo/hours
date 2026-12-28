import type {
  ClockifyCheckpoint,
  ClockifyPage,
  ClockifyPreview,
  ClockifySource
} from "../../../packages/import/clockify-api.ts";

import type { Decisions } from "./import-review.ts";

export type ImportView = { selected: Set<string>; expanded: Set<string>; decisions?: Decisions };
export type ImportDraft = {
  id: string;
  savedAt: number;
  source: ClockifySource;
  preview?: ClockifyPreview;
  view?: ImportView;
};

// The pilot has one workspace per authenticated owner. Never use a workspace
// display name, an email address or the provider credential as a storage key.
let opening: Promise<IDBDatabase> | undefined;
function database() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("passo-hours-imports", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("clockify");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  return opening;
}

async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("clockify", mode);
    const result = run(tx.objectStore("clockify"));
    tx.oncomplete = () => resolve(result.result);
    tx.onabort = () => reject(tx.error);
  });
}

export function importCache(owner: string, unavailable: () => void) {
  async function read<T>(...parts: string[]): Promise<T | undefined> {
    try {
      return await transaction<T>("readonly", (store) => store.get([owner, ...parts]));
    } catch {
      unavailable();
    }
  }
  async function write(run: (store: IDBObjectStore) => IDBRequest) {
    try {
      await transaction("readwrite", run);
    } catch {
      unavailable();
    }
  }
  // Replace the checkpoint pages atomically with a complete review. Persist
  // small selection changes separately so a click never rewrites the history.
  function replace(draft?: ImportDraft) {
    return write((store) => {
      const clear = store.delete(IDBKeyRange.bound([owner], [owner, []]));
      return draft ? store.put(draft, [owner, "draft"]) : clear;
    });
  }
  async function restore() {
    const draft = await read<ImportDraft>("draft");
    if (!draft) return;
    if (Date.now() - draft.savedAt > 24 * 60 * 60 * 1000) {
      await replace();
      return;
    }
    if (draft.preview) draft.view = await read<ImportView>(draft.id, "view");
    return draft;
  }
  function pages(id: string): ClockifyCheckpoint {
    return {
      load: (path) => read<ClockifyPage>(id, path),
      save: (path, page) => write((store) => store.put(page, [owner, id, path]))
    };
  }
  function remember(id: string, view: ImportView) {
    return write((store) => store.put(view, [owner, id, "view"]));
  }
  return { restore, replace, pages, remember };
}
export type ImportCache = ReturnType<typeof importCache>;
