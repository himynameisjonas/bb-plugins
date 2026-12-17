import { Settings } from "./settings";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { definePluginApp, experimental_Icon as Icon, useBbNavigate, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { changesRequested, reviewersNeeded, status, type Pull, type Reviewer, type Snapshot } from "./model";
import type { rpcContract } from "./server";
import type { ThreadLink } from "./threads";
import { keepSnoozes, readSnoozes, snoozeUntilUpdate, writeSnoozes, type Snooze, type SnoozeAction, type Snoozes } from "./snooze";
import "./app.css";

const pluginIcon = "my-prs/pull-request";

type Filter = "active" | "short" | "changes" | "ready" | "checks" | "drafts" | "snoozed";
const summary = [
  { id: "active", label: "Queue", icon: pluginIcon, tone: "info" },
  { id: "short", label: "Short of reviewers", icon: "UserRoundPlus", tone: "warn" },
  { id: "changes", label: "Changes requested", icon: "MessageSquare", tone: "bad" },
  { id: "ready", label: "Ready", icon: "CircleCheck", tone: "good" },
] as const;
const checks = {
  passed: ["Passed", "Check", "good"],
  failed: ["Failed", "CircleX", "bad"],
  pending: ["Pending", "Clock", "info"],
  none: ["No checks", "Minus", "neutral"],
};
const reviewStates = {
  approved: ["Approved", "Check", "good"],
  changes: ["Changes requested", "X", "bad"],
  commented: ["Commented", "MessageSquare", "neutral"],
  requested: ["Review requested", "Clock", "neutral"],
};
const day = 86_400_000;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const refreshDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

function relativeAge(iso: string, now: number) {
  const hours = Math.max(0, Math.floor((now - Date.parse(iso)) / 3_600_000));
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (hours >= 24 * 365) return `${Math.floor(hours / (24 * 365))}y ago`;
  if (hours >= 24) return `${Math.floor(hours / 24)}d ago`;
  if (hours) return `${hours}h ago`;
  return minutes ? `${minutes}m ago` : "Just now";
}

function ReviewerChip({ reviewer }: { reviewer: Reviewer }) {
  const [label, icon, tone] = reviewStates[reviewer.state];
  const description = `${reviewer.login} · ${label}${reviewer.requested && reviewer.state !== "requested" ? " · Re-review requested" : ""}`;
  const content = <>
    <Icon name={icon} aria-hidden />
    <span>{reviewer.login}</span>
  </>;
  const className = "mpr-chip mpr-reviewer " + (reviewer.requested ? "mpr-requested" : "");
  return reviewer.url
    ? <a className={className} data-tone={tone} href={reviewer.url} target="_blank" rel="noreferrer" title={description} aria-label={description}>{content}</a>
    : <span className={className} data-tone={tone} title={description} aria-label={description}>{content}</span>;
}

const noThreads: ThreadLink[] = [];

function ThreadAnchor({ thread, compact = false }: { thread: ThreadLink; compact?: boolean }) {
  const navigate = useBbNavigate();
  return <a className="mpr-thread-link" href={navigate.experimental_threadHref(thread.id)} title={thread.title}>
    <Icon name="MessageSquare" aria-hidden />
    <span>{compact ? "BB thread" : thread.title}</span>
    {compact && <span className="mpr-sr-only"> {thread.title}</span>}
    {!compact && thread.archived && <small>Archived</small>}
  </a>;
}

function RelatedThreads({ threads }: { threads: ThreadLink[] }) {
  if (!threads.length) return null;
  return <div className="mpr-related">
    <strong>Related BB threads</strong>
    <ul>{threads.map(thread => <li key={thread.id}><ThreadAnchor thread={thread} /></li>)}</ul>
  </div>;
}

function PullDetails({ pr, snoozed, threads }: { pr: Pull; snoozed?: Snooze; threads: ThreadLink[] }) {
  return <div className="mpr-detail" id={`details-${pr.id}`}>
    <div className="mpr-detail-content">
      {pr.excerpt && <p>{pr.excerpt}</p>}
      <div className="mpr-detail-meta">
        <span>Base <code>{pr.base}</code></span>
        <span>{pr.changedFiles} {pr.changedFiles === 1 ? "file" : "files"} <b data-tone="good">+{pr.additions}</b> <b data-tone="bad">−{pr.deletions}</b></span>
        <span>Updated {dateFormat.format(new Date(pr.updatedAt))}</span>
      </div>
      <div className="mpr-detail-links">
        <a href={pr.url} target="_blank" rel="noreferrer">Open on GitHub <Icon name="ArrowUpRight" /></a>
        <a href={`${pr.url}/files`} target="_blank" rel="noreferrer">Changed files <Icon name="ArrowUpRight" /></a>
        {pr.stackBlocker?.url && <a href={pr.stackBlocker.url} target="_blank" rel="noreferrer">{pr.stackBlocker.label} <Icon name="ArrowUpRight" /></a>}
      </div>
      <RelatedThreads threads={threads} />
    </div>
    {snoozed && <span className="mpr-snoozed-until">
      {typeof snoozed === "number" ? `Snoozed until ${dateFormat.format(snoozed)}` : "Snoozed until this PR updates"}
    </span>}
  </div>;
}

function PullTable({ pulls, now, snoozes, snooze, related }: {
  pulls: Pull[]; now: number; snoozes: Snoozes; snooze: (pr: Pull, action: SnoozeAction) => void;
  related: Record<string, ThreadLink[]>;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  return <table className="mpr-table" aria-label="Pull requests">
    <thead><tr><th scope="col">Pull request</th><th scope="col">Status</th><th scope="col">Checks</th><th scope="col">Approvals</th><th scope="col">Reviewers</th><th scope="col" className="mpr-actions-heading"><span className="mpr-sr-only">Snooze</span></th></tr></thead>
    <tbody>{pulls.map(pr => {
      const current = status(pr);
      const [ciLabel, ciIcon, ciTone] = checks[pr.ci];
      const expanded = selected === pr.id;
      const snoozed = snoozes[pr.id];
      const threads = related[pr.id] ?? noThreads;
      const changeSnooze = (action: SnoozeAction) => {
        setSelected(null);
        snooze(pr, action);
      };
      return <Fragment key={pr.id}>
        <tr className="mpr-row" data-expanded={expanded}>
          <td className="mpr-pr">
            <div className="mpr-pr-line">
              <button type="button" className="mpr-title" aria-expanded={expanded}
                aria-controls={expanded ? `details-${pr.id}` : undefined}
                onClick={event => {
                  if (event.metaKey) {
                    window.open(pr.url, "_blank", "noopener,noreferrer");
                    return;
                  }
                  setSelected(expanded ? null : pr.id);
                }}>
                <Icon name={expanded ? "ChevronDown" : "ChevronRight"} /> <span>{pr.title}</span>
              </button>
              <a className="mpr-external" href={pr.url} target="_blank" rel="noreferrer" aria-label={`Open ${pr.repo} #${pr.number} on GitHub`} title="Open on GitHub"><Icon name="ArrowUpRight" /></a>
            </div>
            <div className="mpr-meta">
              <span>{pr.repo} <span className="mpr-number">#{pr.number}</span></span>
              <span className="mpr-pr-age" title={dateFormat.format(new Date(pr.updatedAt))}>{relativeAge(pr.updatedAt, now)}</span>
              {threads.length === 1 && <ThreadAnchor thread={threads[0]} compact />}
              {threads.length > 1 && <button type="button" className="mpr-thread-link" aria-expanded={expanded}
                aria-controls={expanded ? `details-${pr.id}` : undefined} onClick={() => setSelected(expanded ? null : pr.id)}>
                <Icon name="MessageSquare" aria-hidden /><span>{threads.length} BB threads</span>
              </button>}
            </div>
          </td>
          <td><div className="mpr-status">
            <span className="mpr-chip" data-tone={current.tone}>{current.label}</span>
            {pr.stackBlocker && current.label !== pr.stackBlocker.label &&
              <span className="mpr-chip" data-tone="warn">{pr.stackBlocker.label}</span>}
          </div></td>
          <td>{pr.ci === "none"
            ? <span className="mpr-check" data-tone={ciTone}><Icon name={ciIcon} aria-hidden />{ciLabel}</span>
            : <a className="mpr-check" data-tone={ciTone} href={`${pr.url}/checks`} target="_blank" rel="noreferrer" aria-label={`Checks for #${pr.number} · ${ciLabel}`}><Icon name={ciIcon} aria-hidden />{ciLabel}</a>}
          </td>
          <td className="mpr-approvals"><span aria-label={pr.required === null ? `${pr.approvals} approvals` : `${pr.approvals} of ${pr.required} approvals`}>{pr.approvals}{pr.required !== null && <span>/{pr.required}</span>}</span></td>
          <td className="mpr-reviewers">
            {pr.reviewers.length ? <div>{pr.reviewers.map(reviewer => <ReviewerChip key={reviewer.login} reviewer={reviewer} />)}</div> : <span className="mpr-subtle">—</span>}
          </td>
          <td className="mpr-actions">
            <div className="mpr-quick-snooze">
              {snoozed
                ? <button type="button" className="mpr-button" onClick={() => changeSnooze("clear")} aria-label={`Unsnooze #${pr.number}`}>Unsnooze</button>
                : <>
                  <button type="button" className="mpr-button" title="Snooze for 1 day" aria-label={`Snooze #${pr.number} for 1 day`} onClick={() => changeSnooze("day")}>1d</button>
                  <button type="button" className="mpr-button" title="Snooze for 1 week" aria-label={`Snooze #${pr.number} for 1 week`} onClick={() => changeSnooze("week")}>1w</button>
                  <button type="button" className="mpr-button" title="Snooze until updated" aria-label={`Snooze #${pr.number} until updated`} onClick={() => changeSnooze("update")}>
                    <Icon name="BellDot" aria-hidden />
                  </button>
                </>}
            </div>
          </td>
        </tr>
        {expanded && <tr className="mpr-detail-row"><td colSpan={6}>
          <PullDetails pr={pr} snoozed={snoozed} threads={threads} />
        </td></tr>}
      </Fragment>;
    })}</tbody>
  </table>;
}

function RefreshAge({ updatedAt }: { updatedAt: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  const seconds = Math.max(0, Math.floor((now - Date.parse(updatedAt)) / 1000));
  const age = seconds < 60 ? `${seconds}s`
    : seconds < 3600 ? `${Math.floor(seconds / 60)}min`
    : seconds < 86_400 ? `${Math.floor(seconds / 3600)}h`
    : `${Math.floor(seconds / 86_400)}d`;
  return <time className="mpr-refresh-age" dateTime={updatedAt}
    title={refreshDateFormat.format(new Date(updatedAt))} aria-label={`Refreshed ${age} ago`}>{age} ago</time>;
}

function Dashboard() {
  const rpc = useRpc<typeof rpcContract>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const inFlight = useRef(false);
  const queued = useRef(false);

  const refresh = useCallback(async (force: boolean) => {
    if (inFlight.current) { queued.current = true; return; }
    inFlight.current = true;
    if (force) setBusy(true);
    try {
      const result = await rpc.call("list", { refresh: force });
      setSnapshot(result);
      setError(result.refreshFailed ? "Couldn’t refresh your pull requests from GitHub." : "");
    } catch {
      setError("Couldn’t load your pull requests from GitHub.");
    } finally {
      inFlight.current = false;
      if (queued.current) { queued.current = false; void refresh(false); }
      if (force) setBusy(false);
      setNow(Date.now());
    }
  }, [rpc]);

  useRealtime("snapshot", () => void refresh(false));

  useEffect(() => {
    void refresh(false);
    const tick = () => {
      setNow(Date.now());
      if (!document.hidden) void refresh(false);
    };
    const timer = window.setInterval(tick, 90_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [refresh]);

  return <div className="mpr-page">
    <main className="mpr-main">
      <header className="mpr-header">
        <h1>Pull requests</h1>
        <div className="mpr-refresh-controls">
          {snapshot && <RefreshAge updatedAt={snapshot.updatedAt} />}
          <button type="button" className="mpr-button mpr-refresh" disabled={busy} aria-busy={busy} onClick={() => void refresh(true)}>
            <Icon name="RotateCcw" className={busy ? "mpr-spin" : undefined} aria-hidden /> Refresh
          </button>
        </div>
      </header>
      {error && <div className="mpr-message mpr-error" role="alert">
        <Icon name="AlertCircle" aria-hidden />
        <div><strong>{error}</strong><p>{snapshot ? "Showing the last successful refresh. Try refreshing again." : "Check the BB server’s GitHub sign-in and try Refresh again."}</p></div>
      </div>}
      {snapshot?.truncated && <div className="mpr-message" role="status">Showing the 200 most recently updated open PRs.</div>}
      {snapshot ? <PullList key={snapshot.login} data={snapshot} now={now} />
        : !error && <div className="mpr-loading" role="status">
          <span className="mpr-sr-only">Loading your pull requests…</span>
          <div className="mpr-placeholder-summary" aria-hidden>{summary.map(item => <span key={item.id} />)}</div>
          <div className="mpr-placeholder-table" aria-hidden>{summary.map(item => <div key={item.id}><span /><span /></div>)}</div>
        </div>}
    </main>
  </div>;
}

function PullList({ data, now }: { data: Snapshot; now: number }) {
  const storageKey = `my-prs/snoozes/${data.login}`;
  const rpc = useRpc<typeof rpcContract>();
  const [related, setRelated] = useState<Record<string, ThreadLink[]>>({});
  useEffect(() => {
    let cancelled = false;
    rpc.call("related_threads").then(found => {
      if (!cancelled) setRelated(found);
    }, () => {});
    return () => { cancelled = true; };
  }, [data.updatedAt, rpc]);
  const [snoozes, setSnoozes] = useState(() => readSnoozes(storageKey));
  const [filter, setFilter] = useState<Filter>("active");
  const [hideDrafts, setHideDrafts] = useState(false);
  const [search, setSearch] = useState("");
  const [repo, setRepo] = useState("");
  const [priority, setPriority] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const scope = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState("");

  function clearSearch() {
    setSearch("");
    searchInput.current?.focus();
  }
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === storageKey) setSnoozes(readSnoozes(storageKey)); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);

  const currentSnoozes = keepSnoozes(snoozes, data, now);
  useEffect(() => {
    if (currentSnoozes === snoozes) return;
    setSnoozes(currentSnoozes);
    writeSnoozes(storageKey, currentSnoozes);
  }, [currentSnoozes, snoozes, storageKey]);

  function snooze(pr: Pull, action: SnoozeAction) {
    const next = { ...currentSnoozes };
    const messages = {
      clear: "unsnoozed",
      day: "snoozed for 1 day",
      week: "snoozed for 1 week",
      update: "snoozed until updated",
    };
    if (action === "clear") delete next[pr.id];
    else if (action === "update") next[pr.id] = snoozeUntilUpdate(pr, data.updatedAt);
    else next[pr.id] = Date.now() + (action === "day" ? day : 7 * day);
    setSnoozes(next);
    writeSnoozes(storageKey, next);
    setNotice(`#${pr.number} ${messages[action]}.`);
    scope.current?.querySelector<HTMLSelectElement>(".mpr-sort")?.focus({ preventScroll: true });
  }

  const repositories = [...new Set(data.pulls.map(pr => pr.repo))].sort();
  const effectiveRepo = repositories.includes(repo) ? repo : "";
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const scoped = data.pulls.filter(pr => {
    const searchable = `${pr.title} ${pr.repo} #${pr.number} ${pr.reviewers.map(r => r.login).join(" ")}`.toLowerCase();
    return (!effectiveRepo || pr.repo === effectiveRepo) && terms.every(term => searchable.includes(term));
  });
  const open = scoped.filter(pr => !currentSnoozes[pr.id]);
  const inReview = open.filter(pr => !pr.draft);
  const queue = hideDrafts ? inReview : open;
  const groups = {
    active: queue,
    short: inReview.filter(pr => reviewersNeeded(pr) !== 0),
    changes: inReview.filter(changesRequested),
    ready: inReview.filter(pr => status(pr).tone === "good"),
    checks: queue.filter(pr => pr.ci === "failed"),
    drafts: open.filter(pr => pr.draft),
    snoozed: scoped.filter(pr => currentSnoozes[pr.id]),
  };
  const pulls = [...groups[filter]].sort((a, b) =>
    (priority ? status(a).rank - status(b).rank : 0) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const extras = [
    { id: "checks", label: "Failing checks" },
    { id: "drafts", label: "Drafts" },
    { id: "snoozed", label: "Snoozed" },
  ] as const;

  const filtered = search.trim() !== "" || effectiveRepo !== "";
  const emptyLabel = {
    active: hideDrafts ? "No non-draft pull requests in the queue" : "No pull requests in the queue",
    short: "No pull requests need more reviewers",
    changes: "No changes requested",
    ready: "No pull requests ready to merge or enqueue",
    checks: "No failing checks",
    drafts: "No draft pull requests",
    snoozed: "No snoozed pull requests",
  }[filter];

  return <>
    <div className="mpr-summary" role="group" aria-label="Pull request status filters">
      {summary.map(({ id, label, icon, tone }) => <button type="button" key={id} aria-pressed={filter === id}
        aria-label={`${label} ${groups[id].length}`} className="mpr-stat" data-tone={tone} onClick={() => setFilter(filter === id ? "active" : id)}>
        <Icon name={icon} aria-hidden />
        <span>{label}</span>
        <strong>{groups[id].length}</strong>
      </button>)}
    </div>
    <section ref={scope} className="mpr-list" aria-label="Pull request list">
      <span className="mpr-sr-only" role="status">{notice}</span>
      <div className="mpr-toolbar">
        <div className="mpr-search">
          <Icon name="Search" aria-hidden />
          <input ref={searchInput} value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
            if (event.key === "Escape" && search) {
              event.stopPropagation();
              clearSearch();
            }
          }} placeholder="Search pull requests" aria-label="Search pull requests" />
          {search && <button type="button" className="mpr-icon-button" aria-label="Clear search" onClick={clearSearch}><Icon name="X" aria-hidden /></button>}
        </div>
        <select className="mpr-repo" aria-label="Repository" value={effectiveRepo} onChange={event => setRepo(event.target.value)}>
          <option value="">All repositories</option>
          {repositories.map(name => <option key={name}>{name}</option>)}
        </select>
        <select className="mpr-sort" aria-label="Sort pull requests" value={priority ? "priority" : "recent"} onChange={event => setPriority(event.target.value === "priority")}>
          <option value="recent">Recently updated</option>
          <option value="priority">Priority</option>
        </select>
      </div>
      <div className="mpr-subbar">
        <div className="mpr-filters" role="group" aria-label="More status filters">
          {extras.map(({ id, label }) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(filter === id ? "active" : id)}>
            {label} <span>{groups[id].length}</span>
          </button>)}
          <button type="button" aria-pressed={hideDrafts} onClick={() => {
            setHideDrafts(!hideDrafts);
            if (filter === "drafts") setFilter("active");
          }}>Hide drafts</button>
        </div>
        <span className="mpr-results" role="status">{pulls.length} {pulls.length === 1 ? "pull request" : "pull requests"}</span>
      </div>
      {pulls.length ? <PullTable pulls={pulls} now={now} snoozes={currentSnoozes} snooze={snooze} related={related} />
        : <div className="mpr-empty">
          <Icon name={pluginIcon} aria-hidden />
          <strong>{filtered ? "No matching pull requests" : emptyLabel}</strong>
          {filtered && <button type="button" className="mpr-button" onClick={() => { setRepo(""); clearSearch(); }}>Clear search and repository</button>}
          {!filtered && filter !== "active" && <button type="button" className="mpr-button" onClick={() => setFilter("active")}>Show queue</button>}
        </div>}
    </section>
  </>;
}

export default definePluginApp(app => {
  app.slots.settingsSection({ id: "queues", title: "Merge queue branches", component: Settings });
  app.slots.navPanel({ id: "my-prs", title: "My PRs", icon: pluginIcon, path: "my-prs", component: Dashboard });
});
