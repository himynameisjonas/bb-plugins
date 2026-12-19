import assert from "node:assert/strict";
import test from "node:test";
import { createFakePluginHost, makeMessageDispatchHookContext, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import plugin, { contract } from "./server.ts";
import type { z } from "zod";
import { projectView, waitingUnder, groupProjects, localDateTime, presets, threadsUnder, workspaceRows } from "./model.ts";

const projects = [{ id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta" }];
const list = async () => projects;
const thread = { id: "one", projectId: "beta", createdAt: 1, parentThreadId: null, status: "idle" as const,
  hasPendingInteraction: false, queuedWork: "none" as const, isHidden: false, isArchived: false };

function bootstrap(rows: { id: string; projectId: string }[]) {
  return { personalProject: { id: "personal", name: "Personal", threads: [] },
    projects: projects.map(p => ({ ...p, threads: rows.filter(row => row.projectId === p.id).map(row => ({
      archivedAt: null, visibility: "visible", activity: { activeBackgroundAgentCount: 0 }, ...row,
    })) })) };
}

test("ages use the latest conversation message, including earlier pages and collapsed turns", async t => {
  const { bb, harness } = createFakePluginHost({ sdk: { threads: { timeline: async ({ threadId, beforeAnchorSeq }) => {
    if (threadId === "empty") return { rows: [] };
    if (!beforeAnchorSeq) return { rows: [{ threadId, kind: "work", createdAt: 999 }],
      timelinePage: { olderCursor: { anchorId: "older", anchorSeq: 20 } } };
    return { rows: [
      { threadId, kind: "conversation", role: "user", createdAt: 100 },
      { threadId, kind: "turn", children: [
        { threadId, kind: "conversation", role: "assistant", createdAt: 150 },
        { threadId: "other", kind: "conversation", createdAt: 500 },
      ] },
      { threadId, kind: "system", createdAt: 300 },
    ] };
  } } } });
  t.after(() => harness.dispose());
  plugin(bb);
  assert.deepEqual(await harness.callRpc("lastMessageTimes", { keys: ["one", "empty"] }), { one: 150, empty: null });
});

test("last thread hides its project, then an approval or deadline restores its place", () => {
  const other = { ...thread, id: "two", projectId: "alpha" };
  const build = (now: number, t = thread) => groupProjects(projects, [other, t], [], { one: 20 }, now);
  assert.deepEqual(build(10).groups.map(g => g.id), ["alpha"]);
  assert.deepEqual(build(10).asleep, [thread]);
  const wake = build(10, { ...thread, hasPendingInteraction: true });
  assert.deepEqual(wake.groups.map(g => g.id), ["alpha", "beta"]);
  assert.equal(wake.groups[1].waiting[0].id, "one");
  assert.deepEqual(wake.asleep, []);
  assert.deepEqual(build(20).groups.map(g => g.id), ["alpha", "beta"]);
});

test("snoozing a family hides every generation and preserves independent child deadlines", () => {
  const child = { ...thread, projectId: "alpha", parentThreadId: "one", id: "child" };
  const grandchild = { ...child, parentThreadId: "child", id: "grandchild" };
  const sibling = { ...child, id: "sibling", hasPendingInteraction: true };
  const rows = [grandchild, child, sibling, thread, { ...child, id: "helper", isHidden: true },
    { ...child, id: "old", isArchived: true }];
  const build = (now: number) => groupProjects(projects, rows, ["beta", "alpha"], { one: 20, child: 30 }, now);
  const parked = build(10);
  assert.deepEqual(parked.asleep, [thread]);
  assert.deepEqual(parked.groups.map(g => [g.id, g.roots, g.waiting]), [["beta", [], []], ["alpha", [], []]]);
  const partial = build(20);
  assert.deepEqual(partial.asleep, [child]);
  assert.deepEqual(partial.groups.map(g => g.id), ["beta", "alpha"]);
  assert.deepEqual(partial.groups[0].roots, [thread]);
  assert.deepEqual(partial.groups[0].children.get("one"), [sibling]);
  assert.deepEqual(partial.groups[0].waiting, [sibling]);
  const awake = build(30);
  assert.deepEqual(awake.asleep, []);
  assert.deepEqual(awake.groups[0].children.get("one"), [child, sibling]);
  assert.deepEqual(awake.groups[0].children.get("child"), [grandchild]);
});

test("the evening preset uses the next local 17:00, rolling over at the cutoff", () => {
  for (const [hour, minute, label, expected] of [
    [16, 59, "This evening · 17:00", "2026-12-31T17:00"],
    [17, 0, "Tomorrow evening · 17:00", "2027-01-01T17:00"],
  ] as const) {
    const choice = presets(new Date(2026, 11, 31, hour, minute)).find(p => p.label === label)!;
    assert.equal(localDateTime(new Date(choice.at)), expected);
    assert.equal(new Date(expected).getTime(), choice.at);
  }
});

test("next Monday is always in the future, including on Monday", () => {
  const monday = new Date(2026, 10, 16, 17);
  assert.equal(presets(monday).find(p => p.label === "Next Monday")?.at, new Date(2026, 10, 23, 9).getTime());
  assert.equal(presets(new Date(2026, 10, 22, 22)).find(p => p.label === "Tomorrow morning")?.at, new Date(2026, 10, 23, 9).getTime());
});

test("BB lifecycle events wake parked work while idle preserves a snooze; stale undo preserves newer snooze", async t => {
  const { bb, harness } = createFakePluginHost({ sdk: { projects: { list, sidebarBootstrap: async () => bootstrap([thread]) } } });
  t.after(() => harness.dispose());
  plugin(bb);
  const until = Date.now() + 60000;
  const state = async () => (await harness.callRpc("layout") as {snoozes: Record<string, number>}).snoozes;
  for (const event of ["thread.active", "interaction.pending", "thread.failed", "thread.archived", "thread.deleted"] as const) {
    await harness.callRpc("snooze", { id: "one", until });
    const payload = { thread: makeThreadResponse({ id: "one" }), lastAssistantText: "Progress", error: "error", interaction: {} };
    await harness.emitThreadEvent("thread.idle", payload);
    await harness.callRpc("wake", { id: "one", until: until - 1 });
    assert.equal((await state()).one, until);
    await harness.emitThreadEvent(event, payload);
    assert.equal((await state()).one, undefined);
  }
  for (const id of ["alpha", "beta"]) await harness.callRpc("pin", { id, pinned: true });
  await harness.callRpc("move", { id: "beta", direction: "up" });
  assert.deepEqual(await harness.callRpc("layout"), { personalThreads: {}, projectGroups: defaultGroups, appearances: {}, pins: ["beta", "alpha"], snoozes: {}, placements: {}, workFolders: [] });
});

test("manual wake and expiry mark the snoozed thread unread without new messages", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const { bb, harness } = createFakePluginHost({ sdk: {
    projects: { list, sidebarBootstrap: async () => bootstrap([thread]) },
    threads: { markUnread: async ({ threadId }) => makeThreadResponse({ id: threadId, lastReadAt: null }) },
  } });
  t.after(() => harness.dispose());
  plugin(bb);

  const markUnreadCalls = () => harness.inspection.sdk.callsTo("threads.markUnread");
  await harness.callRpc("snooze", { id: "one", until: 200 });
  await Promise.all([
    harness.callRpc("wake", { id: "one", until: 200 }),
    harness.callRpc("wake", { id: "one", until: 200 }),
  ]);
  assert.deepEqual(await harness.callRpc("layout"), { personalThreads: {}, projectGroups: defaultGroups, appearances: {}, pins: [], snoozes: {}, placements: {}, workFolders: [] });
  assert.deepEqual(markUnreadCalls(), [[{ threadId: "one" }]]);

  await harness.callRpc("snooze", { id: "one", until: 300 });
  t.mock.timers.setTime(300);
  assert.deepEqual(await harness.callRpc("layout"), { personalThreads: {}, projectGroups: defaultGroups, appearances: {}, pins: [], snoozes: {}, placements: {}, workFolders: [] });
  assert.deepEqual(markUnreadCalls(), [[{ threadId: "one" }], [{ threadId: "one" }]]);
});

test("agent activity, blockers and fresh messages wake the nested thread and its snoozed ancestors", async t => {
  const child = { ...thread, id: "child", projectId: "alpha", parentThreadId: thread.id };
  const grandchild = { ...child, id: "grandchild", parentThreadId: child.id };
  const sibling = { ...child, id: "sibling" };
  const rows = [thread, child, grandchild, sibling].map(row => ({ ...row, archivedAt: null, visibility: "visible" }));
  const { bb, harness } = createFakePluginHost({ sdk: {
    projects: { list, sidebarBootstrap: async () => bootstrap(rows) },
  } });
  t.after(() => harness.dispose());
  plugin(bb);
  const until = Date.now() + 60000;
  const dispatch = harness.registrations.hooks["message.dispatch"]!;
  for (const event of ["interaction.pending", "thread.failed", "thread.active", "agent-send", "start-turn", "join-turn"] as const) {
    for (const { id } of [grandchild, child, sibling, thread]) await harness.callRpc("snooze", { id, until });
    await assert.rejects(harness.callRpc("moveThread", { id: grandchild.id, drop: { kind: "project", id: "beta" } }), /snoozed/);
    if (event === "start-turn" || event === "join-turn" || event === "agent-send") {
      for (const context of [{ initiator: "system" },
        { initiator: "user", queuedMessages: [{ threadId: grandchild.id }] }] as const) {
        await dispatch(makeMessageDispatchHookContext({ thread: grandchild, ...context }));
      }
      const before = await harness.callRpc("layout") as { snoozes: Record<string, number> };
      assert.deepEqual(before.snoozes, { one: until, child: until, grandchild: until, sibling: until });
      assert.deepEqual(await dispatch(makeMessageDispatchHookContext({
        thread: grandchild, attempt: event === "join-turn" ? event : "start-turn", initiator: event === "agent-send" ? "agent" : "user",
      })), { action: "proceed" });
      await new Promise(resolve => setImmediate(resolve));
    } else {
      await harness.emitThreadEvent(event, { thread: makeThreadResponse(grandchild), error: "error", interaction: {} });
    }
    const layout = await harness.callRpc("layout") as { snoozes: Record<string, number> };
    assert.deepEqual(layout.snoozes, { sibling: until });
    const view = groupProjects(projects, rows, [], layout.snoozes, Date.now());
    assert.deepEqual(view.groups[0].children.get("child")?.map(row => row.id), ["grandchild"]);
  }
});

test("fresh output wakes a snoozed family even after the agent is idle", async t => {
  const child = { ...thread, id: "child", parentThreadId: thread.id };
  const rows = [thread, child];
  const events = [
    { seq: 1, type: "item/completed", createdAt: 1 },
    { seq: 2, type: "thread/name/updated", createdAt: Date.now() },
  ];
  const { bb, harness } = createFakePluginHost({ sdk: {
    projects: { list, sidebarBootstrap: async () => bootstrap(rows) },
    threads: { events: { list: async ({ types, beforeSeq }) => events.filter(e =>
      e.seq < Number(beforeSeq) && types.includes(e.type)).slice(-1) } },
  } });
  t.after(() => harness.dispose());
  plugin(bb);
  const until = Date.now() + 60000;
  const activity = (sequence: number) => harness.emitThreadEvent("experimental_thread.events", {
    thread: makeThreadResponse({ ...child, activeBackgroundAgentCount: 0 }), sequence,
  });
  const state = async () => (await harness.callRpc("layout") as { snoozes: Record<string, number> }).snoozes;
  await harness.callRpc("snooze", { id: thread.id, until });
  await activity(2);
  assert.deepEqual(await state(), { one: until });
  events.push({ seq: 3, type: "item/agentMessage/delta", createdAt: Date.now() });
  await activity(3);
  assert.deepEqual(await state(), {});
});

test("a working child keeps its family awake, including on the first layout after a reload", async t => {
  const child = { ...thread, id: "child", parentThreadId: thread.id, activity: { activeBackgroundAgentCount: 0 } };
  const rows = [thread, child];
  const { bb, harness } = createFakePluginHost({ sdk: { projects: { list, sidebarBootstrap: async () => bootstrap(rows) } } });
  t.after(() => harness.dispose());
  plugin(bb);
  const until = Date.now() + 60000;
  await harness.callRpc("snooze", { id: thread.id, until });
  child.activity.activeBackgroundAgentCount = 1;
  assert.deepEqual((await harness.callRpc("layout") as { snoozes: Record<string, number> }).snoozes, {});
  await assert.rejects(harness.callRpc("snooze", { id: thread.id, until }), /agent is working/);
});

test("dragging pinned projects inserts beside the target and ignores a target that was unpinned", async t => {
  const { bb, harness } = createFakePluginHost({ sdk: { projects: { list } } });
  t.after(() => harness.dispose());
  plugin(bb);
  const order = async () => (await harness.callRpc("layout") as { pins: string[] }).pins;
  for (const id of ["a", "b", "c", "d"]) await harness.callRpc("pin", { id, pinned: true });
  await harness.callRpc("move", { id: "a", target: "c", side: "after" });
  assert.deepEqual(await order(), ["b", "c", "a", "d"]);
  await harness.callRpc("move", { id: "d", target: "b", side: "before" });
  await harness.callRpc("move", { id: "d", target: "missing", side: "after" });
  assert.deepEqual(await order(), ["d", "b", "c", "a"]);
});

test("thread moves reorder siblings, nest across projects, reject cycles and file a family at the project root", async t => {
  const rows = [
    { ...thread, id: "parent", projectId: "alpha", createdAt: 10 },
    { ...thread, id: "first", createdAt: 12 },
    { ...thread, id: "second", createdAt: 12 },
    { ...thread, id: "third", createdAt: 10 },
    { ...thread, id: "child", parentThreadId: "third", createdAt: 15 },
  ].map(row => ({ ...row, parentThreadId: row.parentThreadId as string | null, archivedAt: null, visibility: "visible" }));
  const parents: [string, string | null][] = [];
  const { bb, harness } = createFakePluginHost({ sdk: {
    projects: { list, sidebarBootstrap: async () => ({
      personalProject: { id: "personal", name: "Personal", threads: [] },
      projects: projects.map(p => ({ ...p, threads: rows.filter(t => t.projectId === p.id) })),
    }) },
    threads: { update: async ({ threadId, parentThreadId }) => {
      rows.find(t => t.id === threadId)!.parentThreadId = parentThreadId;
      parents.push([threadId, parentThreadId]);
    } },
  } });
  t.after(() => harness.dispose());
  plugin(bb);
  const move = (id: string, kind: string, target: string) => harness.callRpc("moveThread", { id, drop: { kind, id: target } });
  const view = async () => {
    const { placements } = await harness.callRpc("layout") as {placements: import("./model.ts").Placements};
    return groupProjects(projects, rows, [], {}, 0, placements).groups;
  };
  await move("third", "before", "second");
  assert.deepEqual((await view())[1].roots.map(t => t.id), ["first", "third", "second"]);
  await move("third", "inside", "parent");
  assert.deepEqual((await view())[0].children.get("parent")?.map(t => t.id), ["third"]);
  assert.deepEqual((await view())[0].children.get("third")?.map(t => t.id), ["child"]);
  await assert.rejects(move("parent", "inside", "child"), /own family/);
  await move("third", "project", "alpha");
  assert.deepEqual((await view())[0].roots.map(t => t.id), ["third", "parent"]);
  assert.deepEqual(parents, [["third", "parent"], ["third", null]]);
  await move("third", "after", "first");
  assert.deepEqual((await view())[1].roots.map(t => t.id), ["first", "third", "second"]);
  assert.deepEqual((await view())[1].children.get("third")?.map(t => t.id), ["child"]);
});

test("folders group separate worktrees and their child threads through rename, snooze, and removal", async t => {
  const environment = { name: null, branchName: null, path: null, isWorktree: true };
  const rows = [
    { ...thread, id: "first", environment: { ...environment, id: "worktree-one" } },
    { ...thread, id: "second", environment: { ...environment, id: "worktree-two" } },
    { ...thread, id: "child", parentThreadId: "first", environment: null },
    { ...thread, id: "unrelated", environment: { ...environment, id: "worktree-one" } },
    { ...thread, id: "other-project", projectId: "alpha", environment: null },
  ];
  const { bb, harness } = createFakePluginHost({ sdk: {
    projects: { list, sidebarBootstrap: async () => bootstrap(rows) },
    threads: {
      update: async () => { assert.fail("Filing a family should preserve its parent links"); },
      markUnread: async () => {},
    },
  } });
  t.after(() => harness.dispose());
  plugin(bb);
  const call = harness.callRpc.bind(harness);
  const view = async () => {
    const data = await call("layout") as z.infer<typeof contract.layout.output>;
    return groupProjects(projects, rows, [], data.snoozes, Date.now(), data.placements, data.workFolders);
  };
  const { id } = await call("createFolder", { projectId: "beta", name: "  Release  " }) as { id: string };
  const move = (threadId: string, kind: string = "workFolder", target: string = id) =>
    call("moveThread", { id: threadId, drop: { kind, id: target } });
  assert.equal((await view()).groups[1].folderGroups[0].name, "Release");
  await assert.rejects(call("createFolder", { projectId: "beta", name: "release" }), /already exists/);
  await assert.rejects(move("other-project"), /same project/);
  await assert.rejects(move("child"), /top-level/);
  await Promise.all([move("first"), move("second")]);
  await move("second", "after", "first");
  const grouped = (await view()).groups[1];
  assert.deepEqual(grouped.roots.map(t => t.id), ["unrelated"]);
  assert.deepEqual(grouped.folderGroups[0].roots.map(t => t.id), ["first", "second"]);
  assert.deepEqual(grouped.children.get("first")?.map(t => t.id), ["child"]);
  assert.deepEqual(threadsUnder(grouped.folderGroups[0].roots, grouped.children).map(t => t.id), ["first", "child", "second"]);
  await call("renameFolder", { id, name: "Launch" });
  assert.equal((await view()).workFolder(rows[2])?.name, "Launch");
  const until = Date.now() + 60_000;
  await call("snooze", { id: "first", until });
  const snoozed = (await view()).groups[1];
  assert.deepEqual(threadsUnder(snoozed.folderGroups[0].roots, snoozed.children).map(t => t.id), ["second"]);
  await call("wake", { id: "first", until });
  assert.equal((await view()).workFolder(rows[0])?.id, id);
  await move("second", "project", "beta");
  assert.equal((await view()).workFolder(rows[1]), undefined);
  await call("removeFolder", { id });
  await assert.rejects(move("first"), /no longer available/);
  const restored = (await view()).groups[1];
  assert.deepEqual(restored.folderGroups, []);
  assert.deepEqual(restored.roots.map(t => t.id).sort(), ["first", "second", "unrelated"]);
  assert.deepEqual(restored.children.get("first")?.map(t => t.id), ["child"]);
});

test("composing from a folder validates the destination before starting the thread", async t => {
  const submitted: unknown[] = [];
  const { bb, harness } = createFakePluginHost({ sdk: {
    projects: { list, sidebarBootstrap: async () => bootstrap([]) },
    threads: { spawn: async request => {
      submitted.push(request);
      return makeThreadResponse({ id: "new-thread", projectId: "beta", createdAt: 123 });
    } },
  } });
  t.after(() => harness.dispose());
  plugin(bb);
  const { id } = await harness.callRpc("createFolder", { projectId: "beta", name: "Release" }) as { id: string };
  const draft = {
    projectId: "beta", providerId: "codex", model: "gpt", reasoningLevel: "high", permissionMode: "auto",
    executionInputSources: { model: "explicit" }, environment: { type: "reuse", environmentId: "existing" },
    input: [{ type: "text", text: "Check the release" }], sendAt: Date.now() + 60_000,
    pluginSubmission: { pluginId: "drafts", data: { intent: "save" } },
  };
  await assert.rejects(harness.callRpc("createFolderThread", { folderId: id, request: { ...draft, projectId: "alpha" } }), /group’s project/);
  await assert.rejects(harness.callRpc("createFolderThread", { folderId: "missing", request: draft }), /no longer available/);
  assert.equal(submitted.length, 0);
  assert.deepEqual(await harness.callRpc("createFolderThread", { folderId: id, request: draft }), { threadId: "new-thread", filed: true });
  assert.equal(submitted.length, 1);
  assert.deepEqual(submitted[0], { ...draft, origin: "plugin", originPluginId: bb.pluginId });
  const result = await harness.callRpc("layout") as z.infer<typeof contract.layout.output>;
  assert.deepEqual(result.placements["new-thread"], {
    workFolderId: id, project: "beta", parent: null, folder: null, position: -123,
  });
});

test("moving a shared workspace heading files its visible roots together and preserves their families", async t => {
  const environment = { id: "shared-worktree", name: null, branchName: null, path: null, isWorktree: true };
  const shared = { ...thread, environmentId: environment.id, environment };
  const rows = [
    { ...shared, id: "first", createdAt: 10 },
    { ...shared, id: "second", createdAt: 20 },
    { ...shared, id: "child", parentThreadId: "first" },
    { ...shared, id: "parked" },
    { ...shared, id: "outside", projectId: "alpha" },
    { ...shared, id: "separately-filed" },
  ];
  const { bb, harness } = createFakePluginHost({ sdk: {
    projects: { list, sidebarBootstrap: async () => bootstrap(rows) },
  } });
  t.after(() => harness.dispose());
  plugin(bb);
  const call = harness.callRpc.bind(harness);
  const { id } = await call("createFolder", { projectId: "beta", name: "Release" }) as { id: string };
  const { id: otherFolder } = await call("createFolder", { projectId: "beta", name: "Other work" }) as { id: string };
  const { id: outsideFolder } = await call("createFolder", { projectId: "alpha", name: "Release" }) as { id: string };
  await call("moveThread", { id: "first", drop: { kind: "before", id: "second" } });
  await call("moveThread", { id: "separately-filed", drop: { kind: "workFolder", id: otherFolder } });
  await call("snooze", { id: "parked", until: Date.now() + 60_000 });
  const source = { projectId: "beta", environmentId: environment.id, sourceFolderId: null };
  await assert.rejects(call("moveWorkspace", { ...source, destinationFolderId: outsideFolder }), /destination group/);
  await call("moveWorkspace", { ...source, destinationFolderId: id });
  await assert.rejects(call("moveWorkspace", { ...source, destinationFolderId: otherFolder }), /heading is no longer available/);
  const view = async () => {
    const data = await call("layout") as z.infer<typeof contract.layout.output>;
    return groupProjects(projects, rows, [], data.snoozes, Date.now(), data.placements, data.workFolders);
  };
  const result = await view();
  const project = result.groups.find(g => g.id === "beta")!;
  const headings = workspaceRows(project.folderGroups.find(folder => folder.id === id)!.roots, new Set());
  assert.deepEqual(headings.map(row => row.kind === "workspace" ? row.members.map(t => t.id) : row.thread.id), [["first", "second"]]);
  assert.equal(result.workFolder(rows[2])?.id, id);
  assert.equal(result.workFolder(rows[3]), undefined);
  assert.equal(result.workFolder(rows[4]), undefined);
  assert.equal(result.workFolder(rows[5])?.id, otherFolder);
  await call("moveWorkspace", { ...source, sourceFolderId: id, destinationFolderId: null });
  const restored = await view();
  assert.deepEqual(restored.groups.find(g => g.id === "beta")?.roots.map(t => t.id), ["first", "second"]);
  assert.equal(restored.workFolder(rows[2]), undefined);
});

test("mixed providers in the same checkout share a heading at the first member's position", () => {
  const env = { id: "env-one", path: "/work/shared/", isWorktree: false, name: null, branchName: null };
  const git = new Set(["env-one"]);
  const claude = { id: "claude", providerId: "claude-code", environment: env };
  const codex = { id: "codex", providerId: "codex", environment: env };
  const other = { id: "other", providerId: "codex", environment: { ...env, id: "env-two" } };
  assert.deepEqual(workspaceRows([claude, other, codex], git), [
    { kind: "workspace", id: "env-one", label: "shared", members: [claude, codex] },
    { kind: "thread", thread: other },
  ]);
  assert.deepEqual(workspaceRows([claude, other, codex], new Set()),
    [claude, other, codex].map(thread => ({ kind: "thread", thread })));
  assert.deepEqual(workspaceRows([codex], git), [{ kind: "thread", thread: codex }]);
  assert.deepEqual(workspaceRows([claude, codex], git, "env-one"), [
    { kind: "thread", thread: claude }, { kind: "thread", thread: codex },
  ]);
  assert.equal(workspaceRows([codex, claude], git, "parent-env")[0].kind, "workspace");
});

test("workspace groups respect nesting, sidebar filing, snooze and manual order", () => {
  const env = { id: "shared", isWorktree: true, name: "CI changes", branchName: "feature", path: "/work/shared" };
  const peer = { ...thread, id: "two", environment: env };
  const first = { ...thread, environment: env };
  const child = { ...peer, id: "child", parentThreadId: "one" };
  const foreign = { ...peer, id: "foreign", projectId: "alpha" };
  const roots = (snoozes: Record<string, number>) => groupProjects(projects, [first, peer, child, foreign], [],
    snoozes, 10, { two: { project: "beta", parent: null, position: -100, folder: null } }).groups;
  const [alpha, beta] = roots({});
  assert.deepEqual(workspaceRows(alpha.roots, new Set()), [{ kind: "thread", thread: foreign }]);
  assert.deepEqual(workspaceRows(beta.roots, new Set()), [{ kind: "workspace", id: "shared", label: "CI changes", members: [peer, first] }]);
  assert.deepEqual(beta.children.get("one"), [child]);
  assert.deepEqual(workspaceRows(roots({ two: 20 })[1].roots, new Set()), [{ kind: "thread", thread: first }]);
});

test("visible project counts include nested threads and exclude archived and snoozed rows", () => {
  const rows = [thread, { ...thread, id: "child", parentThreadId: "one", hasPendingInteraction: true },
    { ...thread, id: "sleep" }, { ...thread, id: "old", isArchived: true }];
  const [g] = groupProjects(projects, rows, [], { sleep: 20 }, 10).groups;
  assert.equal(g.rows.length, 2);
  assert.deepEqual(waitingUnder(g.roots, g.children), g.waiting);
  assert.equal(g.waiting[0].id, "child");
});

test("folded rows report each blocker once in display order, skipping idle and running threads", () => {
  const rows = [thread, { ...thread, id: "failed", queuedWork: "failed" as const },
    { ...thread, id: "busy", status: "active" as const }, { ...thread, id: "error", status: "error" as const }];
  const nested = new Map([["one", rows.slice(1, 3)], ["busy", rows.slice(3)], ["error", rows.slice(0, 1)]]);
  assert.deepEqual(waitingUnder(rows, nested).map(t => t.id), ["failed", "error"]);
});

test("project marks persist across reload, support independent overrides and reset per project", async t => {
  let host = createFakePluginHost({ sdk: { projects: { list, sidebarBootstrap: async () => bootstrap([]) } } });
  t.after(() => host.harness.dispose());
  plugin(host.bb);
  const set = (projectId: string, color: string | null, icon: string | null) =>
    host.harness.callRpc("setAppearance", { projectId, appearance: { color, icon } });
  const marks = async () => (await host.harness.callRpc("layout") as z.infer<typeof contract.layout.output>).appearances;
  await set("alpha", "Teal", "GitBranch");
  await set("personal", null, "Home");
  host = await host.harness.lifecycle.reload(plugin);
  assert.deepEqual(await marks(), { alpha: { color: "Teal", icon: "GitBranch" }, personal: { color: null, icon: "Home" } });
  await set("alpha", "Violet", null);
  assert.deepEqual((await marks()).alpha, { color: "Violet", icon: null });
  await set("alpha", null, null);
  await assert.rejects(set("removed", "Blue", "Code"), /no longer available/);
  await assert.rejects(set("alpha", "invalid", "Code"));
  await assert.rejects(set("alpha", null, "invalid"));
  assert.deepEqual(await marks(), { personal: { color: null, icon: "Home" } });
});

test("two letters preserve case across reload and replace icons independently of color", async t => {
  let host = createFakePluginHost({ sdk: { projects: { list, sidebarBootstrap: async () => bootstrap([]) } } });
  t.after(() => host.harness.dispose());
  plugin(host.bb);
  const set = (letters?: string, icon: string | null = null) =>
    host.harness.callRpc("setAppearance", { projectId: "alpha", appearance: { color: null, icon, letters } });
  const mark = async () => (await host.harness.callRpc("layout") as z.infer<typeof contract.layout.output>).appearances.alpha;
  await set(undefined, "Home");
  await set("Åb");
  host = await host.harness.lifecycle.reload(plugin);
  assert.deepEqual(await mark(), { color: null, icon: null, letters: "Åb" });
  for (const bad of ["", "A", "ABC", "A1", "😀"]) await assert.rejects(set(bad));
  await assert.rejects(set("WW", "Home"));
  await set(undefined, "Star");
  assert.deepEqual(await mark(), { color: null, icon: "Star" });
  await set("WW");
  await set();
  assert.equal(await mark(), undefined);
});

test("shared headings skip names that repeat the project and prefer a distinct branch", () => {
  function label(name: string | null, branchName: string | null, isWorktree = true) {
    const environment = { id: "shared", path: "/work/example/", isWorktree, name, branchName };
    const [row] = workspaceRows([{ environment }, { environment }], new Set(["shared"]), null, "example");
    assert.equal(row.kind, "workspace");
    return row.label;
  }
  assert.equal(label(null, null), "Shared workspace");
  assert.equal(label(" Example ", "EXAMPLE", false), "Shared workspace");
  assert.equal(label("example", "mergify/dry-run"), "mergify/dry-run");
  assert.equal(label("CI changes", "mergify/dry-run"), "CI changes");
});

const defaultGroups = [{ id: "work", name: "Work", projectIds: ["alpha", "beta"] }, { id: "private", name: "Private", projectIds: [] }];

test("existing and new projects default to Work while explicit Private choices survive reload", async t => {
  const available = [...projects];
  let host = createFakePluginHost({ sdk: { projects: { list: async () => available, sidebarBootstrap: async () => bootstrap([thread]) } } });
  t.after(() => host.harness.dispose());
  plugin(host.bb);
  const layout = async () => await host.harness.callRpc("layout") as z.infer<typeof contract.layout.output>;
  const assign = (groupId: string | null) => host.harness.callRpc("assignProject", { projectId: "beta", groupId });
  assert.deepEqual((await layout()).projectGroups, defaultGroups);
  await assign("private");
  available.push({ id: "new", name: "New" });
  host = await host.harness.lifecycle.reload(plugin);
  assert.deepEqual((await layout()).projectGroups.map(g => g.projectIds), [["alpha", "new"], ["beta"]]);
  await assert.rejects(assign(null));
  await assert.rejects(assign("other"));
  await assert.rejects(host.harness.callRpc("assignProject", { projectId: "gone", groupId: "work" }), /available/);
  await assign("work");
  assert.deepEqual((await layout()).projectGroups.map(g => g.projectIds), [["alpha", "beta", "new"], []]);
});

test("project tabs keep list order, reveal hidden blockers and fall back to All", () => {
  const rows = ["beta", "other", "alpha", "new"].map(id => ({ ...thread, id, projectId: id, hasPendingInteraction: id === "other" }));
  const grouped = groupProjects(rows.map(({ id }) => ({ id, name: id })), rows, rows.map(t => t.id), {}, 0);
  const tabs = [{ id: "work", projectIds: ["alpha", "beta"] }, { id: "private", projectIds: ["other"] }];
  const view = projectView(grouped, tabs, "work");
  assert.deepEqual(view.groups.map(p => p.id), ["beta", "alpha", "new"]);
  assert.equal(view.attention.has("private"), true);
  assert.equal(view.reveal(rows[1]), "private");
  assert.equal(view.reveal(rows[3]), "work");
  assert.equal(projectView(grouped, tabs, "").reveal(rows[1]), "");
  assert.deepEqual(projectView(grouped, tabs, "removed").groups, grouped.groups);
});

test("Personal threads split by family, including grouped roots and blocked descendants", async t => {
  const personal = { id: "personal", name: "Personal" };
  const home = { ...thread, projectId: personal.id, id: "home" };
  const child = { ...home, id: "reply", parentThreadId: home.id, hasPendingInteraction: true };
  const office = { ...home, id: "office" };
  const rows = [home, child, office];
  const snapshot = bootstrap([thread]);
  let host = createFakePluginHost({ sdk: { projects: {
    list: async () => [...projects, personal],
    sidebarBootstrap: async () => ({ ...snapshot, personalProject: { ...personal, threads: rows.map(row => ({
      ...row, archivedAt: null, visibility: "visible", activity: { activeBackgroundAgentCount: 0 },
    })) } }),
  } } });
  t.after(() => host.harness.dispose());
  plugin(host.bb);
  const assign = (threadId: string, groupId: string) => host.harness.callRpc("assignPersonalThread", { threadId, groupId });
  await assert.rejects(assign(thread.id, "private"), /top-level/);
  await assert.rejects(assign(child.id, "private"), /top-level/);
  await assert.rejects(assign("missing", "private"), /top-level/);
  await assign(home.id, "private");
  host = await host.harness.lifecycle.reload(plugin);
  const grouped = groupProjects([personal], rows, [], {}, 0, {
    home: { folder: null, project: personal.id, parent: null, position: 0, workFolderId: "plans" },
  }, [{ id: "plans", projectId: personal.id, name: "Plans" }]);
  async function tab(selected: string) {
    const data = await host.harness.callRpc("layout") as z.infer<typeof contract.layout.output>;
    return projectView(grouped, data.projectGroups, selected, personal.id, data.personalThreads);
  }
  const work = await tab("work");
  assert.deepEqual(work.groups[0].rows, [office]);
  assert.deepEqual(work.groups[0].waiting, []);
  assert.deepEqual(work.groups[0].folderGroups, []);
  assert.deepEqual([...work.attention], ["private"]);
  assert.equal(work.reveal(child), "private");
  const other = await tab("private");
  assert.deepEqual(other.groups[0].folderGroups[0].roots, [home]);
  assert.deepEqual(other.groups[0].children.get(home.id), [child]);
  assert.deepEqual(other.groups[0].waiting, [child]);
  assert.equal(other.reveal(office), "work");
  assert.equal((await tab("")).groups[0].rows.length, 3);
  await assign(home.id, "work");
  assert.deepEqual((await tab("private")).groups, []);
  assert.equal((await tab("work")).groups[0].rows.length, 3);
});
