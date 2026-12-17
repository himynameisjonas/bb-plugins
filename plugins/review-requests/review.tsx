import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import type { Pull } from "./model";
import type { LineComment, ReviewInput } from "./submit";
type Draft = { body: string; comments: LineComment[] };
type Place = Omit<LineComment, "body">;
export const sameLine = (a: Place, b: Place) =>
  a.path === b.path && a.side === b.side && a.line === b.line;
const empty: Draft = { body: "", comments: [] };
const Context = createContext<{ draft: Draft; open: (place?: Place) => void }>({
  draft: empty,
  open: () => {},
});
export const useReview = () => useContext(Context);
export function ReviewButton() {
  const { draft, open } = useReview();
  return (
    <button className="primary" onClick={() => open()}>
      Review
      {draft.comments.length
        ? " (" + draft.comments.length + ")"
        : draft.body
          ? " draft"
          : ""}
      …
    </button>
  );
}
export function Review({
  login,
  pr,
  children,
  posted,
}: {
  login: string;
  pr: Pull;
  children: ReactNode;
  posted: (message: string) => void;
}) {
  const key = "review-requests/draft/" + login + "/" + pr.id + "/" + pr.head;
  const [draft, setDraft] = useState<Draft>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null") ?? empty;
    } catch {
      return empty;
    }
  });
  const [failed, setFailed] = useState(false);
  const [place, setPlace] = useState<Place>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<ReviewInput["event"]>("COMMENT");
  const rpc = useRpc<typeof rpcContract>();
  const dialog = useRef<HTMLDialogElement>(null);
  function save(next: Draft) {
    setDraft(next);
    try {
      if (next.comments.length || next.body)
        localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  function open(line?: Place) {
    setError("");
    setAction("COMMENT");
    setPlace(line);
    if (line && !draft.comments.some((c) => sameLine(c, line)))
      save({ ...draft, comments: [...draft.comments, { ...line, body: "" }] });
    dialog.current?.showModal();
    requestAnimationFrame(() =>
      dialog.current?.querySelector("textarea")?.focus(),
    );
  }
  const close = () => dialog.current?.close();
  useEffect(
    () => () => {
      dialog.current?.close();
    },
    [],
  );
  async function submit() {
    if (busy || place) return;
    setBusy(true);
    setError("");
    try {
      const result = await rpc.call("publish_review", {
        id: pr.id,
        head: pr.head,
        login,
        event: action,
        body: draft.body,
        comments: draft.comments,
      });
      if (!result.url) {
        setError(result.error ?? "Check GitHub before retrying.");
        return;
      }
      save(empty);
      close();
      posted("Review posted on " + pr.repo + " #" + pr.number);
    } catch {
      setError("Couldn’t confirm the review. Check GitHub before retrying.");
    } finally {
      setBusy(false);
    }
  }
  const invalid =
    draft.comments.some((c) => !c.body.trim()) ||
    (!draft.body.trim() &&
      (action === "REQUEST_CHANGES" ||
        (action === "COMMENT" && !draft.comments.length)));
  const actions = [
    ["COMMENT", "Comment"],
    ["APPROVE", "Approve"],
    ["REQUEST_CHANGES", "Request changes"],
  ] as const;
  return (
    <Context.Provider value={{ draft, open }}>
      {children}
      <dialog
        ref={dialog}
        className="review-dialog"
        aria-label="Review pull request"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => {
          setPlace(undefined);
          if (draft.comments.some((c) => !c.body.trim()))
            save({
              ...draft,
              comments: draft.comments.filter((c) => c.body.trim()),
            });
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <h3>{place ? "Line comment" : "Submit a review"}</h3>
        <div className="muted">
          {pr.repo} #{pr.number} · {pr.head.slice(0, 7)} · @{login}
        </div>
        <strong>{pr.title}</strong>
        {!place && (
          <>
            <div className="review-actions">
              {actions.map(([event, label]) => (
                <button
                  key={event}
                  disabled={busy}
                  aria-pressed={event === action}
                  onClick={() => setAction(event)}
                >
                  {label}
                </button>
              ))}
            </div>
            <textarea
              disabled={busy}
              aria-label="Review message"
              maxLength={65000}
              placeholder={
                action === "APPROVE"
                  ? "Optional approval message"
                  : "Leave a review message…"
              }
              value={draft.body}
              onChange={(e) => save({ ...draft, body: e.target.value })}
            />
          </>
        )}
        {draft.comments.map((c, i) =>
          place && !sameLine(place, c) ? null : (
            <div className="review-line" key={i}>
              <div className="flex">
                <code>
                  {c.path}:{c.line} · {c.side === "LEFT" ? "old" : "new"}
                </code>
                <button
                  className="plain push"
                  disabled={busy}
                  onClick={() => {
                    save({
                      ...draft,
                      comments: draft.comments.filter((_, j) => i !== j),
                    });
                    if (place) close();
                  }}
                >
                  Remove
                </button>
              </div>
              <textarea
                aria-label="Line comment"
                placeholder="Comment on this line…"
                disabled={busy}
                maxLength={65000}
                value={c.body}
                onChange={(e) =>
                  save({
                    ...draft,
                    comments: draft.comments.map((entry, j) =>
                      i === j ? { ...entry, body: e.target.value } : entry,
                    ),
                  })
                }
              />
            </div>
          ),
        )}
        <small>
          {failed
            ? "Local saving failed. Copy your draft before leaving."
            : place
              ? "Saved locally until you submit the review."
              : "Only this review and the line comments shown here will be posted to GitHub."}
        </small>
        {error && (
          <div className="notice" role="alert">
            {error}
          </div>
        )}
        <div className="flex end">
          {place ? (
            <button className="primary" onClick={close}>
              Done
            </button>
          ) : (
            <>
              <button disabled={busy} onClick={close}>
                Close
              </button>
              <button
                className="primary publish"
                disabled={busy || invalid}
                onClick={submit}
              >
                {busy
                  ? "Posting…"
                  : action === "APPROVE"
                    ? "Approve on GitHub"
                    : action === "COMMENT"
                      ? "Post comment"
                      : "Request changes on GitHub"}
              </button>
            </>
          )}
        </div>
      </dialog>
    </Context.Provider>
  );
}
