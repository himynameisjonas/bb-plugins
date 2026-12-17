import { useEffect, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { groupsSchema, type Groups } from "./groups";
import type { rpcContract } from "./server";

type Row = { name: string; fallback: boolean; authors: string; repos: string };
const split = (s: string) => s.split(/[,\s]+/).filter(Boolean);
const editable = (groups: Groups) => groups.map(g => ({ ...g, authors: g.authors.join(", "), repos: g.repos.join(", ") }));

export function Settings() {
  const rpc = useRpc<typeof rpcContract>();
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState("");
  const [state, setState] = useState<"clean" | "dirty" | "saving" | "saved">("clean");
  useEffect(() => {
    let active = true;
    rpc.call("settings").then(result => {
      if (active) setRows(editable(result));
    }, () => { if (active) setError("Couldn’t load review groups."); });
    return () => { active = false; };
  }, [rpc]);

  if (!rows) return <p role="status">{error || "Loading groups…"}</p>;
  const change = (next: Row[]) => {
    setRows(next);
    setError("");
    setState("dirty");
  };
  const update = (index: number, patch: Partial<Row>) =>
    change(rows.map((r, i) => i === index ? { ...r, ...patch } : r));

  async function save() {
    const result = groupsSchema.safeParse(rows?.map(row => ({
      ...row, authors: row.fallback ? [] : split(row.authors).map(a => a.replace(/^@/, "")), repos: split(row.repos),
    })));
    if (!result.success) {
      const issue = result.error.issues[0];
      setError((typeof issue.path[0] === "number" ? "Group " + (issue.path[0] + 1) + " · " : "") + issue.message);
      return;
    }
    setState("saving");
    try {
      setRows(editable(await rpc.call("save_settings", result.data)));
      setState("saved");
      setError("");
    } catch {
      setError("Couldn’t save groups. Try again.");
      setState("dirty");
    }
  }

  return <form className="rrq-settings" onSubmit={e => { e.preventDefault(); void save(); }}>
    <p>With no groups you see all reviews. Add groups to show only matching requests. Each tab matches any listed author or repository. Separate entries with commas.</p>
    <fieldset disabled={state === "saving"}>
      {rows.map((row, i) => <div key={i} className="rrq-rule">
        <label>Tab name<input value={row.name} placeholder="Libraries" maxLength={48} onChange={e => update(i, { name: e.target.value })} /></label>
        <label>Include<select value={row.fallback ? "other" : "matches"} onChange={e => update(i, { fallback: e.target.value === "other" })}>
          <option value="matches">Matching requests</option>
          <option value="other" disabled={!row.fallback && rows.some(r => r.fallback)}>Unmatched requests</option>
        </select></label>
        {!row.fallback && <label>Authors<input value={row.authors} placeholder="@octocat" onChange={e => update(i, { authors: e.target.value })} /></label>}
        <label>{row.fallback ? "Except repositories" : "Repositories"}<input value={row.repos} placeholder="owner/repository" onChange={e => update(i, { repos: e.target.value })} /></label>
        <div className="rrq-actions">
          <button type="button" disabled={!i} onClick={() => {
            const next = [...rows];
            [next[i - 1], next[i]] = [next[i], next[i - 1]];
            change(next);
          }}>Move up</button>
          <button type="button" onClick={() => change(rows.filter((_, n) => n !== i))}>Remove</button>
        </div>
      </div>)}
      <div className="rrq-actions">
        <button type="button" disabled={rows.length >= 8} onClick={() => change([...rows, { name: "", fallback: false, authors: "", repos: "" }])}>Add group</button>
        <button type="submit" disabled={state !== "dirty"}>Save groups</button>
        <span role="status">{state === "saved" ? "Saved" : state === "saving" ? "Saving…" : ""}</span>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}
