import { Settings } from "./settings";
import { Review, ReviewButton } from "./review";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { Pull, Snapshot } from "./model";
import type { rpcContract } from "./server";
import type { ThreadLink } from "./threads";
import {
  keepSnoozes,
  readSnoozes,
  snoozeUntilUpdate,
  writeSnoozes,
  type SnoozeAction,
  type Snoozes,
} from "./snooze";
import { Panel } from "./panel";
import "./app.css";

const pluginIcon = "review-requests/pull-request";

const day = 86_400_000;
const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const refreshDateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

function relativeAge(iso: string, now: number) {
  const hours = Math.max(0, Math.floor((now - Date.parse(iso)) / 3_600_000));
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (hours >= 24 * 365) return `${Math.floor(hours / (24 * 365))}y ago`;
  if (hours >= 24) return `${Math.floor(hours / 24)}d ago`;
  if (hours) return `${hours}h ago`;
  return minutes ? `${minutes}m ago` : "Just now";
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
  const age =
    seconds < 60
      ? `${seconds}s`
      : seconds < 3600
        ? `${Math.floor(seconds / 60)}min`
        : seconds < 86_400
          ? `${Math.floor(seconds / 3600)}h`
          : `${Math.floor(seconds / 86_400)}d`;
  return (
    <time
      className="rrq-refresh-age"
      dateTime={updatedAt}
      title={refreshDateFormat.format(new Date(updatedAt))}
      aria-label={`Refreshed ${age} ago`}
    >
      {age} ago
    </time>
  );
}

function Dashboard() {
  const rpc = useRpc<typeof rpcContract>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const inFlight = useRef(false);
  const queued = useRef(false);

  const refresh = useCallback(
    async (force: boolean) => {
      if (inFlight.current) { queued.current = true; return; }
      inFlight.current = true;
      if (force) setBusy(true);
      try {
        const result = await rpc.call("list", { refresh: force });
        setSnapshot(result);
        setError(
          result.refreshFailed
            ? "Couldn’t refresh review requests from GitHub."
            : "",
        );
      } catch {
        setError("Couldn’t load review requests from GitHub.");
      } finally {
        inFlight.current = false;
        if (queued.current) { queued.current = false; void refresh(false); }
        if (force) setBusy(false);
        setNow(Date.now());
      }
    },
    [rpc],
  );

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

  const refreshControls = (
    <div className="flex refresh">
      {snapshot && <RefreshAge updatedAt={snapshot.updatedAt} />}
      <button
        aria-label="Refresh"
        title="Refresh"
        disabled={busy}
        onClick={() => void refresh(true)}
      >
        <Icon name="RotateCcw" />
      </button>
    </div>
  );
  return (
    <div className="rrq-page">
      {error && (
        <div role="alert" className="notice">
          {error} {snapshot && "Showing the last successful refresh."}
        </div>
      )}
      {snapshot?.truncated && (
        <small>
          Showing matches from the 200 most recently updated requests.
        </small>
      )}
      {snapshot ? (
        <PullList
          key={snapshot.login}
          data={snapshot}
          now={now}
          refreshControls={refreshControls}
        />
      ) : (
        <header>
          {!error && "Loading requests…"}
          {refreshControls}
        </header>
      )}
    </div>
  );
}
function PullList({
  data,
  now,
  refreshControls,
}: {
  data: Snapshot;
  now: number;
  refreshControls: React.ReactNode;
}) {
  const storageKey = `review-requests/snoozes/${data.login}`;
  const rpc = useRpc<typeof rpcContract>();
  const [related, setRelated] = useState<Record<string, ThreadLink[]>>({});
  useEffect(() => {
    let cancelled = false;
    rpc.call("related_threads").then(
      (found) => {
        if (!cancelled) setRelated(found);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [data, rpc]);
  const [snoozes, setSnoozes] = useState(() => readSnoozes(storageKey));
  const [later, setLater] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const tabs = data.tabs ?? [];
  const groups = [["", tabs.length ? "All groups" : "All reviews"], ...tabs.map(name => [name, name])];
  const [selectedGroup, setGroup] = useState("");
  const group = tabs.includes(selectedGroup) ? selectedGroup : "";
  const readKey = "review-requests/read/" + data.login;
  const [read, setRead] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(readKey) || "{}") ?? {};
    } catch {
      return {};
    }
  });
  function markRead(pr: Pull) {
    const next = { ...read, [pr.id]: pr.updatedAt };
    setRead(next);
    try {
      localStorage.setItem(readKey, JSON.stringify(next));
    } catch {}
  }
  const [search, setSearch] = useState("");

  const searchInput = useRef<HTMLInputElement>(null);

  const [notice, setNotice] = useState("");

  useEffect(() => {
    const key = storageKey + "/imported";
    const controller = new AbortController();
    async function importDashboard() {
      if (localStorage.getItem(key)) return;
      const response = await fetch(
        "/api/v1/plugins/pr-dashboard/http/state/seen",
        { signal: controller.signal },
      );
      if (!response.ok) return;
      const { data: legacy } = await response.json();
      if (!legacy || controller.signal.aborted) return;
      const saved = readSnoozes(storageKey);
      const seen: Record<string, string> = {};
      for (const pr of data.pulls) {
        const previous = legacy.snoozed?.[pr.id];
        if (
          !saved[pr.id] &&
          previous &&
          !previous.off &&
          previous.sha === pr.head &&
          Date.parse(previous.at) >= Date.parse(pr.updatedAt)
        ) {
          saved[pr.id] = snoozeUntilUpdate(pr, data.updatedAt);
        }
        const entry = legacy.prs?.[pr.id];
        if (
          entry?.sha === pr.head &&
          Date.parse(entry.at) >= Date.parse(pr.updatedAt)
        )
          seen[pr.id] = pr.updatedAt;
      }
      writeSnoozes(storageKey, saved);
      setSnoozes(saved);
      const merged = {
        ...seen,
        ...JSON.parse(localStorage.getItem(readKey) || "{}"),
      };
      setRead(merged);
      localStorage.setItem(readKey, JSON.stringify(merged));
      localStorage.setItem(key, "1");
    }
    void importDashboard().catch(() => {});
    return () => controller.abort();
  }, [storageKey, readKey, data]);

  function clearSearch() {
    setSearch("");
    searchInput.current?.focus();
  }
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey) setSnoozes(readSnoozes(storageKey));
    };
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
    else if (action === "update")
      next[pr.id] = snoozeUntilUpdate(pr, data.updatedAt);
    else next[pr.id] = Date.now() + (action === "day" ? day : 7 * day);
    setSnoozes(next);
    writeSnoozes(storageKey, next);
    setNotice(`#${pr.number} ${messages[action]}.`);
  }

  const [tab, setTab] = useState(0);
  const [menu, setMenu] = useState(false);
  const [show, setShow] = useState(false);
  const [undo, setUndo] = useState<Pull>();
  const [unread, setUnread] = useState(false);
  const root = useRef<HTMLElement>(null);
  const terms = search.toLowerCase().trim().split(/\s+/);
  const searched = data.pulls.filter((p) => {
    const text = [p.repo, p.author, p.title, "#" + p.number]
      .join(" ")
      .toLowerCase();
    return terms.every((t) => text.includes(t));
  });
  const scoped = searched.filter((p) => !group || p.groups?.includes(group));
  const counted = searched.filter((p) =>
    later
      ? currentSnoozes[p.id]
      : !currentSnoozes[p.id] && (!unread || read[p.id] !== p.updatedAt),
  );
  function chooseGroup(id: string) {
    setGroup(id);
    setMenu(false);
    if (unread) setSelected(null);
  }
  const awake = scoped.filter((p) => !currentSnoozes[p.id]);
  const sleeping = scoped.filter((p) => currentSnoozes[p.id]);
  const queue = (later ? sleeping : awake).filter(
    (p) => !unread || read[p.id] !== p.updatedAt || selected === p.id,
  );
  const sections = later
    ? [{ label: "Snoozed", items: queue }]
    : [
        { label: "Back for review", items: queue.filter((p) => p.previous) },
        { label: "First review", items: queue.filter((p) => !p.previous) },
      ];
  const visible = sections.flatMap((s) => s.items);
  const current = visible.find((p) => p.id === selected) ?? visible[0];
  const index = visible.indexOf(current);
  useEffect(() => {
    setSelected(current?.id ?? null);
    setMenu(false);
    setTab(0);
    root.current
      ?.querySelector(".item.selected")
      ?.scrollIntoView({ block: "nearest" });
  }, [current?.id]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      setNotice("");
      setUndo(undefined);
    }, 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  function pick(p: Pull | undefined) {
    if (!p) return;
    setSelected(p.id);
    setShow(false);
    setTab(0);
    setMenu(false);
    markRead(p);
  }
  function change(action: SnoozeAction) {
    if (!current) return;
    setUndo(action === "clear" ? undefined : current);
    snooze(current, action);
    setSelected(visible[index + 1]?.id ?? visible[index - 1]?.id ?? null);
    setMenu(false);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector(".rrq-page dialog[open]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (e.key === "Escape") {
        setMenu(false);
        setShow(false);
        return;
      }
      if (
        (e.target as HTMLElement)?.closest(
          "input,textarea,select,[contenteditable=true],[role=dialog]",
        )
      )
        return;
      if (!root.current?.getClientRects().length) return;
      if (
        e.target instanceof HTMLElement &&
        e.target !== document.body &&
        !root.current.parentElement?.contains(e.target)
      )
        return;
      if (/^[1-9]$/.test(e.key) && Number(e.key) <= groups.length) {
        e.preventDefault();
        chooseGroup(groups[Number(e.key) - 1][0]);
        return;
      }
      switch (e.key) {
        case "j":
          pick(visible[index + 1]);
          break;
        case "k":
          pick(visible[index - 1]);
          break;
        case "f":
          setTab(tab === 1 ? 0 : 1);
          setShow(false);
          break;
        case "s":
          if (!later && current) {
            setMenu(!menu);
            setShow(false);
          }
          break;
        case "/":
          setShow(true);
          requestAnimationFrame(() => searchInput.current?.focus());
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest("#rrq-menu,.snooze"))
        setMenu(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menu]);
  function reset() {
    setGroup("");
    setLater(false);
    setUnread(false);
    clearSearch();
  }
  return (
    <>
      <header>
        <h1>Reviews requested</h1>
        <button className="mobile" onClick={() => setShow(!show)}>
          {show ? "Brief" : "Queue"}
        </button>
        <nav className="review-groups" aria-label="Review groups">
          {groups.map(([id, label], i) => {
            const count = id
              ? counted.filter((p) => p.groups?.includes(id)).length
              : counted.length;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={group === id}
                aria-keyshortcuts={String(i + 1)}
                title={label + " · " + (i + 1)}
                onClick={() => chooseGroup(id)}
              >
                {label}
                <span>{count}</span>
              </button>
            );
          })}
        </nav>
        {refreshControls}
        <span className="counter muted">
          {index + 1} of {visible.length}
        </span>
        <button
          aria-label="Previous request"
          disabled={index <= 0}
          onClick={() => pick(visible[index - 1])}
        >
          <Icon name="ChevronLeft" />
        </button>
        <button
          aria-label="Next request"
          disabled={!visible[index + 1]}
          onClick={() => pick(visible[index + 1])}
        >
          <Icon name="ChevronRight" />
        </button>
      </header>
      <main className={show || !current ? "show" : ""} ref={root}>
        <aside>
          <label className="search">
            <Icon name="Search" />
            <input
              ref={searchInput}
              value={search}
              type="search"
              aria-label="Search requests"
              placeholder="Search title, author or repo"
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") pick(current);
                if (e.key === "Escape") {
                  e.stopPropagation();
                  clearSearch();
                }
              }}
            />
            <kbd>/</kbd>
          </label>
          <div className="rail">
            {["Queue", "Unread", "Snoozed"].map((name, i) => (
              <button
                key={i}
                className={(later ? 2 : unread ? 1 : 0) === i ? "on" : ""}
                onClick={() => {
                  setLater(i === 2);
                  setUnread(i === 1);
                  setSelected(null);
                }}
              >
                {name}{" "}
                {
                  [
                    awake.length,
                    awake.filter((p) => read[p.id] !== p.updatedAt).length,
                    sleeping.length,
                  ][i]
                }
              </button>
            ))}
          </div>
          <div className="queue">
            {sections.map(
              (s) =>
                s.items.length > 0 && (
                  <section key={s.label}>
                    <div className="section">
                      {s.label} · {s.items.length}
                    </div>
                    {s.items.map((p) => {
                      const sleep = currentSnoozes[p.id];
                      return (
                        <button
                          key={p.id}
                          data-number={p.number}
                          data-url={p.url}
                          aria-current={current === p}
                          className={
                            "item " + (current === p ? "selected" : "")
                          }
                          onClick={(e) => {
                            if (
                              document.querySelector(".rrq-page dialog[open]")
                            )
                              return;
                            if (e.metaKey || e.ctrlKey) {
                              window.open(
                                p.url,
                                "_blank",
                                "noopener,noreferrer",
                              );
                              markRead(p);
                            } else pick(p);
                          }}
                        >
                          <span className="meta">
                            {read[p.id] !== p.updatedAt && (
                              <span className="dot" title="Unread" />
                            )}
                            {p.repo.split("/")[1]} #{p.number}
                            <span className="push">{p.author}</span>
                          </span>
                          <strong>{p.title}</strong>
                          <small>
                            {sleep
                              ? typeof sleep === "number"
                                ? "Until " + dateFormat.format(sleep)
                                : "Until updated"
                              : p.previous
                                ? p.previous.sha === p.head
                                  ? "Same revision"
                                  : p.previous.state === "APPROVED"
                                    ? "Updated since approval"
                                    : "Updated since review"
                                : p.changedFiles +
                                  " file" +
                                  (p.changedFiles === 1 ? "" : "s") +
                                  " · +" +
                                  p.additions +
                                  " −" +
                                  p.deletions}{" "}
                            · {relativeAge(p.updatedAt, now)}
                          </small>
                        </button>
                      );
                    })}
                  </section>
                ),
            )}
            {!current && (
              <div className="empty muted">
                No matching requests
                <br />
                <button className="plain" onClick={reset}>
                  Show full queue
                </button>
              </div>
            )}
          </div>
          <div className="keyline">
            <kbd>J</kbd>
            <kbd>K</kbd> Move <kbd>F</kbd> Files <kbd>S</kbd> Snooze
          </div>
        </aside>
        {current ? (
          <Review
            key={current.id + current.head}
            pr={current}
            login={data.login}
            posted={(message) => {
              setUndo(undefined);
              setNotice(message);
            }}
          >
            <div className="workspace">
              <Panel
                version={data.updatedAt}
                key={current.id}
                pr={current}
                login={data.login}
                threads={related[current.id] ?? []}
                tab={tab}
                setTab={(t) => {
                  markRead(current);
                  setTab(t);
                }}
                markRead={() => markRead(current)}
              />
              <footer>
                <ReviewButton />
                <a
                  className="rightlink"
                  title="Open files on GitHub"
                  href={current.url + "/files"}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => markRead(current)}
                >
                  GitHub <Icon name="ArrowUpRight" />
                </a>
                {later ? (
                  <button onClick={() => change("clear")}>Unsnooze</button>
                ) : (
                  <button
                    className="snooze"
                    aria-expanded={menu}
                    onClick={() => setMenu(!menu)}
                  >
                    Snooze <Icon name="ChevronDown" />
                  </button>
                )}
                {menu && !later && (
                  <div id="rrq-menu">
                    <button onClick={() => change("day")}>1 day</button>
                    <button onClick={() => change("week")}>1 week</button>
                    <button onClick={() => change("update")}>
                      Until updated
                    </button>
                  </div>
                )}
                {visible[index + 1] && (
                  <button
                    className="plain push"
                    aria-label="Next request"
                    onClick={() => pick(visible[index + 1])}
                  >
                    Next request <Icon name="ChevronRight" />
                  </button>
                )}
              </footer>
            </div>
          </Review>
        ) : (
          <div className="empty">No requests in this view</div>
        )}
      </main>
      {notice && (
        <div role="status" id="rrq-toast">
          {notice}
          {undo && currentSnoozes[undo.id] && (
            <button
              onClick={() => {
                snooze(undo, "clear");
                setUndo(undefined);
                setLater(false);
                setUnread(false);
                pick(undo);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </>
  );
}
export default definePluginApp((app) => {
  app.slots.settingsSection({ id: "groups", title: "Review groups", component: Settings });
  app.slots.navPanel({
    id: "review-requests",
    title: "Reviews requested",
    icon: pluginIcon,
    path: "review-requests",
    component: Dashboard,
  });
});
