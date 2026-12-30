import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { messageTimeTag, messageTimesContract } from "./message-times.ts";
import { letterPair, projectColors, projectIcons, type ProjectAppearance, agentWorking, blocked, family, indexParents, workingFamilies, type FamilyThread, snoozedSubtrees, threadGroups, threadIndex, wouldCycle, type Drop, type Placement, type Placements } from "./model.ts";

const id = z.string().min(1).max(200);
const appearance = z.object({
  color: z.enum(projectColors).nullable(),
  icon: z.enum(projectIcons).nullable(),
  letters: z.string().regex(letterPair).optional(),
}).refine(value => !value.letters || !value.icon, "Choose letters or an icon.");
const timestamp = z.number().int().positive();
const placement = z.object({ folder: id.nullable(), project: id, parent: id.nullable(), position: z.number() });
const drop = z.object({ kind: z.enum(["project", "group", "before", "after", "inside"]), id });
const groupId = z.enum(["work", "private"]);
const projectGroup = z.object({ id: groupId, name: z.string(), projectIds: z.array(id) });
const workspaceMove = z.object({
  projectId: id, environmentId: id, sourceGroupId: id.nullable(), destinationGroupId: id.nullable(),
});
export const contract = defineRpcContract({
  layout: { input: z.null(), output: z.object({
    projectGroups: z.array(projectGroup),
    personalThreads: z.record(id, groupId),
    appearances: z.record(id, appearance),
    snoozes: z.record(id, timestamp), pins: z.array(id), placements: z.record(id, placement), groupHomes: z.record(id, id),
  }) },
  assignPersonalThread: { input: z.object({ threadId: id, groupId }), output: z.null() },
  assignProject: { input: z.object({ projectId: id, groupId }), output: z.null() },
  placeGroup: { input: z.object({ groupId: id, projectId: id }), output: z.null() },
  snooze: { input: z.object({ id, until: timestamp }), output: z.null() },
  wake: { input: z.object({ id, until: timestamp }), output: z.null() },
  setAppearance: { input: z.object({ projectId: id, appearance }), output: z.null() },
  pin: { input: z.object({ id, pinned: z.boolean() }), output: z.null() },
  moveWorkspace: { input: workspaceMove, output: z.null() },
  moveThread: { input: z.object({ id, drop }), output: z.null() },
  move: { input: z.union([z.object({ id, direction: z.enum(["up", "down"]) }), z.object({ id, target: id, side: z.enum(["before", "after"]) })]), output: z.null() },
});

export default function plugin(bb: BbPluginApi) {
  async function lastMessageAt(threadId: string) {
    const readPage = (before: { anchorSeq: number; anchorId: string } | null) => bb.sdk.threads.timeline({
      threadId, segmentLimit: "1", deferContent: "true", includeNestedRows: "true",
      ...(before && { beforeAnchorSeq: String(before.anchorSeq), beforeAnchorId: before.anchorId }),
    });
    let cursor: { anchorSeq: number; anchorId: string } | null = null;
    do {
      const page: Awaited<ReturnType<typeof readPage>> = await readPage(cursor);
      const rows = [...page.rows];
      let latest: number | null = null;
      for (const row of rows) {
        if (row.threadId !== threadId) continue;
        if (row.kind === "turn" && row.children) {
          for (const child of row.children) rows.push(child);
        }
        if (row.kind === "conversation") latest = Math.max(latest ?? 0, row.createdAt);
      }
      if (latest !== null) return latest;
      cursor = page.timelinePage?.olderCursor ?? null;
    } while (cursor);
    return null;
  }
  bb.rpc.register(defineRpcContract(messageTimesContract), {
    lastMessageTimes: async ({ keys }) => {
      const times: Record<string, number | null> = {};
      for (let i = 0; i < keys.length; i += 4) {
        await Promise.all(keys.slice(i, i + 4).map(async id => { times[id] = await lastMessageAt(id); }));
      }
      return times;
    },
  });
  const dirtyMessages = new Set<string>();
  let refreshMessages: ReturnType<typeof setTimeout> | undefined;
  bb.events.on("experimental_thread.events", ({ thread }) => {
    dirtyMessages.add(messageTimeTag(thread.id));
    refreshMessages ??= setTimeout(() => {
      bb.rpc.experimental_invalidate([...dirtyMessages]);
      dirtyMessages.clear();
      refreshMessages = undefined;
    }, 5000);
  });
  bb.onDispose(() => clearTimeout(refreshMessages));
  bb.settings.define({
    recentArchiveLimit: { type: "select", label: "Recently archived threads",
      options: ["5", "10", "25"], default: "10" },
  });
  const db = bb.storage.database();
  bb.storage.migrate(db, [
    "CREATE TABLE snoozes (id TEXT PRIMARY KEY, until INTEGER NOT NULL)",
    "CREATE TABLE pins (id TEXT PRIMARY KEY, position INTEGER NOT NULL)",
    "CREATE TABLE thread_placement (id TEXT PRIMARY KEY, folder TEXT, project TEXT NOT NULL, parent TEXT, position REAL NOT NULL)",
    "ALTER TABLE snoozes ADD COLUMN since INTEGER NOT NULL DEFAULT 0; UPDATE snoozes SET since = CAST(unixepoch('subsec') * 1000 AS INTEGER)",
    "CREATE TABLE work_folders (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, UNIQUE (projectId, name))",
    "ALTER TABLE thread_placement ADD COLUMN workFolderId TEXT",
    "CREATE TABLE project_appearance (projectId TEXT PRIMARY KEY, color TEXT, icon TEXT)",
    "ALTER TABLE project_appearance ADD COLUMN letters TEXT",
    `CREATE TABLE project_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL);
     INSERT INTO project_groups VALUES ('work', 'Work'), ('private', 'Private');
     CREATE TABLE project_membership (projectId TEXT PRIMARY KEY, groupId TEXT NOT NULL)`,
    "CREATE TABLE personal_thread_group (threadId TEXT PRIMARY KEY, groupId TEXT NOT NULL)",
    `CREATE TABLE group_home (groupId TEXT PRIMARY KEY, projectId TEXT NOT NULL);
     ALTER TABLE work_folders ADD COLUMN sectionId TEXT;
     ALTER TABLE work_folders ADD COLUMN moved INTEGER NOT NULL DEFAULT 0`,
  ]);
  const changed = () => bb.realtime.publish("layout-changed", {});
  async function projectGroups() {
    const projects = await bb.sdk.projects.list({ includePersonal: true });
    const privateIds = new Set((db.prepare("SELECT projectId FROM project_membership WHERE groupId = 'private'").all() as { projectId: string }[])
      .map(row => row.projectId));
    const work: string[] = [];
    const personal: string[] = [];
    for (const { id } of projects) (privateIds.has(id) ? personal : work).push(id);
    return [
      { id: "work" as const, name: "Work", projectIds: work },
      { id: "private" as const, name: "Private", projectIds: personal },
    ];
  }
  const pins = () => (db.prepare("SELECT id FROM pins ORDER BY position").all() as {id: string}[]).map(p => p.id);
  const placements = (): Placements => Object.fromEntries(
    (db.prepare("SELECT id, folder, project, parent, position FROM thread_placement").all() as (Placement & { id: string })[])
      .map(({ id, ...placement }) => [id, placement]),
  );
  const groupHomes = () => Object.fromEntries(
    (db.prepare("SELECT groupId, projectId FROM group_home").all() as { groupId: string; projectId: string }[])
      .map(row => [row.groupId, row.projectId]));
  function hasStatus(error: unknown, status: number) {
    return error instanceof Error && "status" in error && error.status === status;
  }
  // Thread groups used to live in work_folders. That table and thread_placement.workFolderId stay as a backup.
  async function moveOldGroups() {
    const old = db.prepare("SELECT id, projectId, name, sectionId FROM work_folders WHERE moved = 0").all() as
      { id: string; projectId: string; name: string; sectionId: string | null }[];
    if (!old.length) return;
    const names = new Map((await bb.sdk.projects.list({ includePersonal: true })).map(project => [project.id, project.name]));
    for (const { id, projectId, name, sectionId: saved } of old) {
      let sectionId = saved;
      if (!sectionId) {
        const suffix = names.get(projectId) ?? id.slice(0, 8);
        for (let attempt = 0; !sectionId; attempt++) {
          const unique = attempt === 0 ? name : attempt === 1 ? `${name} (${suffix})` : `${name} (${suffix} ${attempt})`;
          try { sectionId = (await bb.sdk.threadSections.create({ name: unique })).id; }
          catch (error) { if (!hasStatus(error, 409)) throw error; }
        }
        db.transaction(() => {
          db.prepare("UPDATE work_folders SET sectionId = ? WHERE id = ?").run(sectionId, id);
          db.prepare("INSERT OR REPLACE INTO group_home VALUES (?, ?)").run(sectionId, projectId);
        })();
      }
      const members = db.prepare("SELECT id FROM thread_placement WHERE workFolderId = ?").all(id) as { id: string }[];
      for (const member of members) {
        await bb.sdk.threads.update({ threadId: member.id, sectionId }).catch(error => {
          if (!hasStatus(error, 404)) throw error;
        });
      }
      db.transaction(() => {
        db.prepare("UPDATE thread_placement SET project = ? WHERE workFolderId = ? AND parent IS NULL").run(sectionId, id);
        db.prepare("UPDATE work_folders SET moved = 1 WHERE id = ?").run(id);
      })();
    }
    changed();
  }
  function snoozes(): Record<string, number> {
    const rows = db.prepare("SELECT id, until FROM snoozes WHERE until > ?").all(Date.now()) as { id: string; until: number }[];
    return Object.fromEntries(rows.map(r => [r.id, r.until]));
  }
  async function readThreadLayout() {
    const snapshot = await bb.sdk.projects.sidebarBootstrap();
    const projects = [snapshot.personalProject, ...snapshot.projects];
    const threads = projects.flatMap(p => p.threads.map(t => ({ ...t,
      isArchived: t.archivedAt !== null, isHidden: t.visibility === "hidden" })));
    const saved = placements();
    const groups = threadGroups(snapshot.sections, groupHomes());
    const index = threadIndex(projects, threads, saved, groups);
    const parked = snoozedSubtrees(index.live, snoozes(), Date.now());
    function displayedParent(t: typeof threads[number]) {
      return t.parentThreadId && index.byId.has(t.parentThreadId) ? t.parentThreadId : null;
    }
    return { projects, sections: snapshot.sections, saved, groups, index, parked, displayedParent, personalId: snapshot.personalProject.id };
  }
  const putPlacement = db.prepare("INSERT OR REPLACE INTO thread_placement (id, folder, project, parent, position) VALUES (?, ?, ?, ?, ?)");
  async function moveWorkspace({ projectId, environmentId, sourceGroupId, destinationGroupId }: z.infer<typeof workspaceMove>) {
    if (sourceGroupId === destinationGroupId) return null;
    const { projects, groups, index, parked, displayedParent } = await readThreadLayout();
    if (!projects.some(p => p.id === projectId) || (destinationGroupId &&
      !groups.some(group => group.id === destinationGroupId && group.projectId === projectId))) {
      throw new Error("The project or destination group is no longer available.");
    }
    const members = index.live.filter(t => t.environmentId === environmentId && !parked.has(t.id) &&
      displayedParent(t) === null && index.folder(t) === projectId && (index.group(t)?.id ?? null) === sourceGroupId);
    if (members.length < 2) throw new Error("This shared workspace heading is no longer available.");
    await Promise.all(members.map(t => bb.sdk.threads.update({ threadId: t.id, sectionId: destinationGroupId })));
    db.transaction(() => {
      for (const t of members) {
        const filedProject = destinationGroupId || t.projectId === projectId ? null : projectId;
        putPlacement.run(t.id, filedProject, destinationGroupId ?? projectId, null, index.position(t, null));
      }
    })();
    changed();
    return null;
  }
  async function moveThread(id: string, drop: Drop) {
    const { projects, saved, groups, index, parked, displayedParent } = await readThreadLayout();
    const thread = index.byId.get(id);
    const target = index.byId.get(drop.id);
    const destinationGroup = drop.kind === "group" ? groups.find(group => group.id === drop.id) : undefined;
    const threadDestination = drop.kind === "before" || drop.kind === "after" || drop.kind === "inside";
    const project = drop.kind === "project" ? drop.id
      : destinationGroup?.projectId ?? (threadDestination && target ? index.folder(target) : undefined);
    if (!thread || !project || !projects.some(p => p.id === project) || target?.id === id)
      throw new Error("The thread or destination is no longer available.");
    if (parked.has(id) || (threadDestination && parked.has(drop.id))) throw new Error("The thread or destination is snoozed.");
    if (destinationGroup && (thread.parentThreadId || index.folder(thread) !== project))
      throw new Error("Move a top-level thread from the same project into this thread group.");
    const parent = drop.kind === "inside" ? drop.id : threadDestination ? displayedParent(target!) : null;
    if (wouldCycle(id, parent, index.byId)) throw new Error("A thread cannot be moved into its own family.");
    const groupId = destinationGroup?.id ?? (!parent && threadDestination && target ? index.group(target)?.id : undefined);
    const list = groupId ?? project;
    const siblings = index.live.filter(t => t.id !== id && displayedParent(t) === parent && index.folder(t) === project
      && (parent || index.group(t)?.id === groupId))
      .sort((a, b) => index.position(a, parent) - index.position(b, parent) || a.id.localeCompare(b.id));
    const slot = drop.kind === "before" || drop.kind === "after"
      ? siblings.findIndex(t => t.id === drop.id) + Number(drop.kind === "after") : 0;
    const previous = slot > 0 ? index.position(siblings[slot - 1], parent) : undefined;
    const next = slot < siblings.length ? index.position(siblings[slot], parent) : undefined;
    const position = previous === undefined ? (next ?? -thread.createdAt) - 1024
      : next === undefined ? previous + 1024 : previous + (next - previous) / 2;
    const folder = !parent && !groupId && project !== thread.projectId ? project : null;
    const change = {
      ...(thread.parentThreadId !== parent && { parentThreadId: parent }),
      ...((thread.sectionId ?? null) !== (groupId ?? null) && { sectionId: groupId ?? null }),
    };
    if (Object.keys(change).length) await bb.sdk.threads.update({ threadId: id, ...change });
    db.transaction(() => {
      const naturalPosition = -thread.createdAt;
      if (folder === null && naturalPosition > (previous ?? -Infinity) && naturalPosition < (next ?? Infinity)) {
        db.prepare("DELETE FROM thread_placement WHERE id = ?").run(id);
      } else if (position !== previous && position !== next) {
        putPlacement.run(id, folder, list, parent, position);
      } else {
        // Identical creation times or exhausted midpoint precision need fresh space.
        siblings.splice(slot, 0, thread);
        const base = -siblings.reduce((latest, t) => Math.max(latest, t.createdAt), thread.createdAt);
        siblings.forEach((t, i) => putPlacement.run(t.id, t.id === id ? folder : saved[t.id]?.folder ?? null,
          list, parent, base + i * 1024));
      }
    })();
    changed();
    return null;
  }
  let moves = Promise.resolve<unknown>(null);
  function queueLayoutChange<T>(change: () => T | Promise<T>) {
    const result = moves.then(change);
    moves = result.catch(() => null);
    return result;
  }
  function wake(id: string) {
    if (db.prepare("DELETE FROM snoozes WHERE id = ?").run(id).changes) changed();
  }
  let wakes = Promise.resolve<unknown>(null);
  function wakeUnread(id: string, until: number) {
    const result = wakes.then(async () => {
      const snooze = db.prepare("SELECT since FROM snoozes WHERE id = ? AND until = ?").get(id, until) as { since: number } | undefined;
      if (!snooze) return null;
      try {
        await bb.sdk.threads.markUnread({ threadId: id });
      } catch (error) {
        if (!hasStatus(error, 404)) throw error;
      }
      if (db.prepare("DELETE FROM snoozes WHERE id = ? AND until = ? AND since = ?").run(id, until, snooze.since).changes) changed();
      return null;
    });
    wakes = result.catch(() => null);
    return result;
  }
  async function sidebarThreads() {
    const snapshot = await bb.sdk.projects.sidebarBootstrap();
    return [snapshot.personalProject, ...snapshot.projects].flatMap(p =>
      p.threads.filter(t => t.archivedAt === null && t.visibility !== "hidden"));
  }
  function workingIn(t: Awaited<ReturnType<typeof sidebarThreads>>[number]) {
    return agentWorking(t.status, t.activity.activeBackgroundAgentCount);
  }
  function removeTimers(ids: Iterable<string>, timers: Record<string, number>, at: number) {
    const remove = db.prepare("DELETE FROM snoozes WHERE id = ? AND until = ? AND since <= ?");
    let updated = false;
    for (const id of ids) if (timers[id] && remove.run(id, timers[id], at).changes) updated = true;
    if (updated) changed();
  }
  let parentIndex: Promise<Map<string, string | null>> | undefined;
  for (const event of ["thread.created", "thread.archived", "thread.deleted", "thread.unarchived", "experimental_thread.parentChanged"] as const) {
    bb.events.on(event, () => { parentIndex = undefined; });
  }
  async function wakeFamily(thread: FamilyThread, postedAt?: () => Promise<number | undefined>) {
    const receivedAt = Date.now();
    const timers = snoozes();
    if (!Object.keys(timers).length) return;
    if (thread.parentThreadId && !parentIndex) {
      parentIndex = sidebarThreads().then(indexParents).catch(error => { parentIndex = undefined; throw error; });
    }
    const ids = [...family(thread, thread.parentThreadId ? await parentIndex : undefined)].filter(id => timers[id]);
    if (!ids.length) return;
    const at = postedAt ? await postedAt() : receivedAt;
    if (at !== undefined) removeTimers(ids, timers, at);
  }
  bb.events.on("thread.active", ({ thread }) => wakeFamily(thread));
  bb.events.on("experimental_thread.events", ({ thread, sequence }) => {
    if (agentWorking(thread.status, thread.activeBackgroundAgentCount)) return wakeFamily(thread);
    return wakeFamily(thread, async () => {
      const [latest] = await bb.sdk.threads.events.list({
        threadId: thread.id, beforeSeq: String(sequence + 1), order: "desc", limit: "1",
        types: ["item/started", "item/completed", "item/agentMessage/delta", "item/backgroundTask/progress",
          "item/backgroundTask/completed", "item/delegation/progress", "item/delegation/completed"],
      });
      return latest?.createdAt;
    });
  });
  bb.events.on("thread.failed", ({ thread }) => wakeFamily(thread));
  bb.events.on("interaction.pending", ({ thread }) => wakeFamily(thread));
  bb.experimental_hooks.on("message.dispatch", ({ thread, initiator, queuedMessages }) => {
    if ((initiator === "user" || initiator === "agent") && queuedMessages.length === 0) {
      void wakeFamily(thread).catch(error => bb.log.warn(`Could not wake thread ${thread.id}: ${error}`));
    }
    return { action: "proceed" };
  });
  bb.events.on("thread.archived", ({ thread }) => wake(thread.id));
  bb.events.on("thread.deleted", ({ thread }) => {
    wake(thread.id);
    if (db.prepare("DELETE FROM thread_placement WHERE id = ?").run(thread.id).changes) changed();
  });

  let groupMove: Promise<void> | undefined;
  let initialCheck: Promise<void> | undefined;
  async function wakeAlreadyWorking() {
    const timers = snoozes();
    if (Object.keys(timers).length) {
      const now = Date.now();
      removeTimers(workingFamilies(await sidebarThreads(), workingIn), timers, now);
    }
  }
  bb.rpc.register(contract, {
    layout: async () => {
      initialCheck ??= wakeAlreadyWorking().catch(error => { initialCheck = undefined; throw error; });
      await initialCheck;
      groupMove ??= queueLayoutChange(moveOldGroups).catch(error => {
        groupMove = undefined;
        bb.log.warn(`Could not move thread groups to BB sections: ${error}`);
      });
      await groupMove;
      const expired = db.prepare("SELECT id, until FROM snoozes WHERE until <= ?").all(Date.now()) as { id: string; until: number }[];
      await Promise.all(expired.map(({ id, until }) => wakeUnread(id, until).catch(error => {
        bb.log.warn(`Could not wake expired snooze for thread ${id}: ${error}`);
      })));
      const marks = db.prepare("SELECT projectId, color, icon, letters FROM project_appearance").all() as (Omit<ProjectAppearance, "letters"> & { projectId: string; letters: string | null })[];
      const appearances = Object.fromEntries(marks.map(({ projectId, color, icon, letters }) =>
        [projectId, letters ? { color, icon, letters } : { color, icon }]));
      const assignments = db.prepare("SELECT threadId, groupId FROM personal_thread_group").all() as { threadId: string; groupId: z.infer<typeof groupId> }[];
      const personalThreads = Object.fromEntries(assignments.map(row => [row.threadId, row.groupId]));
      return { projectGroups: await projectGroups(), personalThreads, appearances, pins: pins(), placements: placements(), snoozes: snoozes(), groupHomes: groupHomes() };
    },
    assignPersonalThread: ({ threadId, groupId }) => queueLayoutChange(async () => {
      const { index, personalId, displayedParent } = await readThreadLayout();
      const thread = index.byId.get(threadId);
      if (!thread || index.folder(thread) !== personalId || displayedParent(thread))
        throw new Error("Choose a top-level thread in Personal.");
      db.prepare("INSERT OR REPLACE INTO personal_thread_group VALUES (?, ?)").run(threadId, groupId);
      changed();
      return null;
    }),
    assignProject: ({ projectId, groupId }) => queueLayoutChange(async () => {
      const projects = await bb.sdk.projects.list({ includePersonal: true });
      if (!projects.some(project => project.id === projectId)) throw new Error("This project is no longer available.");
      db.prepare("INSERT OR REPLACE INTO project_membership VALUES (?, ?)").run(projectId, groupId);
      changed();
      return null;
    }),
    moveWorkspace: move => queueLayoutChange(() => moveWorkspace(move)),
    moveThread: ({ id, drop }) => queueLayoutChange(() => moveThread(id, drop)),
    placeGroup: ({ groupId, projectId }) => queueLayoutChange(async () => {
      const { projects, sections } = await readThreadLayout();
      if (!sections.some(section => section.id === groupId)) throw new Error("This thread group is no longer available.");
      if (!projects.some(project => project.id === projectId)) throw new Error("This project is no longer available.");
      db.prepare("INSERT OR REPLACE INTO group_home VALUES (?, ?)").run(groupId, projectId);
      changed();
      return null;
    }),
    snooze: async ({ id, until }) => {
      const rows = await sidebarThreads();
      const thread = rows.find(t => t.id === id);
      if (!thread || blocked(thread)) throw new Error("This thread needs attention or has been archived.");
      if (workingFamilies(rows, workingIn).has(id))
        throw new Error("An agent is working in this thread or a child thread.");
      if (until <= Date.now()) throw new Error("Choose a future wake time.");
      db.prepare("INSERT OR REPLACE INTO snoozes (id, until, since) VALUES (?, ?, ?)").run(id, until, Date.now());
      changed();
      return null;
    },
    wake: ({ id, until }) => wakeUnread(id, until),
    setAppearance: ({ projectId, appearance: { color, icon, letters } }) => queueLayoutChange(async () => {
      const snapshot = await bb.sdk.projects.sidebarBootstrap();
      if (![snapshot.personalProject, ...snapshot.projects].some(project => project.id === projectId))
        throw new Error("This project is no longer available.");
      if (color === null && icon === null && !letters) {
        db.prepare("DELETE FROM project_appearance WHERE projectId = ?").run(projectId);
      } else {
        db.prepare(`INSERT INTO project_appearance (projectId, color, icon, letters) VALUES (?, ?, ?, ?)
          ON CONFLICT(projectId) DO UPDATE SET color = excluded.color, icon = excluded.icon, letters = excluded.letters`)
          .run(projectId, color, icon, letters ?? null);
      }
      changed();
      return null;
    }),
    pin: ({ id, pinned }) => {
      if (pinned) db.prepare("INSERT OR IGNORE INTO pins SELECT ?, COALESCE(MAX(position), 0) + 1 FROM pins").run(id);
      else db.prepare("DELETE FROM pins WHERE id = ?").run(id);
      changed();
      return null;
    },
    move: (move) => {
      db.transaction(() => {
        const ordered = pins();
        const index = ordered.indexOf(move.id);
        if (index < 0) return;
        ordered.splice(index, 1);
        let destination: number;
        if ("direction" in move) {
          destination = index + (move.direction === "up" ? -1 : 1);
        } else {
          const target = ordered.indexOf(move.target);
          if (target < 0) return;
          destination = target + (move.side === "after" ? 1 : 0);
        }
        if (destination < 0 || destination > ordered.length) return;
        ordered.splice(destination, 0, move.id);
        const update = db.prepare("UPDATE pins SET position = ? WHERE id = ?");
        ordered.forEach((key, pos) => update.run(pos, key));
      })();
      changed();
      return null;
    },
  });
}
