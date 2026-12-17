import assert from "node:assert/strict";
import test from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createHistoryReader, usualSetups } from "./history.ts";

const row = (count: number, model: string) => ({ providerId: "test", model, reasoningLevel: "medium", count });

test("offers one majority or two frequent near-tied setups", () => {
  const favorite = [row(21, "opus"), row(4, "astra"), row(3, "sol")];
  assert.deepEqual(usualSetups(favorite), favorite.slice(0, 1));
  const split = [row(45, "sol"), row(44, "opus"), row(9, "fable")];
  assert.deepEqual(usualSetups(split), split.slice(0, 2));
});
test("abstains on sparse, scattered and three-way tied samples", () => {
  for (const counts of [[], [2], [1, 1, 1], [4, 2, 2, 1, 1], [3, 3, 3]]) {
    assert.deepEqual(usualSetups(counts.map((n, i) => row(n, String(i)))), []);
  }
});
test("counts only first-turn settings on recent visible user starts, including archived threads", async () => {
  const now = Date.now();
  const root = { providerId: "test", createdAt: now, visibility: "visible", originKind: null, originPluginId: null };
  const threads = [{ ...root, id: "one" }, { ...root, id: "archived", archivedAt: now },
    { ...root, id: "old", createdAt: now - 15 * 86400000 }, { ...root, id: "hidden", visibility: "hidden" },
    { ...root, id: "fork", originKind: "fork" }, { ...root, id: "plugin", originPluginId: "bot" },
    { ...root, id: "agent" }, { ...root, id: "pending" }];
  const read: string[] = [];
  const api = { sdk: { threads: {
    list: async (args: unknown) => {
      assert.deepEqual(args, { projectId: "paper", hasParent: false });
      return threads;
    },
    events: { list: async ({ threadId, ...args }: { threadId: string }) => {
      assert.deepEqual(args, { types: ["client/turn/requested"], order: "asc", limit: "1" });
      read.push(threadId);
      if (threadId === "pending") return [];
      return [{ type: "client/turn/requested", data: { source: "spawn",
        initiator: threadId === "agent" ? "agent" : "user", execution: { model: "opus", reasoningLevel: "medium" } } }];
    } },
  } } } as unknown as BbPluginApi;
  const load = createHistoryReader(api);
  assert.deepEqual(await load("paper"), [row(2, "opus")]);
  assert.deepEqual(read.sort(), ["agent", "archived", "one", "pending"]);
  read.length = 0;
  threads.shift();
  assert.deepEqual(await load("paper"), [row(1, "opus")]);
  assert.deepEqual(read.sort(), ["agent", "pending"]);
});
