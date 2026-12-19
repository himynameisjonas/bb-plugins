import { randomUUID } from "node:crypto";
import { defineRpcContract, type BbPluginApi, type NewThreadRequest } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { messageTimeTag, messageTimesContract } from "./message-times.ts";
import { letterPair, projectColors, projectIcons, type ProjectAppearance, agentWorking, blocked, family, indexParents, workingFamilies, type FamilyThread, snoozedSubtrees, threadIndex, wouldCycle, type Drop, type Placement, type Placements, type WorkFolder } from "./model.ts";

const id = z.string().min(1).max(200);
const appearance = z.object({
  color: z.enum(projectColors).nullable(),
  icon: z.enum(projectIcons).nullable(),
  letters: z.string().regex(letterPair).optional(),
}).refine(value => !value.letters || !value.icon, "Choose letters or an icon.");
const timestamp = z.number().int().positive();
const placement = z.object({ folder: id.nullable(), project: id, parent: id.nullable(), position: z.number(), workFolderId: id.optional() });
const drop = z.object({ kind: z.enum(["project", "workFolder", "before", "after", "inside"]), id });
const folderName = z.string().trim().min(1).max(100);
const groupName = z.string().trim().min(1).max(40);
const projectGroup = z.object({ id, name: groupName, projectIds: z.array(id) });
const workFolder = z.object({ id, projectId: id, name: folderName });
const workspaceMove = z.object({
  projectId: id, environmentId: id, sourceFolderId: id.nullable(), destinationFolderId: id.nullable(),
});
const folderThreadRequest = z.object({
  projectId: id,
  providerId: id,
  model: z.string(),
  reasoningLevel: z.string(),
  permissionMode: z.enum(["auto", "accept-edits", "full"]),
  serviceTier: z.string().optional(),
  sessionOptions: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
  executionInputSources: z.record(z.string(), z.enum(["explicit", "client-preference"])),
  environment: z.record(z.string(), z.json()),
  input: z.array(z.record(z.string(), z.json())),
  sendAt: timestamp.optional(),
  pluginSubmission: z.object({ pluginId: id, data: z.json() }).optional(),
});
export const contract = defineRpcContract({
  layout: { input: z.null(), output: z.object({
    projectGroups: z.array(projectGroup),
    appearances: z.record(id, appearance),
    snoozes: z.record(id, timestamp), pins: z.array(id), placements: z.record(id, placement), workFolders: z.array(workFolder),
  }) },
  saveProjectGroup: { input: z.object({ id: id.optional(), name: groupName }), output: id },
  removeProjectGroup: { input: z.object({ id }), output: z.null() },
  assignProject: { input: z.object({ projectId: id, groupId: id.nullable() }), output: z.null() },
  createFolderThread: { input: z.object({ folderId: id, request: folderThreadRequest }),
    output: z.object({ threadId: id, filed: z.boolean() }) },
  createFolder: { input: z.object({ projectId: id, name: folderName }), output: workFolder },
  renameFolder: { input: z.object({ id, name: folderName }), output: z.null() },
  removeFolder: { input: z.object({ id }), output: z.null() },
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
  ]);
  const changed = () => bb.realtime.publish("layout-changed", {});
  function projectGroups() {
    const groups = db.prepare("SELECT id, name FROM project_groups ORDER BY rowid").all() as { id: string; name: string }[];
    const members = db.prepare("SELECT projectId, groupId FROM project_membership ORDER BY projectId").all() as { projectId: string; groupId: string }[];
    return groups.map(group => ({ ...group, projectIds: members.filter(m => m.groupId === group.id).map(m => m.projectId) }));
  }
  const pins = () => (db.prepare("SELECT id FROM pins ORDER BY position").all() as {id: string}[]).map(p => p.id);
  const placements = (): Placements => Object.fromEntries(
    (db.prepare("SELECT * FROM thread_placement").all() as (Omit<Placement, "workFolderId"> & {id: string; workFolderId: string | null})[])
      .map(({ id, workFolderId, ...placement }) => [id, { ...placement, ...(workFolderId ? { workFolderId } : {}) }]),
  );
  const workFolders = () => db.prepare("SELECT id, projectId, name FROM work_folders ORDER BY name, id").all() as WorkFolder[];
  function requireUniqueFolderName(projectId: string, name: string, except = "") {
    if (db.prepare("SELECT id FROM work_folders WHERE projectId = ? AND name = ? AND id != ?").get(projectId, name, except))
      throw new Error("A thread group with that name already exists in this project.");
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
    const folders = workFolders();
    const index = threadIndex(projects, threads, saved, folders);
    const parked = snoozedSubtrees(index.live, snoozes(), Date.now());
    function displayedParent(t: typeof threads[number]) {
      return t.parentThreadId && index.byId.has(t.parentThreadId) ? t.parentThreadId : null;
    }
    return { projects, saved, folders, index, parked, displayedParent };
  }
  const putPlacement = db.prepare("INSERT OR REPLACE INTO thread_placement (id, folder, project, parent, position, workFolderId) VALUES (?, ?, ?, ?, ?, ?)");
  async function moveWorkspace({ projectId, environmentId, sourceFolderId, destinationFolderId }: z.infer<typeof workspaceMove>) {
    if (sourceFolderId === destinationFolderId) return null;
    const { projects, folders, index, parked, displayedParent } = await readThreadLayout();
    if (!projects.some(p => p.id === projectId) || (destinationFolderId &&
      !folders.some(folder => folder.id === destinationFolderId && folder.projectId === projectId))) {
      throw new Error("The project or destination group is no longer available.");
    }
    const members = index.live.filter(t => t.environmentId === environmentId && !parked.has(t.id) &&
      displayedParent(t) === null && index.folder(t) === projectId && (index.workFolder(t)?.id ?? null) === sourceFolderId);
    if (members.length < 2) throw new Error("This shared workspace heading is no longer available.");
    db.transaction(() => {
      for (const t of members) {
        const filedProject = t.projectId === projectId ? null : projectId;
        putPlacement.run(t.id, filedProject, projectId, null, index.position(t, null), destinationFolderId);
      }
    })();
    changed();
    return null;
  }
  async function moveThread(id: string, drop: Drop) {
    const { projects, saved, folders, index, parked, displayedParent } = await readThreadLayout();
    const thread = index.byId.get(id);
    const target = index.byId.get(drop.id);
    const destinationFolder = drop.kind === "workFolder" ? folders.find(folder => folder.id === drop.id) : undefined;
    const threadDestination = drop.kind === "before" || drop.kind === "after" || drop.kind === "inside";
    const project = drop.kind === "project" ? drop.id
      : destinationFolder?.projectId ?? (threadDestination && target ? index.folder(target) : undefined);
    if (!thread || !project || !projects.some(p => p.id === project) || target?.id === id)
      throw new Error("The thread or destination is no longer available.");
    if (parked.has(id) || (threadDestination && parked.has(drop.id))) throw new Error("The thread or destination is snoozed.");
    if (destinationFolder && (thread.parentThreadId || index.folder(thread) !== project))
      throw new Error("Move a top-level thread from the same project into this thread group.");
    const parent = drop.kind === "inside" ? drop.id : threadDestination ? displayedParent(target!) : null;
    if (wouldCycle(id, parent, index.byId)) throw new Error("A thread cannot be moved into its own family.");
    const workFolderId = destinationFolder?.id ?? (!parent && threadDestination && target ? index.workFolder(target)?.id : undefined);
    const siblings = index.live.filter(t => t.id !== id && displayedParent(t) === parent && index.folder(t) === project
      && (parent || index.workFolder(t)?.id === workFolderId))
      .sort((a, b) => index.position(a, parent) - index.position(b, parent) || a.id.localeCompare(b.id));
    const slot = drop.kind === "before" || drop.kind === "after"
      ? siblings.findIndex(t => t.id === drop.id) + Number(drop.kind === "after") : 0;
    const previous = slot > 0 ? index.position(siblings[slot - 1], parent) : undefined;
    const next = slot < siblings.length ? index.position(siblings[slot], parent) : undefined;
    const position = previous === undefined ? (next ?? -thread.createdAt) - 1024
      : next === undefined ? previous + 1024 : previous + (next - previous) / 2;
    const folder = !parent && project !== thread.projectId ? project : null;
    if (thread.parentThreadId !== parent) await bb.sdk.threads.update({ threadId: id, parentThreadId: parent });
    db.transaction(() => {
      const naturalPosition = -thread.createdAt;
      if (folder === null && !workFolderId && naturalPosition > (previous ?? -Infinity) && naturalPosition < (next ?? Infinity)) {
        db.prepare("DELETE FROM thread_placement WHERE id = ?").run(id);
      } else if (position !== previous && position !== next) {
        putPlacement.run(id, folder, project, parent, position, workFolderId ?? null);
      } else {
        // Identical creation times or exhausted midpoint precision need fresh space.
        siblings.splice(slot, 0, thread);
        const base = -siblings.reduce((latest, t) => Math.max(latest, t.createdAt), thread.createdAt);
        siblings.forEach((t, i) => putPlacement.run(t.id, t.id === id ? folder : saved[t.id]?.folder ?? null,
          project, parent, base + i * 1024, workFolderId ?? null));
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
        if (!(error instanceof Error && "status" in error && error.status === 404)) throw error;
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
      const expired = db.prepare("SELECT id, until FROM snoozes WHERE until <= ?").all(Date.now()) as { id: string; until: number }[];
      await Promise.all(expired.map(({ id, until }) => wakeUnread(id, until).catch(error => {
        bb.log.warn(`Could not wake expired snooze for thread ${id}: ${error}`);
      })));
      const marks = db.prepare("SELECT projectId, color, icon, letters FROM project_appearance").all() as (Omit<ProjectAppearance, "letters"> & { projectId: string; letters: string | null })[];
      const appearances = Object.fromEntries(marks.map(({ projectId, color, icon, letters }) =>
        [projectId, letters ? { color, icon, letters } : { color, icon }]));
      return { projectGroups: projectGroups(), appearances, pins: pins(), placements: placements(), snoozes: snoozes(), workFolders: workFolders() };
    },
    saveProjectGroup: ({ id, name }) => queueLayoutChange(() => {
      const groups = projectGroups();
      if (id && !groups.some(g => g.id === id)) throw new Error("This project group no longer exists.");
      if (name.toLowerCase() === "all" || groups.some(g => g.id !== id && g.name.toLowerCase() === name.toLowerCase()))
        throw new Error("Choose a different project group name.");
      const groupId = id ?? randomUUID();
      db.prepare("INSERT INTO project_groups VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name").run(groupId, name);
      changed();
      return groupId;
    }),
    removeProjectGroup: ({ id }) => queueLayoutChange(() => {
      db.transaction(() => {
        db.prepare("DELETE FROM project_membership WHERE groupId = ?").run(id);
        db.prepare("DELETE FROM project_groups WHERE id = ?").run(id);
      })();
      changed();
      return null;
    }),
    assignProject: ({ projectId, groupId }) => queueLayoutChange(async () => {
      const snapshot = await bb.sdk.projects.sidebarBootstrap();
      if (![snapshot.personalProject, ...snapshot.projects].some(project => project.id === projectId))
        throw new Error("This project is no longer available.");
      if (groupId) {
        if (!db.prepare("SELECT 1 FROM project_groups WHERE id = ?").get(groupId))
          throw new Error("This project group no longer exists.");
        db.prepare("INSERT OR REPLACE INTO project_membership VALUES (?, ?)").run(projectId, groupId);
      } else db.prepare("DELETE FROM project_membership WHERE projectId = ?").run(projectId);
      changed();
      return null;
    }),
    moveWorkspace: move => queueLayoutChange(() => moveWorkspace(move)),
    moveThread: ({ id, drop }) => queueLayoutChange(() => moveThread(id, drop)),
    createFolderThread: ({ folderId, request }) => queueLayoutChange(async () => {
      const folder = db.prepare("SELECT projectId FROM work_folders WHERE id = ?").get(folderId) as Pick<WorkFolder, "projectId"> | undefined;
      if (!folder) throw new Error("This thread group is no longer available.");
      if (request.projectId !== folder.projectId) throw new Error("Choose the thread group’s project before sending.");
      // BB's create endpoint validates the provider-specific workspace and prompt input.
      const thread = await bb.sdk.threads.spawn(request as NewThreadRequest);
      try {
        putPlacement.run(thread.id, null, request.projectId, null, -thread.createdAt, folderId);
      } catch (error) {
        bb.log.warn(`Could not file new thread ${thread.id}: ${error}`);
        return { threadId: thread.id, filed: false };
      }
      changed();
      return { threadId: thread.id, filed: true };
    }),
    createFolder: ({ projectId, name }) => queueLayoutChange(async () => {
      const snapshot = await bb.sdk.projects.sidebarBootstrap();
      if (![snapshot.personalProject, ...snapshot.projects].some(project => project.id === projectId))
        throw new Error("This project is no longer available.");
      requireUniqueFolderName(projectId, name);
      const folder = { id: randomUUID(), projectId, name };
      db.prepare("INSERT INTO work_folders (id, projectId, name) VALUES (?, ?, ?)").run(folder.id, projectId, name);
      changed();
      return folder;
    }),
    renameFolder: ({ id, name }) => queueLayoutChange(() => {
      const folder = db.prepare("SELECT projectId FROM work_folders WHERE id = ?").get(id) as Pick<WorkFolder, "projectId"> | undefined;
      if (!folder) throw new Error("This thread group is no longer available.");
      requireUniqueFolderName(folder.projectId, name, id);
      db.prepare("UPDATE work_folders SET name = ? WHERE id = ?").run(name, id);
      changed();
      return null;
    }),
    removeFolder: ({ id }) => queueLayoutChange(() => {
      db.transaction(() => {
        db.prepare("UPDATE thread_placement SET workFolderId = NULL WHERE workFolderId = ?").run(id);
        db.prepare("DELETE FROM work_folders WHERE id = ?").run(id);
      })();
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
