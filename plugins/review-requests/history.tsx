import { useEffect, useState } from "react";
import { useRpc, experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import type { Activity, ActivityEvent } from "./activity";
import type { Details } from "./details";
import type { Pull } from "./model";

const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const labels = {
  approved: "Approved",
  changes: "Changes requested",
  commented: "Commented",
  requested: "Requested",
};
export function Status({
  pr,
  show,
}: {
  pr: Pull;
  show: (filter: string) => void;
}) {
  return (
    <div className="review-status">
      <button className={pr.ci} onClick={() => show("Checks")}>
        CI {pr.ci === "none" ? "not reported" : pr.ci}
      </button>
      {pr.reviewers.map((r) => (
        <button
          key={r.login}
          onClick={() => show("Discussion")}
          className={r.state}
          title={r.login + " · " + labels[r.state]}
        >
          <b>
            {r.login}
            {r.bot ? " (bot)" : ""}
          </b>{" "}
          {labels[r.state]}
          {r.requested && r.state !== "requested" ? " · Requested again" : ""}
        </button>
      ))}
    </div>
  );
}
function Message({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  if (!text) return null;
  return (
    <div className="event-text">
      {full ? text : text.slice(0, 420)}
      {text.length > 420 && (
        <button className="plain" onClick={() => setFull(!full)}>
          {full ? "Show less" : "… More"}
        </button>
      )}
    </div>
  );
}
export function History({
  pr,
  details,
  commitsOnly,
  initial,
  version,
}: {
  pr: Pull;
  details?: Details;
  commitsOnly: boolean;
  initial: string;
  version: string;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [filter, setFilter] = useState(initial);
  const [feed, setFeed] = useState<Activity>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (commitsOnly) return;
    let cancel = false;
    setFailed(false);
    rpc.call("activity", { id: pr.id, head: pr.head }).then(
      (result) => {
        if (!cancel) setFeed(result);
      },
      () => {
        if (!cancel) setFailed(true);
      },
    );
    return () => {
      cancel = true;
    };
  }, [rpc, pr.id, pr.head, attempt, commitsOnly, version]);
  const commits: ActivityEvent[] = (details?.commits ?? []).map((c) => ({
    kind: "commit",
    at: c.commit.author?.date ?? "",
    who: c.author?.login ?? c.commit.author?.name ?? "Unknown",
    text: c.commit.message,
    action: "committed " + c.sha.slice(0, 7),
    url: pr.url + "/commits/" + c.sha,
  }));
  const events = commitsOnly
    ? [...commits].reverse()
    : [...(feed?.events ?? []), ...commits]
        .filter(
          (e) =>
            filter === "All" ||
            (filter === "Checks"
              ? e.kind === "check"
              : e.kind === "review" || e.kind === "comment"),
        )
        .sort((a, b) => b.at.localeCompare(a.at));
  const partial =
    details &&
    (!details.commits || details.commits.length < details.commitCount);
  return (
    <div className="history">
      <div className="flex">
        {commitsOnly ? (
          <h3>Commits</h3>
        ) : (
          ["All", "Discussion", "Checks"].map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))
        )}
        <a
          className="push"
          href={
            pr.url +
            (commitsOnly ? "/commits" : filter === "Checks" ? "/checks" : "")
          }
          target="_blank"
          rel="noreferrer"
        >
          GitHub <Icon name="ArrowUpRight" />
        </a>
      </div>
      {!commitsOnly && failed && (
        <div role="alert">
          Couldn’t refresh activity.{" "}
          <button onClick={() => setAttempt(attempt + 1)}>Retry</button>
        </div>
      )}
      {(partial || feed?.partial) && (
        <div className="notice">
          Some activity is omitted. See GitHub for the complete history.
        </div>
      )}
      {!commitsOnly && !feed && !failed && (
        <p role="status">Loading activity…</p>
      )}
      {!events.length && (commitsOnly ? details?.commits : feed) && (
        <p>No entries here yet.</p>
      )}
      {events.map((event, i) => (
        <div className="event" key={event.url + event.at + i}>
          <div className="flex">
            <strong>{event.who}</strong>
            <span
              className={
                event.action === "approved" || event.action === "success"
                  ? "passed"
                  : /fail|requested changes|error/.test(event.action)
                    ? "failed"
                    : ""
              }
            >
              {event.action}
            </span>
            <a
              className="push"
              target="_blank"
              rel="noreferrer"
              href={event.url}
              title={event.at}
            >
              {event.at ? date.format(new Date(event.at)) : "Open"}{" "}
              <Icon name="ArrowUpRight" />
            </a>
          </div>
          {event.location && (
            <small>
              {event.location} · {event.status}
            </small>
          )}
          <Message text={event.text} />
        </div>
      ))}
    </div>
  );
}
