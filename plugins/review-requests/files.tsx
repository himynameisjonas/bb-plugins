import { useState } from "react";
import type { Details } from "./details";
import { numberedLines } from "./lines";
import { sameLine, useReview } from "./review";
type File = Details["files"][number];
function Code({ file, delta }: { file: File; delta: boolean }) {
  const { draft, open } = useReview();
  if (!file.patch)
    return (
      <div className="file">
        Preview unavailable. Open the full diff on GitHub.
      </div>
    );
  return (
    <pre className="numbered">
      {numberedLines(file.patch).map((row, i) => {
        const line = row.new ?? row.old;
        const place = {
          path: file.filename,
          side: row.new ? ("RIGHT" as const) : ("LEFT" as const),
          line: line ?? 0,
        };
        const comment =
          !delta && line && draft.comments.find((c) => sameLine(c, place));
        return (
          <div key={i} className={row.kind}>
            <span className="gutter">
              <span>{row.old}</span>
              <span>{row.new}</span>
              {!delta && line ? (
                <button
                  aria-label={"Comment on " + place.side + " line " + line}
                  title="Draft line comment"
                  className={comment ? "has-comment" : ""}
                  onClick={() => open(place)}
                >
                  {comment ? "●" : "+"}
                </button>
              ) : (
                <span />
              )}
            </span>
            <span>{row.text}</span>
          </div>
        );
      })}
    </pre>
  );
}
export function Files({
  files,
  target,
  delta,
  storageKey,
}: {
  files: File[];
  target: string;
  delta: boolean;
  storageKey: string;
}) {
  const [filter, setFilter] = useState("");
  const [wrap, setWrap] = useState(false);
  const [hide, setHide] = useState(false);
  const [expanded, setExpanded] = useState(
    () => new Set([target || files[0]?.filename]),
  );
  const [viewed, setViewed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(storageKey) || "[]"));
    } catch {
      return new Set();
    }
  });
  const visible = files.filter(
    (f) =>
      (!hide || !viewed.has(f.filename)) &&
      f.filename.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  function change(file: string) {
    const next = new Set(viewed);
    if (next.has(file)) next.delete(file);
    else next.add(file);
    setViewed(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify([...next]));
    } catch {}
  }
  return (
    <div className={wrap ? "diff-files wrap" : "diff-files"}>
      <div className="file-tools">
        <input
          type="search"
          aria-label="Filter files"
          placeholder="Filter files…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          onClick={() => setExpanded(new Set(visible.map((f) => f.filename)))}
        >
          Expand all
        </button>
        <button onClick={() => setExpanded(new Set())}>Collapse all</button>
        <button aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          Wrap lines
        </button>
        <button aria-pressed={hide} onClick={() => setHide(!hide)}>
          Hide viewed
        </button>
        <small>
          {files.filter((f) => viewed.has(f.filename)).length}/{files.length}{" "}
          viewed
        </small>
      </div>
      {!visible.length && <p>No files match these filters.</p>}
      {visible.map((f) => {
        const name = f.filename,
          isOpen = expanded.has(name);
        return (
          <section className="diff-file" key={name}>
            <div className="file-head">
              <button
                aria-expanded={isOpen}
                onClick={() => {
                  const next = new Set(expanded);
                  if (isOpen) next.delete(name);
                  else next.add(name);
                  setExpanded(next);
                }}
              >
                <span>{isOpen ? "▾" : "▸"}</span>
                <code>{name}</code>{" "}
                <small>
                  {f.status} · +{f.additions} −{f.deletions}
                </small>
              </button>
              <label>
                <input
                  type="checkbox"
                  checked={viewed.has(name)}
                  onChange={() => change(name)}
                />{" "}
                Viewed
              </label>
            </div>
            {isOpen && <Code file={f} delta={delta} />}
          </section>
        );
      })}
    </div>
  );
}
