import type { PluginSidebarThread, PluginSidebarProject } from "@get-bb/plugin-sdk/app";

type Thread = Pick<PluginSidebarThread, "id" | "projectId" | "parentThreadId" | "createdAt" | "isArchived" | "isHidden" | "hasPendingInteraction" | "status" | "queuedWork" | "sectionId">;
type Project = Pick<PluginSidebarProject, "id" | "name">;

export function threadAge(lastMessageAt: number, now: number) {
  const minutes = Math.floor((now - lastMessageAt) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 365)}y`;
}

export function blocked(thread: Pick<Thread, "hasPendingInteraction" | "status" | "queuedWork">) {
  return thread.hasPendingInteraction || thread.status === "error" || thread.queuedWork === "failed";
}

export function agentWorking(status: Thread["status"], backgroundAgents: number) {
  return status === "starting" || status === "active" || backgroundAgents > 0;
}

export type FamilyThread = { id: string; parentThreadId: string | null };

export function indexParents(threads: readonly FamilyThread[]) {
  return new Map(threads.map(t => [t.id, t.parentThreadId]));
}
export function family(thread: FamilyThread, parents?: Map<string, string | null>) {
  const ids = new Set([thread.id]);
  for (let id = thread.parentThreadId; id && parents?.has(id) && !ids.has(id); id = parents.get(id) ?? null) {
    ids.add(id);
  }
  return ids;
}
export function workingFamilies<T extends FamilyThread>(rows: readonly T[], workingIn: (thread: T) => boolean) {
  const working = new Set<string>();
  const parents = indexParents(rows);
  for (const t of rows) {
    if (workingIn(t)) {
      for (const id of family(t, parents)) working.add(id);
    }
  }
  return working;
}

// `projectId` is null when the group sits at the top level.
export type ThreadGroup = { id: string; projectId: string | null; name: string };
// `project` is the list that `position` belongs to: a thread group when the thread is in one, otherwise a project.
export type Placement = { folder: string | null; project: string; parent: string | null; position: number };
export type Placements = Record<string, Placement>;
export type Drop = { kind: "project" | "group" | "before" | "after" | "inside"; id: string };

export function threadGroups(sections: readonly { id: string; name: string }[], homes: Record<string, string>): ThreadGroup[] {
  return sections.map(({ id, name }) => ({ id, name, projectId: homes[id] ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function threadIndex<T extends Thread>(projects: readonly Project[], threads: readonly T[], placements: Placements, threadGroups: readonly ThreadGroup[] = []) {
  const live = threads.filter(t => !t.isArchived && !t.isHidden);
  const byId = new Map(live.map(t => [t.id, t]));
  const projectIds = new Set(projects.map(p => p.id));
  const groups = threadGroups.map(group => group.projectId && !projectIds.has(group.projectId) ? { ...group, projectId: null } : group);
  const groupsById = new Map(groups.map(group => [group.id, group]));
  const roots = new Map<string, T>();
  function rootOf(t: T): T {
    const path = new Set<string>();
    let root = t;
    while (root.parentThreadId && byId.has(root.parentThreadId) && !roots.has(root.id) && !path.has(root.id)) {
      path.add(root.id);
      root = byId.get(root.parentThreadId)!;
    }
    const top = roots.get(root.id) ?? root;
    roots.set(root.id, top);
    for (const id of path) roots.set(id, top);
    return top;
  }
  function group(t: T) {
    return groupsById.get(rootOf(t).sectionId ?? "");
  }
  function folder(t: T): string {
    const filed = group(t);
    if (filed) return filed.projectId ?? filed.id;
    const root = rootOf(t);
    const saved = placements[root.id]?.folder;
    return saved && projectIds.has(saved) ? saved : root.projectId;
  }
  const listOf = (t: T) => group(t)?.id ?? folder(t);
  function position(t: T, parent: string | null) {
    const saved = placements[t.id];
    return saved?.parent === parent && (parent || saved.project === listOf(t)) ? saved.position : -t.createdAt;
  }
  return { live, byId, folder, position, group, groups, listOf, rootOf };
}

export function wouldCycle(id: string, parent: string | null, byId: ReadonlyMap<string, {parentThreadId: string | null}>) {
  const seen = new Set([id]);
  while (parent) {
    if (seen.has(parent)) return true;
    seen.add(parent);
    parent = byId.get(parent)?.parentThreadId ?? null;
  }
  return false;
}

export function snoozedSubtrees(threads: readonly Thread[], snoozes: Record<string, number>, now: number) {
  const hidden = new Set<string>();
  if (!Object.keys(snoozes).length) return hidden;
  const children = new Map<string, string[]>();
  const pending: string[] = [];
  for (const t of threads) {
    if (snoozes[t.id] > now && !blocked(t)) pending.push(t.id);
    if (!t.parentThreadId) continue;
    const siblings = children.get(t.parentThreadId) ?? [];
    siblings.push(t.id);
    children.set(t.parentThreadId, siblings);
  }
  while (pending.length) {
    const id = pending.pop()!;
    if (hidden.has(id)) continue;
    hidden.add(id);
    for (const child of children.get(id) ?? []) pending.push(child);
  }
  return hidden;
}

export function groupProjects<T extends Thread>(projects: readonly Project[], threads: readonly T[],
  pins: string[], snoozes: Record<string, number>, now: number, placements: Placements = {}, threadGroups: readonly ThreadGroup[] = []) {
  const index = threadIndex(projects, threads, placements, threadGroups);
  const foldersByProject = new Map<string, ThreadGroup[]>();
  const containers = projects.map(({ id, name }) => ({ id, name, isGroup: false }));
  for (const folder of index.groups) {
    if (!folder.projectId) { containers.push({ id: folder.id, name: folder.name, isGroup: true }); continue; }
    const items = foldersByProject.get(folder.projectId) ?? [];
    items.push(folder);
    foldersByProject.set(folder.projectId, items);
  }
  const snoozed = snoozedSubtrees(index.live, snoozes, now);
  const visible = new Map<string, T[]>();
  const asleep: T[] = [];
  for (const thread of index.live) {
    if (snoozed.has(thread.id)) {
      if (!thread.parentThreadId || !snoozed.has(thread.parentThreadId)) asleep.push(thread);
      continue;
    }
    const project = index.folder(thread);
    const rows = visible.get(project) ?? [];
    rows.push(thread);
    visible.set(project, rows);
  }
  const rank = new Map(pins.map((id, index) => [id, index]));
  const groups = containers.filter(p => p.isGroup || visible.has(p.id) || rank.has(p.id) || foldersByProject.has(p.id)).map(project => {
    const rows = (visible.get(project.id) ?? []).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    const children = new Map<string, T[]>();
    const ids = new Set(rows.map(t => t.id));
    const roots = [];
    for (const t of rows) {
      if (t.parentThreadId && ids.has(t.parentThreadId)) {
        const siblings = children.get(t.parentThreadId) ?? [];
        siblings.push(t);
        children.set(t.parentThreadId, siblings);
      } else roots.push(t);
    }
    function sortSiblings(items: T[], parent: string | null) {
      items.sort((a, b) => index.position(a, parent) - index.position(b, parent) || a.id.localeCompare(b.id));
    }
    sortSiblings(roots, null);
    for (const [parent, items] of children) sortSiblings(items, parent);
    const folderGroups = (foldersByProject.get(project.id) ?? []).map(folder => ({ ...folder, roots: [] as T[] }));
    const byFolder = new Map(folderGroups.map(folder => [folder.id, folder]));
    const unfiled = roots.filter(root => {
      const group = byFolder.get(index.group(root)?.id ?? "");
      if (!group) return true;
      group.roots.push(root);
      return false;
    });
    return { ...project, rows, roots: unfiled, folderGroups, children, waiting: rows.filter(blocked), pinned: rank.has(project.id) };
  }).sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)
    || Number(b.isGroup) - Number(a.isGroup) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  asleep.sort((a, b) => snoozes[a.id] - snoozes[b.id] || a.id.localeCompare(b.id));
  return { groups, asleep, rootOf: index.rootOf, folder: index.folder, groupFor: index.group, threadGroups: index.groups };
}

type Workspace = Pick<NonNullable<PluginSidebarThread["environment"]>, "id" | "name" | "branchName" | "path" | "isWorktree">;
type WorkspaceRow<T> = { kind: "thread"; thread: T } | { kind: "workspace"; id: string; label: string; members: T[] };

export function workspaceRows<T extends { environment: Workspace | null }>(
  siblings: readonly T[], gitCheckouts: ReadonlySet<string>, parentEnvironmentId?: string | null, projectName?: string,
): WorkspaceRow<T>[] {
  const buckets = new Map<string, T[]>();
  for (const thread of siblings) {
    const id = thread.environment?.id;
    if (!id || id === parentEnvironmentId || !(thread.environment?.isWorktree || gitCheckouts.has(id))) continue;
    const members = buckets.get(id) ?? [];
    members.push(thread);
    buckets.set(id, members);
  }
  const result: WorkspaceRow<T>[] = [];
  for (const thread of siblings) {
    const env = thread.environment;
    const members = env?.id ? buckets.get(env.id) : undefined;
    if (!env?.id || !members || members.length < 2) {
      result.push({ kind: "thread", thread });
    } else if (members[0] === thread) {
      const folder = env.path?.split(/[\\/]+/).filter(Boolean).at(-1);
      const project = projectName?.trim().toLowerCase();
      const label = [env.name, env.branchName, folder].map(value => value?.trim())
        .find(value => value && value.toLowerCase() !== project);
      result.push({ kind: "workspace", id: env.id, members,
        label: label ?? "Shared workspace" });
    }
  }
  return result;
}

export function presets(now = new Date()) {
  const evening = new Date(now);
  evening.setHours(17, 0, 0, 0);
  const tonight = evening > now;
  if (!tonight) evening.setDate(evening.getDate() + 1);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const monday = new Date(tomorrow);
  monday.setDate(monday.getDate() + (8 - monday.getDay()) % 7);
  return [
    { label: "In one hour", at: now.getTime() + 3_600_000 },
    { label: tonight ? "This evening · 17:00" : "Tomorrow evening · 17:00", at: evening.getTime() },
    { label: "Tomorrow morning", at: tomorrow.getTime() },
    { label: "Next Monday", at: monday.getTime() },
  ];
}

export function localDateTime(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function threadsUnder<T extends Pick<Thread, "id">>(roots: T[], children: Map<string, T[]>) {
  const pending = [...roots].reverse();
  const seen = new Set<string>();
  const rows: T[] = [];
  while (pending.length) {
    const row = pending.pop()!;
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
    const nested = children.get(row.id);
    if (nested) pending.push(...[...nested].reverse());
  }
  return rows;
}

export function waitingUnder<T extends Thread>(roots: T[], children: Map<string, T[]>) {
  return threadsUnder(roots, children).filter(blocked);
}

export const projectColors = ["Violet", "Blue", "Teal", "Green", "Rose", "Orange", "Indigo", "Slate"] as const;
export const projectIcons = ["GitBranch", "Code", "Terminal", "Globe", "Cloud", "Folder", "Bot", "Bug", "Layers", "Star", "Home"] as const;
// The v flag matches whole emoji, such as flags and families. TypeScript only allows it in a literal from ES2024.
const emoji = new RegExp("^\\p{RGI_Emoji}$", "v");
export const markPattern = new RegExp("^(?:\\p{L}{2}|\\p{RGI_Emoji})$", "v");
export const isEmoji = (text: string) => emoji.test(text);

// A new emoji replaces what was there, and typing after an emoji replaces the emoji.
export function markText(typed: string, current = "") {
  const parts = Array.from(new Intl.Segmenter().segment(typed.normalize("NFC")), part => part.segment);
  const added = isEmoji(current) ? parts.filter(part => part !== current) : parts;
  if (parts.length && !added.length) return current;
  return added.filter(isEmoji).at(-1) ?? added.slice(0, 2).join("");
}
export type ProjectAppearance = {
  letters?: string;
  color: typeof projectColors[number] | null;
  icon: typeof projectIcons[number] | null;
};

export function projectView<T extends Thread>(
  layout: ReturnType<typeof groupProjects<T>>, tabs: { id: string; projectIds: string[] }[], selected: string,
  personalId?: string, personalThreads: Record<string, string> = {},
) {
  const membership = new Map(tabs.flatMap(tab => tab.projectIds.map(id => [id, tab.id] as const)));
  const active = tabs.some(tab => tab.id === selected) ? selected : "";
  const groupOf = (id: string) => membership.get(id) ?? "work";
  const includes = (id: string) => !active || groupOf(id) === active;
  function threadGroup(t: T) {
    const id = layout.folder(t);
    return id === personalId ? personalThreads[layout.rootOf(t).id] ?? groupOf(id) : groupOf(id);
  }
  const visible = (t: T) => !active || threadGroup(t) === active;
  const attention = new Set(layout.groups.flatMap(p => p.waiting.map(threadGroup)));
  const groups = layout.groups.flatMap(p => {
    if (!active || p.id !== personalId) return includes(p.id) ? [p] : [];
    const rows = p.rows.filter(visible);
    const folderGroups = p.folderGroups.flatMap(folder => {
      const roots = folder.roots.filter(visible);
      return roots.length || (!folder.roots.length && includes(p.id)) ? [{ ...folder, roots }] : [];
    });
    if (!rows.length && !folderGroups.length && !p.pinned) return [];
    return [{ ...p, rows, folderGroups, roots: p.roots.filter(visible), waiting: p.waiting.filter(visible) }];
  });
  return {
    active, includes, attention, groups, groupOf, threadGroup,
    reveal: (t: T) => active && threadGroup(t),
  };
}
