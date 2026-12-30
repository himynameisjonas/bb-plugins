import * as Popover from "@radix-ui/react-popover";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import {
  definePluginApp, experimental_THREAD_ACTION_GROUPS, experimental_Icon as Icon, experimental_ThreadActionsContextMenu as ThreadMenu,
  experimental_useThreadActions as useThreadActions, experimental_ThreadStatusGlyph as StatusGlyph, experimental_useSidebarThreads as useThreads,
  useBbNavigate, useSdk, useSettings, useSidebarThreadShortcut, useRealtime, useRealtimeConnectionState, useRpc, type PluginSidebarThread, type PluginThreadListProps, type PluginThreadActionTarget, type PluginThreadActionsInlineItem,
} from "@get-bb/plugin-sdk/app";
import type { z } from "zod";
import type { contract } from "./server";
import { experimental_useRpcKeyedQuery as useKeyedQuery } from "@get-bb/plugin-sdk/app";
import { messageTimesContract } from "./message-times";
import { isEmoji, markPattern, markText, projectColors, projectIcons, type ProjectAppearance, agentWorking, blocked, waitingUnder, groupProjects, localDateTime, presets, threadAge, threadsUnder, workingFamilies, workspaceRows, wouldCycle, type Drop, projectView, threadGroups, type ThreadGroup } from "./model";
import { usePortalScopeProps } from "./lib/portal-scope";

const focusRing = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
const smallButton = "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground active:bg-state-active disabled:opacity-40 pointer-coarse:size-10 max-md:size-10 " + focusRing;
const rowActions = "flex w-0 shrink-0 items-center gap-0.5 overflow-hidden opacity-0 pointer-events-none group-has-[:focus-visible]/ps-row:w-auto group-has-[:focus-visible]/ps-row:opacity-100 group-has-[:focus-visible]/ps-row:pointer-events-auto group-hover/ps-row:w-auto group-hover/ps-row:opacity-100 group-hover/ps-row:pointer-events-auto focus-within:w-auto focus-within:opacity-100 focus-within:pointer-events-auto has-[[data-state=open]]:w-auto has-[[data-state=open]]:opacity-100 has-[[data-state=open]]:pointer-events-auto";
type WorkspaceSource = { projectId: string; environmentId: string; groupId?: string };
type DraggedItem = { kind: "thread"; id: string } | { kind: "workspace"; source: WorkspaceSource } | { kind: "group"; group: ThreadGroup };
const topLevel = "top-level";
type Choice = { label: string; run: () => void; disabled?: boolean; choices?: Choice[] };

const menuContent = "z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-36 max-w-72 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md";
const menuItem = "cursor-default break-words rounded px-2 py-1.5 text-xs pointer-coarse:flex max-md:flex pointer-coarse:min-h-10 max-md:min-h-10 pointer-coarse:items-center max-md:items-center outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40";

function Options({ label, icon, choices }: { label: string; icon: string; choices: Choice[] }) {
  const scope = usePortalScopeProps();
  return <Menu.Root>
    <Menu.Trigger type="button" aria-label={label} title={label} className={smallButton}>
      <Icon name={icon} className="size-3.5" />
    </Menu.Trigger>
    <Menu.Portal><Menu.Content {...scope} side="bottom" align="end" sideOffset={3}
      className={menuContent}>
      {choices.map(c => c.choices ? <Menu.Sub key={c.label}>
        <Menu.SubTrigger className={menuItem}>{c.label} <Icon name="ChevronRight" className="float-right ml-2 size-3.5" /></Menu.SubTrigger>
        <Menu.Portal><Menu.SubContent {...scope} collisionPadding={8} className={menuContent}>
          {c.choices.map((item, i) => <Menu.Item key={i} onSelect={item.run} className={menuItem}>{item.label}</Menu.Item>)}
        </Menu.SubContent></Menu.Portal>
      </Menu.Sub> : <Menu.Item key={c.label} disabled={c.disabled} onSelect={c.run} className={menuItem}>{c.label}</Menu.Item>)}
    </Menu.Content></Menu.Portal>
  </Menu.Root>;
}

function Branch({ depth, children }: { depth: number; children: ReactNode }) {
  return <div className="relative">
    {depth <= 4 && <span aria-hidden className="pointer-events-none absolute inset-y-0 border-l border-border" style={{ left: 12 + depth * 12 }} />}
    {children}
  </div>;
}

const automatic: ProjectAppearance = { color: null, icon: null };
const palette: Record<typeof projectColors[number], string> = {
  Violet: "#9161dc", Blue: "#467ed7", Teal: "#169890", Green: "#549751",
  Rose: "#d45381", Orange: "#d87833", Indigo: "#6065ca", Slate: "#75849a",
};

function initial(name: string) {
  return Array.from(name.trim())[0]?.toUpperCase();
}

function ProjectMark({ name, appearance = automatic, small, group }: { name: string; appearance?: ProjectAppearance; small?: boolean; group?: boolean }) {
  const icon = appearance.icon ?? (group ? "GridView" : null);
  const hue = Array.from(name).reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 0);
  const color = appearance.color ? palette[appearance.color] : "hsl(" + hue + " 64% 52%)";
  return <span aria-hidden className={"flex shrink-0 items-center justify-center font-semibold " + (small ? "size-4 rounded text-[9px]" : "size-5 rounded-md text-[11px]")}
    style={{ backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)`,
      color: `color-mix(in srgb, ${color} 40%, var(--foreground))` }}>
    {appearance.letters && markPattern.test(appearance.letters) ? <span className={"leading-none " + (isEmoji(appearance.letters)
      ? small ? "text-[11px]" : "text-[13px]" : small ? "text-[8px] tracking-tight" : "text-[9px] tracking-tight")}>{appearance.letters}</span>
      : icon ? <Icon name={icon} className={small ? "size-3" : "size-3.5"} /> : initial(name)}
  </span>;
}

function AppearancePicker({ name, group, value = automatic, save, close }: {
  name: string; group?: boolean; value?: ProjectAppearance; save: (next: ProjectAppearance, name: string) => Promise<void>; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = group ? "Thread group appearance" : "Project appearance";
  const [draft, setDraft] = useState(value);
  const [draftName, setDraftName] = useState(name);
  const invalidLetters = !!draft.letters && !markPattern.test(draft.letters);
  const invalid = invalidLetters || !draftName.trim();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const frame = requestAnimationFrame(() => dialog.current?.showModal());
    return () => cancelAnimationFrame(frame);
  }, []);
  async function submit() {
    if (invalid || saving) return;
    setSaving(true);
    setError("");
    try {
      await save(draft, draftName.trim());
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save appearance");
      setSaving(false);
    }
  }
  const option = "flex min-h-9 items-center justify-center rounded-md hover:bg-accent aria-pressed:bg-state-active aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary " + focusRing;
  return <dialog ref={dialog} aria-label={title} onCancel={e => saving ? e.preventDefault() : close()}
    className="fixed inset-0 m-auto max-h-[90dvh] w-80 max-w-[94vw] overflow-y-auto rounded-xl bg-popover p-4 text-popover-foreground shadow-lg backdrop:bg-black/40">
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="my-3 flex items-center gap-2 rounded-md bg-sidebar-accent px-2 py-2 text-sm font-medium">
        <ProjectMark name={name} appearance={draft} group={group} />
        {group ? <input type="text" value={draftName} aria-label="Thread group name" placeholder="Thread group name" maxLength={100}
          required readOnly={saving} autoComplete="off" onChange={e => setDraftName(e.target.value)}
          className={"min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1.5 text-sm " + focusRing} />
          : <span className="truncate" title={name}>{name}</span>}
      </div>
      <fieldset disabled={saving}>
        <legend className="mb-1 text-xs font-medium text-muted-foreground">Color</legend>
        <div className="grid grid-cols-9 gap-0.5">
          {[null, ...projectColors].map(color => <button key={color ?? "auto"} type="button" className={option}
            title={color ?? "Automatic color"} aria-label={color ?? "Automatic color"} aria-pressed={draft.color === color}
            onClick={() => setDraft({ ...draft, color })}>
            {color ? <span className="size-4 rounded-full" style={{ backgroundColor: palette[color] }} />
              : <span className="text-xs">Auto</span>}
          </button>)}
        </div>
      </fieldset>
      <fieldset className="mt-3" disabled={saving}>
        <legend className="mb-1 text-xs font-medium text-muted-foreground">Icon</legend>
        <div className="grid grid-cols-6 gap-1">
          {[null, ...projectIcons].map(icon => {
            const label = icon === "GitBranch" ? "Git branch" : icon ?? (group ? "Group icon" : "Project initial");
            return <button key={label} type="button" title={label} aria-label={label} aria-pressed={!draft.letters && draft.icon === icon}
              className={option} onClick={() => setDraft({ color: draft.color, icon })}>
              {icon ? <Icon name={icon} className="size-4" /> : group ? <Icon name="GridView" className="size-4" /> : initial(name)}
            </button>;
          })}
        </div>
        <label className="mt-2 flex items-center justify-between gap-2 text-xs font-medium">
          Two letters or an emoji
          <input type="text" value={draft.letters ?? ""} placeholder="AB 🚀" autoComplete="off" spellCheck={false}
            aria-invalid={invalidLetters} aria-describedby="letters-help"
            className={"w-16 rounded-md border border-input bg-background px-2 py-1.5 text-center text-sm " + focusRing}
            onChange={e => {
              const letters = markText(e.target.value, draft.letters);
              setDraft({ color: draft.color, icon: null, letters: letters || undefined });
            }} />
        </label>
        <p id="letters-help" className={"mt-1 text-xs text-muted-foreground" + (invalidLetters ? "" : " pointer-coarse:hidden")}>
          {invalidLetters ? "Enter two letters or one emoji, or clear the field." : "On a Mac, press Control-Command-Space in the field to pick an emoji."}
        </p>
      </fieldset>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 text-xs">
        <button type="button" disabled={saving} onClick={() => setDraft(automatic)}
          className={"mr-auto py-2 text-muted-foreground hover:text-foreground " + focusRing}>Reset to automatic</button>
        <button type="button" disabled={saving} onClick={close} className={"rounded-md px-2 py-2 hover:bg-accent " + focusRing}>Cancel</button>
        <button type="submit" disabled={saving || invalid} className={"rounded-md bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50 " + focusRing}>Save</button>
      </div>
    </form>
  </dialog>;
}

const warning = "inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-1 text-xs font-medium text-warning-text hover:bg-amber-500/25 " + focusRing;

function GroupStatus({ rows }: { rows: PluginSidebarThread[] }) {
  const running = rows.some(t => agentWorking(t.status, t.activity.backgroundAgents));
  const unread = rows.some(t => t.isUnread);
  if (!running && !unread) return null;
  return <span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
    {running && <>
      <span className="sr-only">Contains running threads.</span>
      <span aria-hidden="true" title="Contains running threads"
        className="size-3 animate-spin rounded-full border-2 border-teal-600 border-t-transparent motion-reduce:animate-none" />
    </>}
    {unread && <>
      <span className="sr-only">Contains unread threads.</span>
      <span aria-hidden="true" title="Contains unread threads" className="size-2 rounded-full bg-primary" />
    </>}
  </span>;
}

function AttentionBadge({ rows, jump }: { rows: PluginSidebarThread[]; jump: (t: PluginSidebarThread) => void }) {
  if (!rows.length) return null;
  const label = rows.length + (rows.length === 1 ? " thread needs you" : " threads need you");
  return <button type="button" className={warning} title={label} aria-label={label} onClick={() => jump(rows[0])}>
    <Icon name="CircleAlert" className="size-3.5" />{rows.length}
  </button>;
}

function ThreadPicker({ waiting, rows, project, jump, next, now }: {
  waiting: boolean; rows: PluginSidebarThread[]; project: (t: PluginSidebarThread) => string;
  jump: (t: PluginSidebarThread) => void; next: () => void; now: number;
}) {
  const scope = usePortalScopeProps();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matches = open ? rows.filter(t => !q || (t.displayTitle + " " + project(t)).toLowerCase().includes(q)) : [];
  function select(t: PluginSidebarThread) { setOpen(false); jump(t); }
  return <Popover.Root open={open} onOpenChange={value => { setOpen(value); setQuery(""); }}>
    <Popover.Trigger type="button" className={waiting ? warning : smallButton}
      aria-label={waiting ? rows.length + (rows.length === 1 ? " thread needing you" : " threads needing you") : "Find thread"} title={waiting ? "Threads needing you" : "Find thread"}>
      {waiting ? <><Icon name="CircleAlert" className="size-3.5" />{rows.length} {rows.length === 1 ? "needs" : "need"} you
        <Icon name={open ? "ChevronDown" : "ChevronRight"} className="size-3" /></> : <Icon name="Search" className="size-4" />}
    </Popover.Trigger>
    <Popover.Portal><Popover.Content {...scope} side="bottom" align="end" sideOffset={6} collisionPadding={8}
      aria-label={waiting ? "Threads needing you" : "Find thread"}
      className="z-50 flex w-72 flex-col rounded-lg bg-popover p-1.5 text-popover-foreground shadow-lg"
      style={{ maxWidth: "calc(100vw - 16px)", maxHeight: "min(45dvh, 22rem, var(--radix-popover-content-available-height))" }}>
      {!waiting && <input aria-label="Find thread" placeholder="Find thread or project" value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && matches[0]) select(matches[0]); }}
        className={"mb-1 rounded-md border border-input bg-background px-2 py-1.5 text-sm " + focusRing} />}
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        {matches.map(t => <button type="button" key={t.id} title={t.displayTitle} onClick={() => select(t)}
          className={"flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent " + focusRing}>
          <span className="min-w-0 flex-1 truncate text-sm">{t.displayTitle}
            <span className="block truncate text-xs text-muted-foreground">{project(t)}</span></span>
          {waiting && <ThreadAge threadId={t.id} now={now} />}
        </button>)}
        {!matches.length && <p className="p-2 text-xs text-muted-foreground">No matching threads</p>}
      </div>
      {waiting && <button type="button" aria-keyshortcuts="Alt+Shift+J" onClick={() => { setOpen(false); next(); }}
        className={"flex min-h-8 items-center justify-between rounded-md px-2 text-xs text-warning-text hover:bg-state-hover " + focusRing}>
        Next thread needing you <kbd>Alt+Shift+J</kbd>
      </button>}
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}

function NameEditor({ name, label, title, maxLength, onSave, onDone }: {
  name: string; label: string; title: string; maxLength?: number;
  onSave: (name: string) => Promise<unknown>; onDone: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); });
    return () => cancelAnimationFrame(frame);
  }, []);
  async function save() {
    const trimmed = draft.trim();
    if (!trimmed || saving) return;
    if (trimmed === name) { onDone(); return; }
    setSaving(true);
    try {
      await onSave(trimmed);
      onDone();
    } catch (cause) {
      setSaving(false);
      toast.error(cause instanceof Error ? cause.message : "Could not save name");
    }
  }
  return <form className="flex min-w-0 flex-1 items-center gap-1" aria-label={title}
    onSubmit={e => { e.preventDefault(); void save(); }}
    onKeyDown={e => {
      if (e.key === "Escape" && !saving && !e.nativeEvent.isComposing) { e.stopPropagation(); onDone(); }
    }}>
    <input ref={input} value={draft} onChange={e => setDraft(e.target.value)} aria-label={label} placeholder={label} maxLength={maxLength}
      readOnly={saving} className="min-w-0 flex-1 rounded border border-input bg-background px-1.5 py-1 text-xs" />
    <button type="submit" aria-label={"Save " + label.toLowerCase()} title="Save" disabled={saving || !draft.trim()}
      className={smallButton + " disabled:opacity-40"}><Icon name="Check" className="size-3.5" /></button>
    <button type="button" aria-label={"Cancel " + title.toLowerCase()} title="Cancel" disabled={saving}
      className={smallButton} onClick={onDone}><Icon name="X" className="size-3.5" /></button>
  </form>;
}

const archiveKeys = ["bb--core/archive"] as const;

function threadActionTarget(t: PluginSidebarThread): PluginThreadActionTarget {
  return { ...t, environment: t.environment?.id ? { id: t.environment.id, path: t.environment.path } : null };
}

function ArchiveButton({ thread, title }: { thread: PluginThreadActionTarget; title: string }) {
  const [entry] = useThreadActions(thread, { keys: archiveKeys });
  if (!entry) return null;
  const { action } = entry;
  return <button type="button" aria-label={action.label + " " + title} title={action.label}
    disabled={action.disabled} className={smallButton}
    onClick={() => void action.run()}>
    <Icon name={action.icon} className="size-3.5" />
  </button>;
}

const ageVisibility = "hidden group-hover/project:block group-hover/ps-row:block group-has-[:focus-visible]/ps-row:block";

function ThreadAge({ threadId, now }: { threadId: string; now: number }) {
  const { data } = useKeyedQuery({ contract: messageTimesContract, method: "lastMessageTimes", keys: [threadId] });
  const timestamp = data?.[threadId];
  if (timestamp == null) return null;
  const date = new Date(timestamp);
  const label = "Last message " + date.toLocaleString();
  return <time dateTime={date.toISOString()} title={label} aria-label={label}
    className="ml-1 shrink-0 text-right text-[11px] font-normal leading-none tabular-nums text-muted-foreground">
    {threadAge(timestamp, now)}
  </time>;
}

function ArchivedThreads({ now }: { now: number }) {
  const { threads, projects, status } = useThreads({ experimental_lifecycles: ["archived"] });
  const { values } = useSettings();
  const limit = Number(values?.recentArchiveLimit ?? 10);
  const recent = threads.filter(t => t.archivedAt !== null && !t.isHidden)
    .sort((a, b) => b.archivedAt! - a.archivedAt! || b.id.localeCompare(a.id)).slice(0, limit);
  if (status !== "ready" || !recent.length) {
    const message = status === "loading" ? "Loading archived threads…" : status === "error"
      ? "Couldn’t load archived threads." : "No archived threads.";
    return <p role="status" className="px-2 py-2 text-xs text-muted-foreground">{message}</p>;
  }
  const names = new Map(projects.map(p => [p.id, p.name]));
  return <ul aria-label="Recently archived threads" className="max-h-48 overflow-y-auto overscroll-contain">
    {recent.map(t => <li key={t.id} className="group/ps-row flex items-center gap-2 rounded-md px-2 py-1 hover:bg-sidebar-accent">
      <div className="min-w-0 flex-1">
        <div title={t.displayTitle} className="truncate text-sm">{t.displayTitle}</div>
        <div className="truncate text-xs text-muted-foreground">{[names.get(t.projectId),
          new Date(t.archivedAt!).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })].filter(Boolean).join(" · ")}</div>
      </div>
      <ArchiveButton thread={threadActionTarget(t)} title={t.displayTitle} />
      <span className={ageVisibility}><ThreadAge threadId={t.id} now={now} /></span>
    </li>)}
  </ul>;
}

type Layout = z.infer<typeof contract.layout.output>;
function useLayout() {
  const rpc = useRpc<typeof contract>();
  const [layout, setLayout] = useState<Layout | null>(null);
  const [error, setError] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const token = ++sequence.current;
    try {
      const data = await rpc.call("layout");
      if (sequence.current === token) { setLayout(data); setError(false); }
    } catch { if (sequence.current === token) setError(true); }
  }, [rpc]);
  const connection = useRealtimeConnectionState();
  useRealtime("layout-changed", refresh);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { sequence.current++; window.removeEventListener("focus", refresh); };
  }, [refresh, connection]);
  useEffect(() => {
    const times = Object.values(layout?.snoozes ?? {});
    if (!times.length) return;
    const timer = setTimeout(refresh, Math.min(2_147_000_000, Math.max(0, Math.min(...times) - Date.now() + 10)));
    return () => clearTimeout(timer);
  }, [layout, refresh]);
  async function write(operation: Promise<unknown>, done?: () => void) {
    try { await operation; await refresh(); done?.(); }
    catch (cause) { toast.error(cause instanceof Error ? cause.message : "Could not save sidebar change"); }
  }
  return { layout, rpc, write, refresh, error };
}

const customSnooze = "Choose date and time…";

function SnoozePicker({ title, close, submit }: { title: string; close: () => void; submit: (until: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(() => localDateTime(new Date(Date.now() + 3_600_000)));
  const [error, setError] = useState("");
  useEffect(() => {
    const frame = requestAnimationFrame(() => dialog.current?.showModal());
    return () => cancelAnimationFrame(frame);
  }, []);
  return <dialog ref={dialog} aria-label={"Snooze " + title} onCancel={close}
    className="fixed inset-0 m-auto w-80 max-w-[90vw] rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-lg backdrop:bg-black/40">
    <form onSubmit={e => {
      e.preventDefault();
      const when = new Date(value);
      if (!(when.getTime() > Date.now()) || localDateTime(when) !== value) {
        setError("Choose a future date and time in your local time zone.");
        return;
      }
      submit(when.getTime());
      close();
    }}>
      <h2 className="text-sm font-semibold">Snooze until</h2>
      <p className="mb-3 truncate text-xs text-muted-foreground" title={title}>{title}</p>
      <label className="block text-xs font-medium">Local date and time
        <input autoFocus required type="datetime-local" min={localDateTime(new Date())} value={value}
          onChange={e => { setValue(e.target.value); setError(""); }}
          className={"mt-1 w-full rounded-md border border-input bg-background px-2 py-2 text-sm " + focusRing} />
      </label>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={close} className={"rounded-md px-3 py-1.5 text-sm hover:bg-accent " + focusRing}>Cancel</button>
        <button type="submit" className={"rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground " + focusRing}>Snooze</button>
      </div>
    </form>
  </dialog>;
}

function ThreadRow({ thread: t, active, depth, disclosure, attention, projectName, origin, until, snooze, wake, moves, working, indicator, now, filing }: {
  thread: PluginSidebarThread; active: boolean; depth: number; disclosure: ReactNode; attention?: ReactNode; now: number;
  projectName?: string; origin?: { name: string; appearance?: ProjectAppearance }; until?: number; moves: Choice[]; working: boolean; indicator?: Drop["kind"];
  filing?: { groups: ThreadGroup[]; currentId?: string; move: (groupId: string | null) => void };
  snooze: (id: string, until: number) => void; wake: (id: string, until: number) => void;
}) {
  const shortcut = useSidebarThreadShortcut(t.id);
  const [picking, setPicking] = useState(false);
  const date = until ? new Date(until).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }) : null;
  const target = threadActionTarget(t);
  const inline: PluginThreadActionsInlineItem[] = moves.map(choice => ({
    key: choice.label, group: experimental_THREAD_ACTION_GROUPS.organize,
    action: { label: choice.label, icon: choice.label === "Move up" ? "ArrowUp" : choice.label === "Move down" ? "ArrowDown" : "LayoutList", run: choice.run, disabled: choice.disabled },
  }));
  if (filing) {
    const items = filing.groups.filter(group => group.id !== filing.currentId)
      .map(group => ({ id: group.id, label: group.name }));
    if (filing.currentId) items.push({ id: "unfiled", label: "Remove from group" });
    if (items.length) inline.push({
      key: "file-thread", group: experimental_THREAD_ACTION_GROUPS.organize,
      action: { label: "Move to group", icon: "GridView", choices: { items },
        run: ({ value }) => { if (value) filing.move(value === "unfiled" ? null : value); } },
    });
  }
  const canSnooze = !until && !blocked(t) && !working;
  const labels = canSnooze ? [...presets().map(p => p.label), customSnooze] : [];
  function snoozeAt(label: string) {
    if (label === customSnooze) { setPicking(true); return; }
    const choice = presets().find(p => p.label === label);
    if (choice) snooze(t.id, choice.at);
    else toast.error("That snooze time has passed. Choose another time.");
  }
  if (canSnooze) inline.push({
    key: "snooze", group: experimental_THREAD_ACTION_GROUPS.state,
    action: { label: "Snooze", icon: "Clock", choices: { items: labels.map(label => ({ id: label, label })) },
      run: ({ value }) => { if (value) snoozeAt(value); } },
  });
  const indent = 34 + Math.min(depth, 4) * 12;
  return <><ThreadMenu key={t.id} thread={target} inline={inline}>
    <div data-project-controls="" data-thread-drop={until ? undefined : t.id}
      className={"group/ps-row relative flex min-h-8 items-center rounded-md pr-1.5 pointer-coarse:min-h-11 max-md:min-h-11 " +
        (indicator === "inside" ? "ring-1 ring-inset ring-ring bg-sidebar-accent" :
          active ? "bg-primary/10 text-primary font-medium" : "text-sidebar-foreground hover:bg-sidebar-accent")}
      style={{ paddingLeft: indent }}>
      {(indicator === "before" || indicator === "after") && <span aria-hidden="true"
        className={"pointer-events-none absolute inset-x-1 z-10 h-0.5 bg-foreground " + (indicator === "before" ? "top-0" : "bottom-0")} />}
      {disclosure && <span className="absolute inset-y-0 flex items-center" style={{ left: indent - 20 }}>{disclosure}</span>}
      {origin && <span title={origin.name} className="mr-1.5"><ProjectMark small {...origin} /></span>}
      <a href={t.href} draggable={!until} data-project-thread={t.id} data-sidebar-thread-id={t.id} data-sidebar-thread-shortcut-target=""
        aria-keyshortcuts={shortcut?.ariaKeyshortcuts} aria-current={active ? "page" : undefined} title={t.displayTitle}
        className={"min-w-0 flex-1 self-stretch content-center truncate rounded-sm py-1 text-sm pointer-coarse:text-base max-md:text-base " + focusRing + (t.isUnread ? " font-semibold" : "")}>
        {t.isUnread && <span className="sr-only">Unread, </span>}
        {t.displayTitle}
        {origin && <span className="sr-only"> in {origin.name}</span>}
        {date && <span className="block truncate text-xs font-normal text-muted-foreground">{projectName} · {date}</span>}
      </a>
      {shortcut ? <kbd aria-hidden="true" className="pointer-events-none shrink-0 rounded-sm bg-state-hover px-1.5 py-1 text-xs leading-none tabular-nums text-muted-foreground">{shortcut.label}</kbd> : until ? <button type="button" className={"shrink-0 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground pointer-coarse:min-h-10 max-md:min-h-10 " + focusRing}
        onClick={() => wake(t.id, until)}>Wake now</button>
      : <>
        <div className={rowActions + " pointer-coarse:hidden"}>
          {canSnooze && <Options label={"Snooze " + t.displayTitle} icon="Clock"
            choices={labels.map(label => ({ label, run: () => snoozeAt(label) }))} />}
          <ArchiveButton thread={target} title={t.displayTitle} />
        </div>
        {attention}
        {blocked(t) ? <span className="ml-1 shrink-0 text-warning-text" role="img" aria-label="Needs you" title={t.indicatorLabel ?? "Needs you"}>
          <Icon name="CircleAlert" className="size-3.5" />
        </span> : agentWorking(t.status, t.activity.backgroundAgents) ?
          <span role="img" aria-label="Running" title="Running" className="ml-1 size-3 shrink-0 animate-spin rounded-full border-2 border-teal-600 border-t-transparent motion-reduce:animate-none" />
        : t.indicator !== "none" && t.indicator !== "unread-success" && <span title={t.indicatorLabel ?? undefined} className="ml-1 inline-flex size-4 shrink-0 items-center justify-center">
          <StatusGlyph indicator={t.indicator} size="compact" />
        </span>}
      </>}
      {!shortcut && <span className={ageVisibility}><ThreadAge threadId={t.id} now={now} /></span>}
      {t.isUnread && <span aria-hidden="true" title="Unread" className="mx-1 size-2 shrink-0 rounded-full bg-primary" />}
    </div>
  </ThreadMenu>
    {picking && <SnoozePicker title={t.displayTitle} close={() => setPicking(false)} submit={until => snooze(t.id, until)} />}
  </>;
}

function useSharedGitCheckouts(threads: readonly PluginSidebarThread[]) {
  const sdk = useSdk();
  const [gitIds, setGitIds] = useState<ReadonlySet<string>>(new Set());
  const candidates = useMemo(() => {
    const seen = new Set<string>();
    const shared = new Set<string>();
    for (const t of threads) {
      const env = t.environment;
      if (t.isArchived || t.isHidden || !env?.id || env.isWorktree) continue;
      if (seen.has(env.id)) shared.add(env.id);
      seen.add(env.id);
    }
    return JSON.stringify([...shared].sort());
  }, [threads]);
  useEffect(() => {
    const ids: string[] = JSON.parse(candidates);
    let request: AbortController | undefined;
    async function refresh() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const results = await Promise.allSettled(ids.map(environmentId =>
        sdk.environments.get({ environmentId, signal: controller.signal })));
      if (controller.signal.aborted) return;
      const confirmed = new Set<string>();
      for (const result of results) {
        if (result.status === "fulfilled" && result.value.isGitRepo) confirmed.add(result.value.id);
      }
      setGitIds(confirmed);
    }
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { request?.abort(); window.removeEventListener("focus", refresh); };
  }, [sdk, candidates]);
  return gitIds;
}

function groupKey(id: string) {
  return JSON.stringify(["thread-group", id]);
}

function workspaceKey(project: string, parent: string | null, environment: string, groupId?: string) {
  return JSON.stringify(groupId ? ["workspace", project, parent, environment, groupId]
    : ["workspace", project, parent, environment]);
}

type GroupId = Layout["projectGroups"][number]["id"];

function ProjectTabs({ tabs, active, attention, select, dragged, assign }: {
  tabs: Layout["projectGroups"]; active: string; attention: Set<string>;
  select: (id: string) => void; dragged: string | null; assign: (project: string, group: GroupId) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const choices = [{ id: "" as const, name: "All" }, ...tabs];
  return <div role="group" aria-label="Project groups" className="mx-3 my-2 flex shrink-0 rounded-lg bg-muted p-0.5">
    {choices.map(tab => {
      const alert = tab.id && attention.has(tab.id);
      const label = tab.name + (alert ? " (needs you)" : "");
      return <button key={tab.id} type="button" aria-pressed={active === tab.id} aria-label={label} title={label}
        onClick={() => select(tab.id)}
        onDragOver={e => {
          if (!dragged || !tab.id) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          setOver(tab.id);
        }}
        onDragLeave={() => setOver(null)}
        onDrop={e => {
          setOver(null);
          if (!dragged || !tab.id) return;
          e.preventDefault();
          e.stopPropagation();
          assign(dragged, tab.id);
        }}
        className={"flex min-h-7 min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1 text-xs font-medium pointer-coarse:min-h-10 max-md:min-h-10 " +
          (active === tab.id ? "bg-background text-foreground shadow-sm " : "text-muted-foreground hover:text-foreground ") +
          (dragged && over === tab.id ? "ring-1 ring-inset ring-ring " : "") + focusRing}>
        <span className="truncate">{tab.name}</span>
        {alert && <Icon name="CircleAlert" className="size-3 shrink-0 text-warning-text" />}
      </button>;
    })}
  </div>;
}

function Sidebar({ activeThreadId, onNavigate }: PluginThreadListProps) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", tick); };
  }, []);
  const { threads, projects, sections, status } = useThreads();
  const gitCheckouts = useSharedGitCheckouts(threads);
  const working = useMemo(() => workingFamilies(threads.filter(t => !t.isArchived && !t.isHidden),
    t => agentWorking(t.status, t.activity.backgroundAgents)), [threads]);
  const { layout, rpc, write, refresh, error } = useLayout();
  const nav = useBbNavigate();
  const sdk = useSdk();
  const sidebar = useRef<HTMLDivElement>(null);
  const [pendingJump, setPendingJump] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; side: "before" | "after" } | null>(null);
  const [moving, setMoving] = useState<DraggedItem | null>(null);
  const movingThread = moving?.kind === "thread" ? moving.id : null;
  const [threadDrop, setThreadDrop] = useState<Drop | null>(null);
  function endDrag() { setDragged(null); setDropTarget(null); setMoving(null); setThreadDrop(null); }
  const [appearanceItem, setAppearanceItem] = useState<{ id: string; name: string; group: boolean } | null>(null);
  const [editingProject, setEditingProject] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<{ projectId: string | null; group?: ThreadGroup } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [folded, setFolded] = useState<Set<string>>(() => {
    try {
      const value = JSON.parse(localStorage.getItem("project-sidebar.collapsed") ?? "[]");
      return new Set(Array.isArray(value) ? value.filter(k => typeof k === "string") : []);
    } catch { return new Set(); }
  });
  function updateFold(fn: (next: Set<string>) => void) {
    setFolded(old => { const next = new Set(old); fn(next); return next; });
  }
  useEffect(() => {
    try { localStorage.setItem("project-sidebar.collapsed", JSON.stringify([...folded])); } catch { /* Storage can be disabled. */ }
  }, [folded]);
  const toggle = (id: string) => updateFold(next => { if (next.has(id)) next.delete(id); else next.add(id); });
  const grouped = useMemo(() => groupProjects(projects, threads, layout?.pins ?? [],
    layout?.snoozes ?? {}, Date.now(), layout?.placements,
    threadGroups(sections, layout?.groupHomes ?? {})), [projects, threads, sections, layout]);
  const byId = useMemo(() => new Map(threads.map(t => [t.id, t])), [threads]);
  const names = useMemo(() => new Map(projects.map(p => [p.id, p.name])), [projects]);
  const [selected, select] = useState(() => {
    try { return localStorage.getItem("project-sidebar.group") ?? ""; } catch { return ""; }
  });
  const { groups: allGroups, asleep, folder, groupFor, rootOf, threadGroups: allThreadGroups } = grouped;
  const personalId = projects.find(p => p.isPersonal)?.id;
  const view = useMemo(() => projectView(grouped, layout?.projectGroups ?? [], selected, personalId, layout?.personalThreads),
    [grouped, layout, selected, personalId]);
  const movingRow = movingThread ? byId.get(movingThread) : undefined;
  const draggedPersonal = movingRow && folder(movingRow) === personalId && rootOf(movingRow) === movingRow ? movingRow.id : null;
  function assignPersonalThread(threadId: string, groupId: GroupId) {
    setMoving(null);
    setThreadDrop(null);
    void write(rpc.call("assignPersonalThread", { threadId, groupId }));
  }
  const groups = view.groups;
  useEffect(() => {
    try { localStorage.setItem("project-sidebar.group", selected); } catch { /* Storage can be disabled. */ }
  }, [selected]);
  function assign(projectId: string, groupId: GroupId) {
    endDrag();
    void write(rpc.call("assignProject", { projectId, groupId }));
  }
  const visibleThreads = allGroups.flatMap(group => group.rows);
  const projectName = (t: PluginSidebarThread) => groupFor(t)?.name ?? names.get(folder(t)) ?? "";
  const waiting = allGroups.flatMap(group => group.waiting);
  function jump(thread: PluginSidebarThread) {
    select(view.reveal(thread));
    updateFold(next => {
      const project = folder(thread);
      next.delete(project);
      const groupId = groupFor(thread)?.id;
      if (groupId) next.delete(groupKey(groupId));
      const seen = new Set<string>();
      let row: PluginSidebarThread | undefined = thread;
      while (row && !seen.has(row.id)) {
        seen.add(row.id);
        const env = row.environment?.id;
        if (env) {
          next.delete(workspaceKey(project, row.parentThreadId, env));
          next.delete(workspaceKey(project, null, env, groupId));
        }
        if (row.parentThreadId) next.delete(row.parentThreadId);
        row = row.parentThreadId ? byId.get(row.parentThreadId) : undefined;
      }
    });
    setPendingJump(thread.id);
  }
  useEffect(() => {
    if (!pendingJump) return;
    const link = sidebar.current?.querySelector<HTMLAnchorElement>(`[data-project-thread="${CSS.escape(pendingJump)}"]`);
    link?.scrollIntoView({ block: "nearest" });
    link?.click();
    setPendingJump(null);
  }, [pendingJump]);
  function nextWaiting() {
    if (waiting.length) jump(waiting[(waiting.findIndex(t => t.id === activeThreadId) + 1) % waiting.length]);
  }
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey || event.code !== "KeyJ" || !waiting.length) return;
      event.preventDefault();
      nextWaiting();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  function wake(id: string, until: number) { void write(rpc.call("wake", { id, until })); }
  function snooze(id: string, until: number) {
    void write(rpc.call("snooze", { id, until }), () => toast("Thread snoozed", {
      action: { label: "Undo", onClick: () => wake(id, until) },
    }));
  }
  function foldButton(id: string, label: string) {
    return <button type="button" className={"flex h-full w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground " + focusRing} aria-expanded={!folded.has(id)}
      aria-label={label} onClick={() => toggle(id)}><Icon name={folded.has(id) ? "ChevronRight" : "ChevronDown"} className="size-3" /></button>;
  }
  function openGroup(next: Set<string>, group: ThreadGroup) {
    next.delete(group.projectId ?? group.id);
    next.delete(groupKey(group.id));
  }
  function placeGroup(group: ThreadGroup, projectId: string | null) {
    void write(rpc.call("placeGroup", { groupId: group.id, projectId }), () => updateFold(next => openGroup(next, { ...group, projectId })));
  }
  async function createGroup(name: string, projectId: string | null) {
    const { id } = await sdk.threadSections.create({ name });
    if (projectId) await rpc.call("placeGroup", { groupId: id, projectId });
    else if (view.active) await rpc.call("assignProject", { projectId: id, groupId: view.active as GroupId });
    await refresh();
  }
  function removeGroup(id: string) {
    void write(sdk.threadSections.delete({ id }), () => updateFold(next => { next.delete(id); next.delete(groupKey(id)); }));
  }
  function composeIn(group: { id: string; projectId?: string | null }, rows: PluginSidebarThread[]) {
    const newest = rows.find(t => groupFor(t)?.id === group.id);
    nav.toCompose({ projectId: newest?.projectId ?? group.projectId ?? undefined, placement: { sectionId: group.id, pinned: false } });
    onNavigate();
  }
  function moveThread(id: string, drop: Drop) {
    void write(rpc.call("moveThread", { id, drop }), () => {
      const target = byId.get(drop.id);
      updateFold(next => {
        if (drop.kind === "project") next.delete(drop.id);
        else if (drop.kind === "group") {
          const destination = allThreadGroups.find(group => group.id === drop.id);
          if (destination) openGroup(next, destination);
        } else if (target) {
          next.delete(folder(target));
          const destination = groupFor(target);
          if (destination) openGroup(next, destination);
          if (drop.kind === "inside") next.delete(target.id);
        }
      });
    });
  }
  function moveWorkspace({ projectId, environmentId, groupId }: WorkspaceSource, toGroupId: string | null) {
    void write(rpc.call("moveWorkspace", { environmentId, from: groupId ?? projectId, toGroupId }), () => {
      const container = (id?: string | null) => id ? allThreadGroups.find(group => group.id === id)?.projectId ?? id : projectId;
      updateFold(next => {
        const from = workspaceKey(container(groupId), null, environmentId, groupId);
        const to = workspaceKey(container(toGroupId), null, environmentId, toGroupId ?? undefined);
        if (next.delete(from)) next.add(to);
        next.delete(container(toGroupId));
        if (toGroupId) next.delete(groupKey(toGroupId));
      });
    });
  }
  function reorderSide(e: DragEvent, header: HTMLElement, id: string) {
    if (!dragged || dragged === id || !layout?.pins.includes(dragged) || !layout.pins.includes(id)) return null;
    const rect = header.getBoundingClientRect();
    const fraction = (e.clientY - rect.top) / rect.height;
    // The middle of a project header takes the group in.
    if (moving?.kind === "group" && header.dataset.projectDrop && fraction >= 0.28 && fraction <= 0.72) return null;
    return fraction < 0.5 ? "before" : "after";
  }
  function resolveDrop(e: DragEvent): Drop | null {
    if (!moving || !(e.target instanceof Element)) return null;
    if (moving.kind === "group") {
      const header = e.target.closest<HTMLElement>("[data-project-drop]");
      const id = header?.dataset.projectDrop;
      return header && id && id !== moving.group.projectId && !reorderSide(e, header, id) ? { kind: "project", id } : null;
    }
    const row = e.target.closest<HTMLElement>("[data-thread-drop], [data-project-drop], [data-group-drop]");
    if (!row) return null;
    if (moving.kind === "workspace") {
      const { projectId, groupId } = moving.source;
      if (row.dataset.projectDrop === projectId && groupId) return { kind: "project", id: projectId };
      const destination = allThreadGroups.find(group => group.id === row.dataset.groupDrop);
      return destination && destination.id !== groupId
        ? { kind: "group", id: destination.id } : null;
    }
    if (row.dataset.projectDrop) return { kind: "project", id: row.dataset.projectDrop };
    if (row.dataset.groupDrop) {
      const thread = byId.get(moving.id);
      const destination = allThreadGroups.find(group => group.id === row.dataset.groupDrop);
      return thread && destination && (thread.parentThreadId || groupFor(thread)?.id !== destination.id) ? { kind: "group", id: destination.id } : null;
    }
    const target = byId.get(row.dataset.threadDrop ?? "");
    if (!target || target.id === moving.id) return null;
    const rect = row.getBoundingClientRect();
    const fraction = (e.clientY - rect.top) / rect.height;
    const kind = fraction < 0.28 ? "before" : fraction > 0.72 ? "after" : "inside";
    if (wouldCycle(moving.id, kind === "inside" ? target.id : target.parentThreadId, byId)) return null;
    return { kind, id: target.id };
  }
  function threadRow(t: PluginSidebarThread, depth: number, hasChildren: boolean, until?: number, moves: Choice[] = [], filing?: Parameters<typeof ThreadRow>[0]["filing"], attention?: ReactNode) {
    if (folder(t) === personalId && rootOf(t) === t) {
      const destination = layout?.projectGroups.find(tab => tab.id !== view.threadGroup(t));
      if (destination) moves = [...moves, {
        label: "Move to " + destination.name, run: () => assignPersonalThread(t.id, destination.id),
      }];
    }
    const group = groupFor(t);
    const above = t.parentThreadId ? byId.get(t.parentThreadId)?.projectId : group?.projectId;
    const origin = group && t.projectId !== above ? names.get(t.projectId) : undefined;
    return <ThreadRow key={t.id} thread={t} active={t.id === activeThreadId} depth={depth} now={now}
      attention={attention} disclosure={hasChildren && foldButton(t.id, "Child threads of " + t.displayTitle)}
      projectName={projectName(t)} origin={origin && !until ? { name: origin, appearance: layout?.appearances[t.projectId] } : undefined} until={until} working={working.has(t.id)} snooze={snooze} wake={wake} moves={moves} filing={filing}
      indicator={threadDrop?.id === t.id ? threadDrop.kind : undefined} />;
  }
  if (error && !layout) return <button type="button" className="p-2 text-xs" onClick={refresh}>Couldn’t load sidebar. Retry</button>;
  if (status !== "ready" || !layout) return <p role="status" className="p-2 text-xs text-muted-foreground">{status === "error" ? "Couldn’t load threads" : "Loading projects…"}</p>;
  return <div ref={sidebar} role="navigation" aria-label="Project Sidebar" className="flex min-h-0 flex-1 flex-col"
    onDragStart={e => {
      const link = e.target instanceof Element && e.target.closest<HTMLAnchorElement>("a[data-project-thread][draggable=true]");
      if (!link) return;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-bb-project-sidebar-thread", link.dataset.projectThread!);
      setMoving({ kind: "thread", id: link.dataset.projectThread! });
    }}
    onDragOver={e => {
      if (!moving) return;
      // Cancel the browser's default link drop even over an invalid destination.
      e.preventDefault();
      const drop = resolveDrop(e);
      e.dataTransfer.dropEffect = drop ? "move" : "none";
      if (drop?.id !== threadDrop?.id || drop?.kind !== threadDrop?.kind) setThreadDrop(drop);
    }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setThreadDrop(null); }}
    onDragEnd={() => { setMoving(null); setThreadDrop(null); }}
    onDrop={e => {
      if (!moving) return;
      e.preventDefault();
      const drop = resolveDrop(e);
      if (drop) {
        if (moving.kind === "thread") moveThread(moving.id, drop);
        else if (moving.kind === "group") placeGroup(moving.group, drop.id === topLevel ? null : drop.id);
        else moveWorkspace(moving.source, drop.kind === "group" ? drop.id : null);
      }
      setMoving(null);
      setThreadDrop(null);
    }}>
    {appearanceItem && <AppearancePicker name={appearanceItem.name} group={appearanceItem.group} value={layout.appearances[appearanceItem.id]}
      close={() => setAppearanceItem(null)} save={async (appearance, name) => {
        if (name !== appearanceItem.name) await sdk.threadSections.update({ id: appearanceItem.id, name });
        await rpc.call("setAppearance", { projectId: appearanceItem.id, appearance });
        await refresh();
      }} />}
    <div className="mx-2 flex min-h-11 shrink-0 items-center gap-2 border-b border-border px-2">
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">Threads</span>
      {!!waiting.length && <ThreadPicker waiting rows={waiting} project={projectName} jump={jump} next={nextWaiting} now={now} />}
      <button type="button" aria-label="New thread group" title="New thread group" className={smallButton}
        onClick={() => setEditingGroup({ projectId: null })}><Icon name="GridView" className="size-4" /></button>
      <ThreadPicker waiting={false} rows={visibleThreads} project={projectName} jump={jump} next={nextWaiting} now={now} />
    </div>
    <ProjectTabs tabs={layout.projectGroups} active={view.active} attention={view.attention}
      select={select} dragged={draggedPersonal ?? (dragged === personalId ? null : dragged)}
      assign={draggedPersonal ? assignPersonalThread : assign} />
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
      {editingGroup && !editingGroup.projectId && <NameEditor name="" label="Thread group name" title="New thread group" maxLength={100}
        onSave={name => createGroup(name, null)} onDone={() => setEditingGroup(null)} />}
      {!groups.length && <p role="status" className="px-2 py-4 text-xs leading-relaxed text-muted-foreground">
        {view.active ? "No projects to show. In All, drag a project or a Personal thread onto this tab." :
          asleep.length ? "All threads are snoozed." : "Start a thread to see its project here."}
      </p>}
      {groups.map((g, index) => {
        const projectCollapsed = folded.has(g.id);
        const self: ThreadGroup | undefined = g.isGroup ? { id: g.id, name: g.name, projectId: null } : undefined;
        function badge(roots: PluginSidebarThread[]) {
          return <AttentionBadge rows={waitingUnder(roots, g.children)} jump={jump} />;
        }
        function drawSiblings(siblings: PluginSidebarThread[], parent: PluginSidebarThread | null, depth: number, groupId?: string): ReactNode {
          const rows = workspaceRows(siblings, gitCheckouts, parent?.environment?.id, g.name);
          function drawThread(t: PluginSidebarThread, level: number, above?: PluginSidebarThread, below?: PluginSidebarThread) {
            const children = g.children.get(t.id) ?? [];
            const moves: Choice[] = [
              { label: "Move up", disabled: !above, run: () => above && moveThread(t.id, { kind: "before", id: above.id }) },
              { label: "Move down", disabled: !below, run: () => below && moveThread(t.id, { kind: "after", id: below.id }) },
            ];
            const filing = !t.parentThreadId ? {
              groups: allThreadGroups, currentId: groupId,
              move: (id: string | null) => moveThread(t.id, id ? { kind: "group", id } : { kind: "project", id: self ? t.projectId : g.id }),
            } : undefined;
            return <div key={t.id}>{threadRow(t, level, !!children.length, undefined, moves, filing, folded.has(t.id) && badge(children))}
              {!!children.length && !folded.has(t.id) && <Branch depth={level + 1}>{drawSiblings(children, t, level + 1)}</Branch>}</div>;
          }
          const anchors = rows.map(row => row.kind === "thread" ? row.thread : row.members[0]);
          return rows.map((row, i) => {
            if (row.kind === "thread") return drawThread(row.thread, depth, anchors[i - 1], anchors[i + 1]);
            const key = workspaceKey(g.id, parent?.id ?? null, row.id, groupId);
            const collapsed = folded.has(key);
            const count = `${row.members.length} threads`;
            const source = { projectId: self ? row.members[0].projectId : g.id, environmentId: row.id, groupId };
            const workspaceChoices = parent ? [] : allThreadGroups.filter(group => group.id !== groupId)
              .map(group => ({ label: "Move to " + group.name, run: () => moveWorkspace(source, group.id) }));
            if (!parent && groupId) workspaceChoices.push({ label: "Remove from group", run: () => moveWorkspace(source, null) });
            const canMove = workspaceChoices.length > 0;
            return <div key={key} data-shared-workspace={row.id}>
              <div className="group/ps-row flex items-center">
                <button type="button" aria-expanded={!collapsed} aria-label={`${row.label}, ${count}`}
                  title={`Shared workspace · ${row.members[0].environment?.path ?? row.label} · ${count}`}
                  draggable={canMove} onDragStart={e => {
                    if (!canMove) return;
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("application/x-bb-project-sidebar-workspace", row.id);
                    setMoving({ kind: "workspace", source });
                  }}
                  onClick={() => toggle(key)} onDragEnter={() => { if (movingThread && collapsed) updateFold(next => next.delete(key)); }}
                  style={{ paddingLeft: 18 + Math.min(depth, 4) * 12 }}
                  className={"flex min-h-7 min-w-0 flex-1 items-center gap-1 rounded-md pr-2 text-left text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground pointer-coarse:min-h-11 max-md:min-h-11 " + focusRing}>
                  <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} className="size-3 shrink-0" />
                  <Icon name="GitBranch" className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{row.label}</span>
                </button>
                {collapsed && badge(row.members)}
                {canMove && <div className={rowActions + " pointer-coarse:w-auto max-md:w-auto pointer-coarse:pointer-events-auto max-md:pointer-events-auto pointer-coarse:opacity-100 max-md:opacity-100"}>
                  <Options label={row.label + " workspace options"} icon="MoreHorizontal" choices={workspaceChoices} />
                </div>}
              </div>
              {!collapsed && <Branch depth={depth + 1}>{row.members.map((t, j) => drawThread(t, depth + 1, row.members[j - 1], row.members[j + 1]))}</Branch>}
            </div>;
          });
        }
        const noun = self ? "thread group" : "project";
        const choices = [
          ...(self ? [{ label: "Thread group appearance…", run: () => setAppearanceItem({ id: g.id, name: g.name, group: true }) },
            { label: "Rename thread group", run: () => setEditingProject(g.id) },
            { label: "Move into project", run: () => {}, choices: projects.map(p => ({ label: p.name, run: () => placeGroup(self, p.id) })) }] : []),
          ...layout.projectGroups.filter(tab => g.id !== personalId && tab.id !== view.groupOf(g.id)).map(tab => ({
            label: "Move to “" + tab.name + "”", run: () => assign(g.id, tab.id),
          })),
          ...(self ? [] : [
            { label: "Project appearance…", run: () => setAppearanceItem({ id: g.id, name: g.name, group: false }) },
            { label: "Rename project", run: () => setEditingProject(g.id) },
            { label: "New thread group…", run: () => {
              updateFold(next => next.delete(g.id));
              setEditingGroup({ projectId: g.id });
            } },
          ]),
          { label: (g.pinned ? "Unpin " : "Pin ") + noun, run: () => void write(rpc.call("pin", { id: g.id, pinned: !g.pinned })) },
          ...(self ? [{ label: "Remove thread group", run: () => removeGroup(g.id) }] : []),
        ];
        return <section key={g.id} aria-label={g.name} className="group/project mb-1 last:mb-0">
          <div data-project-controls="" data-container={g.id} data-project-drop={self ? undefined : g.id} data-group-drop={self?.id} className={"group/ps-row relative flex min-h-9 items-center rounded-md px-0.5 pointer-coarse:min-h-11 max-md:min-h-11 " +
            (threadDrop?.id === g.id ? "ring-1 ring-inset ring-ring" : "")}
            onDragOver={e => {
              const side = reorderSide(e, e.currentTarget, g.id);
              if (!side) { if (dropTarget) setDropTarget(null); return; }
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "move";
              if (threadDrop) setThreadDrop(null);
              if (dropTarget?.id !== g.id || dropTarget.side !== side) setDropTarget({ id: g.id, side });
            }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null); }}
            onDrop={e => {
              const side = reorderSide(e, e.currentTarget, g.id);
              if (!dragged || !side) return;
              e.preventDefault();
              e.stopPropagation();
              void write(rpc.call("move", { id: dragged, target: g.id, side }));
              endDrag();
            }}>
            {dropTarget?.id === g.id && <span aria-hidden="true" className={"pointer-events-none absolute inset-x-1 h-px bg-foreground " +
              (dropTarget.side === "before" ? "top-0" : "bottom-0")} />}
            {editingProject === g.id ? <NameEditor name={g.name} label={self ? "Thread group name" : "Project name"} title={"Rename " + noun} maxLength={self && 100}
              onSave={name => self ? sdk.threadSections.update({ id: g.id, name }) : sdk.projects.update({ projectId: g.id, name })} onDone={() => {
              setEditingProject(current => current === g.id ? null : current);
              requestAnimationFrame(() => sidebar.current?.querySelector<HTMLButtonElement>(`[data-container="${CSS.escape(g.id)}"] > button`)?.focus({ preventScroll: true }));
            }} /> : <>
            <button type="button" draggable={g.id !== personalId || g.pinned} title={g.pinned ? "Drag to reorder pinned projects and groups" : self && "Thread group · " + g.name}
              onDragStart={e => {
                e.dataTransfer.setData("text/plain", g.name);
                e.dataTransfer.effectAllowed = "move";
                setDragged(g.id);
                if (self) setMoving({ kind: "group", group: self });
              }}
              aria-description={(self ? "Thread group, " : "") + g.rows.length + (g.rows.length === 1 ? " thread" : " threads")}
              onDragEnd={endDrag} onClick={() => toggle(g.id)} aria-expanded={!projectCollapsed}
              className={"flex min-h-8 min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-md pl-0.5 pr-1 text-left text-[13px] font-medium hover:text-foreground pointer-coarse:min-h-11 max-md:min-h-11 pointer-coarse:text-sm max-md:text-sm " + focusRing}>
              <Icon name={projectCollapsed ? "ChevronRight" : "ChevronDown"} className="size-3 shrink-0" />
              <ProjectMark name={g.name} appearance={layout.appearances[g.id]} group={g.isGroup} />
              <span className={"truncate " + (g.rows.some(t => t.id === activeThreadId) ? "font-semibold text-primary" : "text-sidebar-foreground")}>{g.name}</span>
              {!!g.rows.length && <span aria-hidden className="shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground opacity-0 group-hover/ps-row:opacity-100 group-has-[:focus-visible]/ps-row:opacity-100 pointer-coarse:opacity-100">{g.rows.length}</span>}
              {projectCollapsed && <GroupStatus rows={g.rows} />}
            </button>
            <div className={rowActions + " pointer-coarse:w-auto max-md:w-auto pointer-coarse:pointer-events-auto max-md:pointer-events-auto pointer-coarse:opacity-100 max-md:opacity-100"}>
            <button aria-label={"New thread in " + g.name} title="New thread" className={smallButton}
              onClick={() => { if (self) composeIn(self, g.rows); else { nav.toCompose({ projectId: g.id, placement: { sectionId: null, pinned: false } }); onNavigate(); } }}><Icon name="Plus" className="size-3.5" /></button>
            <Options label={g.name + " " + noun + " options"} icon="MoreHorizontal" choices={[...choices, ...(g.pinned ?
              (["up", "down"] as const).map(direction => {
                const target = groups[index + (direction === "up" ? -1 : 1)];
                return { label: "Move " + direction, disabled: !target?.pinned,
                  run: () => target?.pinned && void write(rpc.call("move", {
                    id: g.id, target: target.id, side: direction === "up" ? "before" : "after",
                  })) };
              }) : [])]} />
            </div>
            <AttentionBadge rows={g.waiting} jump={jump} />
            </>}
          </div>
          {!projectCollapsed && <Branch depth={0}>
            {editingGroup?.projectId === g.id && !editingGroup.group && <div className="flex pl-5">
              <NameEditor name="" label="Thread group name" title="New thread group" maxLength={100}
                onSave={name => createGroup(name, g.id)}
                onDone={() => setEditingGroup(null)} />
            </div>}
            {g.folderGroups.map(item => {
              const key = groupKey(item.id);
              const collapsed = folded.has(key);
              const editing = editingGroup?.group?.id === item.id;
              return <div key={item.id}>
                <div data-group-drop={item.id}
                  className={"group/ps-row flex items-center rounded-md " +
                    (threadDrop?.kind === "group" && threadDrop.id === item.id ? "ring-1 ring-inset ring-ring" : "")}>
                  {editing ? <NameEditor name={item.name} label="Thread group name" title="Rename thread group" maxLength={100}
                    onSave={name => sdk.threadSections.update({ id: item.id, name })}
                    onDone={() => setEditingGroup(null)} /> : <>
                    <button type="button" draggable onDragStart={e => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("application/x-bb-project-sidebar-group", item.id);
                      setMoving({ kind: "group", group: item });
                    }} aria-expanded={!collapsed} onClick={() => toggle(key)} title={"Thread group · " + item.name} aria-description="Thread group" style={{ paddingLeft: 18 }}
                      className={"flex min-h-7 min-w-0 flex-1 items-center gap-1 rounded-md pr-2 text-left text-xs font-medium text-sidebar-foreground hover:bg-sidebar-accent pointer-coarse:min-h-11 max-md:min-h-11 " + focusRing}>
                      <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} className="size-3 shrink-0" />
                      <ProjectMark small group name={item.name} appearance={layout.appearances[item.id]} />
                      <span className="truncate">{item.name}</span>
                      {collapsed && <GroupStatus rows={threadsUnder(item.roots, g.children)} />}
                    </button>
                    {collapsed && badge(item.roots)}
                    <div className={rowActions + " pointer-coarse:w-auto max-md:w-auto pointer-coarse:pointer-events-auto max-md:pointer-events-auto pointer-coarse:opacity-100 max-md:opacity-100"}>
                      <button type="button" aria-label={"New thread in " + item.name} title="New thread" className={smallButton}
                        onClick={() => {
                          updateFold(next => next.delete(key));
                          composeIn(item, g.rows);
                        }}><Icon name="Plus" className="size-3.5" /></button>
                      <Options label={item.name + " thread group options"} icon="MoreHorizontal" choices={[
                        { label: "Thread group appearance…", run: () => setAppearanceItem({ id: item.id, name: item.name, group: true }) },
                        { label: "Rename thread group…", run: () => setEditingGroup({ projectId: g.id, group: item }) },
                        { label: "Move to top level", run: () => placeGroup(item, null) },
                        { label: "Remove thread group", run: () => removeGroup(item.id) },
                      ]} />
                    </div>
                  </>}
                </div>
                {!collapsed && <Branch depth={1}>{drawSiblings(item.roots, null, 1, item.id)}</Branch>}
              </div>;
            })}
            {drawSiblings(g.roots, null, 0, self?.id)}
          </Branch>}
        </section>;
      })}
      {(movingThread || moving?.kind === "group") && projects.filter(p => view.includes(p.id) && !groups.some(g => p.id === g.id)).map(p =>
        <div key={p.id} data-project-drop={p.id} className={"rounded px-2 py-1.5 text-xs text-muted-foreground " +
          (threadDrop?.id === p.id ? "ring-1 ring-inset ring-ring" : "")}>{p.name}</div>)}
      {moving?.kind === "group" && moving.group.projectId && <div data-project-drop={topLevel}
        className={"sticky bottom-0 rounded-md border border-dashed border-border bg-sidebar px-2 py-2 text-center text-xs text-muted-foreground " +
          (threadDrop?.id === topLevel ? "ring-1 ring-inset ring-ring" : "")}>Move to top level</div>}
    </div>
    {error && <button type="button" onClick={refresh} className={"shrink-0 rounded-md px-3 py-2 text-left text-xs text-muted-foreground hover:bg-sidebar-accent " + focusRing}>
      Couldn’t refresh. Retry
    </button>}
    {!!asleep.length && <div className="shrink-0 border-t border-border px-2 py-1">
      <button type="button" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}
        className={"flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground pointer-coarse:min-h-11 max-md:min-h-11 " + focusRing}>
        <Icon name="Clock" className="size-3.5" /> Snoozed <span className="ml-auto tabular-nums">{asleep.length}</span>
        <Icon name={drawer ? "ChevronDown" : "ChevronRight"} className="size-3" />
      </button>
      {drawer && <div className="max-h-48 overflow-y-auto">{asleep.map(t => threadRow(t, 0, false, layout.snoozes[t.id]))}</div>}
    </div>}
    <div className="shrink-0 border-t border-border px-2 py-1">
      <button type="button" aria-expanded={archiveOpen} onClick={() => setArchiveOpen(!archiveOpen)}
        className={"flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground pointer-coarse:min-h-11 max-md:min-h-11 " + focusRing}>
        <Icon name="Archive" className="size-3.5" /> Recently archived
        <Icon name={archiveOpen ? "ChevronDown" : "ChevronRight"} className="ml-auto size-3" />
      </button>
      {archiveOpen && <ArchivedThreads now={now} />}
    </div>
  </div>;
}

export default definePluginApp(app => {
  app.slots.experimental_threadList({ id: "projects", title: "Project Sidebar", description: "Stable project groups with snooze and attention counts.", component: Sidebar });
});
