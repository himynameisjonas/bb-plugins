import { useEffect, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { queuesSchema, type Queues } from "./queues";
import type { rpcContract } from "./server";

export function Settings() {
  const rpc = useRpc<typeof rpcContract>();
  const [rows, setRows] = useState<Queues>();
  const [error, setError] = useState("");
  const [state, setState] = useState<"clean" | "dirty" | "saving" | "saved">("clean");
  useEffect(() => {
    let active = true;
    rpc.call("settings").then(result => {
      if (active) setRows(result);
    }, () => { if (active) setError("Couldn’t load merge queues."); });
    return () => { active = false; };
  }, [rpc]);
  if (!rows) return <p role="status">{error || "Loading queues…"}</p>;
  const change = (next: Queues) => {
    setRows(next);
    setError("");
    setState("dirty");
  };
  async function save() {
    const result = queuesSchema.safeParse(rows);
    if (!result.success) {
      const issue = result.error.issues[0];
      setError((typeof issue.path[0] === "number" ? "Row " + (issue.path[0] + 1) + " · " : "") + issue.message);
      return;
    }
    setState("saving");
    try {
      setRows(await rpc.call("save_settings", result.data));
      setState("saved");
      setError("");
    } catch {
      setError("Couldn’t save merge queues. Try again.");
      setState("dirty");
    }
  }
  return <form className="mpr-settings" onSubmit={e => { e.preventDefault(); void save(); }}>
    <p>Show “Ready to enqueue” for approved PRs with passing checks when GitHub blocks direct merges to these branches. This label never queues a PR.</p>
    <fieldset disabled={state === "saving"}>
      {rows.map((row, i) => <div className="mpr-rule" key={i}>
        <label>Repository<input value={row.repo} placeholder="owner/repository" onChange={e => change(rows.map((r, n) => n === i ? { ...r, repo: e.target.value } : r))} /></label>
        <label>Target branch<input value={row.branch} placeholder="main" onChange={e => change(rows.map((r, n) => n === i ? { ...r, branch: e.target.value } : r))} /></label>
        <button type="button" onClick={() => change(rows.filter((_, n) => n !== i))}>Remove</button>
      </div>)}
      <div className="mpr-actions">
        <button type="button" disabled={rows.length >= 100} onClick={() => change([...rows, { repo: "", branch: "main" }])}>Add branch</button>
        <button type="submit" disabled={state !== "dirty"}>Save branches</button>
        <span role="status">{state === "saved" ? "Saved" : state === "saving" ? "Saving…" : ""}</span>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}
