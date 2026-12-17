import { Files } from "./files";
import { History, Status } from "./history";
import { useEffect, useRef, useState } from "react";
import {
  experimental_Icon as Icon,
  useBbNavigate,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import type { Details } from "./details";
import type { Pull } from "./model";
import type { ThreadLink } from "./threads";

type File = Details["files"][number];
function Patch({ file }: { file: File }) {
  if (!file.patch)
    return (
      <div className="file">
        Preview unavailable. Open the full diff on GitHub.
      </div>
    );
  return (
    <pre>
      {file.patch.split("\n").map((line, i) => (
        <div
          key={i}
          className={
            line.startsWith("+")
              ? "add"
              : line.startsWith("-")
                ? "del"
                : line.startsWith("@@")
                  ? "hunk"
                  : ""
          }
        >
          {line || " "}
        </div>
      ))}
    </pre>
  );
}

function Notes({ storageKey }: { storageKey: string }) {
  const [failed, setFailed] = useState(false);
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(storageKey) ?? "";
    } catch {
      return "";
    }
  });
  return (
    <>
      <h3>Private notes</h3>
      <p className="muted">
        Saved in this browser for this PR. Nothing is sent to GitHub.
      </p>
      <textarea
        aria-label="Private notes"
        placeholder="Questions to follow up on…"
        value={value}
        onChange={(e) => {
          const text = e.target.value;
          setValue(text);
          try {
            localStorage.setItem(storageKey, text);
            setFailed(false);
          } catch {
            setFailed(true);
          }
        }}
      />
      {failed && (
        <div role="alert">
          Couldn’t save. Copy these notes before leaving this tab.
        </div>
      )}
    </>
  );
}

function rank(f: File) {
  if (/(^|\/)(tests?|spec|__tests__)\/|[._](test|spec)\./i.test(f.filename))
    return 1;
  if (/\.md$|lock$|lock\.json$|\.snap$|\.generated\./i.test(f.filename))
    return 2;
  return 0;
}

function suggestion(f: File, files: File[]) {
  const name = f.filename.split("/").pop()!;
  const added =
    f.patch
      ?.split("\n")
      .filter((l) => l.startsWith("+"))
      .map((l) => l.slice(1).trim()) ?? [];
  const tests = added
    .filter((l) => /^(it|test|describe|context)[ (]+["']/.test(l))
    .slice(0, 2);
  const sample = added.find(
    (l) => l.length > 10 && !/^(#|\/\/|import |require )/.test(l),
  );
  if (rank(f) === 1)
    return {
      title: "Check coverage",
      text: tests.length
        ? tests.join(" · ")
        : "Compare the test cases with the behavior changed in the implementation.",
    };
  if (/lock/i.test(name) && rank(f) === 2)
    return {
      title: "Check dependency compatibility",
      text: "Check the runtime requirements and transitive dependencies of the new version.",
    };
  if (f.status === "removed")
    return {
      title: "Check the removal",
      text: "Are there remaining callers or references to " + name + "?",
    };
  if (rank(f) === 2)
    return {
      title: "Check the supporting changes",
      text: "Does " + name + " match the implementation?",
    };
  const hunk = f.patch?.match(/^@@[^\n]*?@@ (.+)$/m)?.[1];
  return {
    title: files.length === 1 ? "Review the change" : "Start with " + name,
    text: hunk
      ? "Check the change in " + hunk.trim()
      : sample
        ? "Added in this change"
        : f.additions +
          " additions and " +
          f.deletions +
          " deletions in " +
          name +
          ".",
    sample: !hunk ? sample?.slice(0, 165) : undefined,
  };
}

function Focus({
  pr,
  files,
  open,
}: {
  pr: Pull;
  files: File[];
  open: (f: File) => void;
}) {
  const ranked = [...files].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      b.additions + b.deletions - a.additions - a.deletions,
  );
  const choices = [
    ranked[0],
    ranked.find((f) => rank(f) > rank(ranked[0])) ?? ranked[1],
  ].filter(Boolean);
  return (
    <>
      {pr.focus.length > 0 && (
        <>
          <h3 className="area">Author’s review notes</h3>
          {pr.focus.map((note, i) => {
            const file =
              files.find((f) => note.includes(f.filename)) ??
              files.find((f) => note.includes(f.filename.split("/").pop()!));
            return (
              <div key={i} className="question">
                <span>{i + 1}</span>
                <div>
                  <p>{note}</p>
                  {file && (
                    <button onClick={() => open(file)}>
                      {file.filename} <Icon name="ChevronRight" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </>
      )}
      {!pr.focus.length && choices.length > 0 && (
        <>
          <h3 className="area">Suggested starting points</h3>
          {choices.map((f, i) => {
            const tip = suggestion(f, files);
            return (
              <div className="question" key={f.filename}>
                <span>{i + 1}</span>
                <div>
                  <strong>{tip.title}</strong>
                  <p>{tip.text}</p>
                  {tip.sample && <code className="sample">{tip.sample}</code>}
                  <button onClick={() => open(f)}>
                    <Icon name="FileText" />
                    {f.filename}
                    <Icon name="ChevronRight" />
                  </button>
                </div>
              </div>
            );
          })}
        </>
      )}
    </>
  );
}

function Comparison({
  pr,
  details,
  open,
}: {
  pr: Pull;
  details: Details;
  open: () => void;
}) {
  const prior = pr.previous;
  if (!prior) return null;
  const { comparison, delta } = details;
  const approved = prior.state === "APPROVED";
  return (
    <>
      <h3>{approved ? "Since your approval" : "Since your review"}</h3>
      {comparison === "none" && <p>No new commits since your review.</p>}
      {comparison === "rewritten" && (
        <div className="notice">
          The branch was rewritten. Comparing the two revisions could include
          unrelated changes. Review the current files together.
        </div>
      )}
      {comparison === "unavailable" && (
        <div className="notice">
          GitHub couldn’t provide a reliable comparison. The Files tab shows the
          full PR.
        </div>
      )}
      {comparison === "replacement" && (
        <div className="box">
          <div className="file">
            <code>{delta[0].filename}</code>
          </div>
          {delta[0].patch?.split("\n").map((l, i) => (
            <div key={i} className={i ? "plus" : "minus"}>
              <span>
                {i ? "Now" : approved ? "You approved" : "You reviewed"}
              </span>
              <code>{l}</code>
            </div>
          ))}
        </div>
      )}
      {comparison === "ahead" && (
        <>
          <p>
            {delta.length
              ? delta.length +
                " " +
                (delta.length === 1 ? "file has" : "files have") +
                " changed since " +
                prior.sha.slice(0, 7) +
                "."
              : "No file changes since your review."}
          </p>
          {delta.length === 1 &&
            delta[0].patch &&
            delta[0].patch.length < 1600 && (
              <div className="box">
                <div className="file">{delta[0].filename}</div>
                <Patch file={delta[0]} />
              </div>
            )}
          {delta.length > 0 && (
            <button className="plain" onClick={open}>
              See only new changes <Icon name="ChevronRight" />
            </button>
          )}
        </>
      )}
      <a
        href={prior.url}
        target="_blank"
        rel="noreferrer"
        className="rightlink"
      >
        Your previous review <Icon name="ArrowUpRight" />
      </a>
    </>
  );
}

type Props = {
  version: string;
  pr: Pull;
  login: string;
  threads: ThreadLink[];
  tab: number;
  setTab: (n: number) => void;
  markRead: () => void;
};
export function Panel({
  version,
  pr,
  login,
  threads,
  tab,
  setTab,
  markRead,
}: Props) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const revision = [pr.head, pr.baseSha, pr.previous?.sha].join("/");
  const [loaded, setLoaded] = useState<{ revision: string; data?: Details }>();
  const [retry, setRetry] = useState(0);
  const [activityFilter, setActivityFilter] = useState("All");
  const [target, setTarget] = useState("");
  const [onlyNew, setOnlyNew] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const details = loaded?.revision === revision ? loaded.data : undefined;
  const failed = loaded?.revision === revision && !details;
  useEffect(() => {
    let canceled = false;
    const timer = setTimeout(() => {
      rpc.call("details", { id: pr.id, head: pr.head, base: pr.baseSha }).then(
        (data) => {
          if (!canceled) setLoaded({ revision, data });
        },
        () => {
          if (!canceled) setLoaded({ revision });
        },
      );
    }, 180);
    return () => {
      canceled = true;
      clearTimeout(timer);
    };
  }, [rpc, revision, pr.id, retry]);
  useEffect(() => {
    const box = scroll.current!;
    box.scrollTop = 0;
    if (tab === 1 && target)
      box
        .querySelector(".file-head button[aria-expanded=true]")
        ?.scrollIntoView({ block: "nearest" });
  }, [tab, target, revision, onlyNew]);
  const delta = onlyNew && details?.comparison === "ahead";
  const files = (delta ? details?.delta : details?.files) ?? [];
  function openFile(f?: File) {
    setTarget(f?.filename ?? "");
    setOnlyNew(!f);
    setTab(1);
  }
  const feedback = failed ? (
    <div className="notice" role="alert">
      Couldn’t load the diff. Refresh the queue if this PR changed.{" "}
      <button
        onClick={() => {
          setLoaded(undefined);
          setRetry(retry + 1);
        }}
      >
        Retry
      </button>
    </div>
  ) : !details ? (
    <div className="muted area" role="status">
      Loading changes…
    </div>
  ) : null;
  return (
    <div className="scroll" ref={scroll}>
      <div className="content">
        <div className="flex">
          <span className="kicker">
            {pr.repo.split("/")[1]} &nbsp; / &nbsp; #{pr.number}
          </span>
          <a
            className="push rightlink"
            onClick={markRead}
            href={pr.url}
            target="_blank"
            rel="noreferrer"
          >
            GitHub <Icon name="ArrowUpRight" />
          </a>
        </div>
        <h2>{pr.title}</h2>
        <div className="meta">
          <b>{pr.author}</b> · {pr.changedFiles}{" "}
          {pr.changedFiles === 1 ? "file" : "files"} · +{pr.additions} −
          {pr.deletions} · <code>{pr.head.slice(0, 7)}</code>
        </div>
        <Status
          pr={pr}
          show={(filter) => {
            setActivityFilter(filter);
            setTab(3);
          }}
        />
        <div className="tabbar">
          {[
            "Review brief",
            "Files (" + pr.changedFiles + ")",
            "Commits" + (details ? " (" + details.commitCount + ")" : ""),
            "Activity",
            "Private notes",
          ].map((label, i) => (
            <button
              key={i}
              className={tab === i ? "on" : ""}
              aria-pressed={tab === i}
              onClick={() => {
                setTarget("");
                setOnlyNew(false);
                setActivityFilter("All");
                setTab(i);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 0 && (
          <>
            {pr.previous && details && (
              <Comparison pr={pr} details={details} open={() => openFile()} />
            )}
            <h3 className={pr.previous ? "area" : ""}>
              From the PR description
            </h3>
            <p>{pr.excerpt || "No summary provided."}</p>
            {feedback}
            {details && <Focus pr={pr} files={details.files} open={openFile} />}
            {threads.length > 0 && (
              <>
                <h3 className="area">Related BB threads</h3>
                {threads.map((t) => (
                  <div key={t.id}>
                    <a href={navigate.experimental_threadHref(t.id)}>
                      {t.title}
                    </a>
                  </div>
                ))}
              </>
            )}
          </>
        )}
        {tab === 1 && (
          <>
            {feedback}
            {details && (
              <div className="flex">
                <small>
                  {delta
                    ? "Since your last review"
                    : "Full PR against " + pr.base}
                </small>
                {details.comparison === "ahead" && (
                  <button
                    className="plain"
                    onClick={() => {
                      setOnlyNew(!delta);
                      setTarget("");
                    }}
                  >
                    {delta ? "Full PR" : "Only new changes"}
                  </button>
                )}
              </div>
            )}
            {!delta && details && files.length < pr.changedFiles && (
              <div className="notice">
                Showing {files.length} of {pr.changedFiles} files. Open GitHub
                to see all files.
              </div>
            )}
            {details && !files.length && <p>No file changes.</p>}
            {delta && <small>Switch to Full PR to add line comments.</small>}
            {details && files.length > 0 && (
              <Files
                key={[revision, delta, target].join("/")}
                files={files}
                target={target}
                delta={delta}
                storageKey={[
                  "review-requests/viewed",
                  login,
                  pr.id,
                  pr.head,
                  delta ? pr.previous?.sha : "full",
                ].join("/")}
              />
            )}
          </>
        )}
        {(tab === 2 || tab === 3) && (
          <>
            {tab === 2 && feedback}
            <History
              key={tab + activityFilter}
              version={version}
              initial={activityFilter}
              commitsOnly={tab === 2}
              details={details}
              pr={pr}
            />
          </>
        )}
        {tab === 4 && (
          <Notes storageKey={"review-requests/notes/" + login + "/" + pr.id} />
        )}
      </div>
    </div>
  );
}
