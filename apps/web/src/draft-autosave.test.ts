import { expect, test, vi } from "vite-plus/test";
import type { InvoiceDraft } from "../../../packages/contracts/index.ts";
import { draftAutosave, type SaveDraft } from "./draft-autosave.ts";

const input: InvoiceDraft = {
  client: "client",
  entries: [{ id: "a", revision: 5 }],
  description: "First",
  instructions: "",
  due: "2030-05-12"
};

test("edits during a draft save coalesce and use only acknowledged reservation revisions", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writes: InvoiceDraft[] = [];
  const save: SaveDraft = async (next) => {
    writes.push(next);
    await gate;
    return { id: "draft", revision: writes.length };
  };
  const saver = draftAutosave(undefined, [], save, () => {});
  expect(await saver.flush()).toBe(true);
  expect(writes).toHaveLength(0);
  saver.change(input);
  const flushing = saver.flush();
  saver.change({ ...input, description: "Intermediate" });
  saver.change({ ...input, description: "Latest", entries: [{ id: "b", revision: 8 }] });
  release();
  expect(await flushing).toBe(true);
  expect(writes.map((v) => v.description)).toEqual(["First", "Latest"]);
  expect(writes[1].draft).toEqual({ id: "draft", revision: 1 });
  saver.change(input);
  expect(await saver.flush()).toBe(true);
  expect(writes[2].entries).toEqual([{ id: "a", revision: 7 }]);
  expect(saver.target()).toEqual({ id: "draft", revision: 3 });
});

test("a lost response retries the same operation before applying a later edit", async () => {
  const save = vi
    .fn<SaveDraft>()
    .mockRejectedValueOnce(new Error("Disconnected"))
    .mockResolvedValueOnce({ id: "draft", revision: 1 })
    .mockResolvedValueOnce({ id: "draft", revision: 2 });
  const saver = draftAutosave(undefined, [], save, () => {});
  saver.change(input);
  expect(await saver.flush()).toBe(false);
  expect(saver.dirty()).toBe(true);
  saver.change({ ...input, instructions: "Transfer" });
  expect(await saver.flush()).toBe(true);
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  expect(save.mock.calls[2][1]).not.toBe(save.mock.calls[0][1]);
  expect(save.mock.calls[2][0]).toMatchObject({
    instructions: "Transfer",
    entries: [{ id: "a", revision: 6 }],
    draft: { id: "draft", revision: 1 }
  });
  expect(saver.dirty()).toBe(false);
});

test("a blocked edit never overwrites a valid draft or reports it as up to date", async () => {
  const save = vi.fn<SaveDraft>().mockResolvedValue({ id: "draft", revision: 5 });
  const report = vi.fn();
  const saver = draftAutosave({ id: "draft", revision: 4 }, ["a"], save, report);
  saver.change({ ...input, entries: [] }, "Select a session.");
  expect(await saver.flush()).toBe(false);
  expect(save).not.toHaveBeenCalled();
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ state: "blocked" }));
  saver.change(input);
  expect(await saver.flush()).toBe(true);
  expect(save.mock.calls[0][0]).toEqual({ ...input, draft: { id: "draft", revision: 4 } });
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ state: "saved" }));
});
