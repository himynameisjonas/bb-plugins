import { useEffect, useMemo, useState } from "react";
import {
  definePluginApp,
  experimental_useSidebarThreads as useThreads, useComposer, useRealtime, useRpc, useSdk,
  type ComposerSelection,
} from "@get-bb/plugin-sdk/app";
import type { contract } from "./server";
import { linkedProjects, matches, recentProjects, type Project } from "./launcher";
import { useModelShortcut } from "./use-model-shortcut";
import { SuggestSetup } from "./suggest-setup";
import { readCatalog, resolvePreset, supports, type Preset } from "./catalog";
import { modelRouting } from "./model-shortcut";
import { useCatalog, useRefresh } from "./use-catalog";
import "./app.css";

function Launcher() {
  const composer = useComposer();
  const sdk = useSdk();
  const rpc = useRpc<typeof contract>();
  const sidebar = useThreads();
  const [projects, setProjects] = useState<Project[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [revision, setRevision] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, refreshCatalog] = useRefresh();
  const { catalog, aliases } = useCatalog(composer.selection, refresh);
  const banner = useModelShortcut(aliases, setMessage);
  const modelIndex = useMemo(() => JSON.stringify(catalog.map(p => [p.providerId, p.models.map(m =>
    [m.model, m.displayName, m.isDefault, m.defaultReasoningEffort, m.supportedReasoningEfforts.map(e => e.reasoningEffort)])])), [catalog]);
  const [catalogError, setCatalogError] = useState("");
  const [presetError, setPresetError] = useState("");
  const projectIndex = JSON.stringify(sidebar.projects.map(p => [p.id, p.name]));
  useRealtime("presets-changed", () => setRevision(v => v + 1));

  useEffect(() => {
    let current = true;
    sdk.projects.list({ includePersonal: true }).then(rows => {
      if (!current) return;
      setProjects(rows.map(({ id, name, kind, gitRemoteUrl }) => ({ id, name, kind, gitRemoteUrl })));
      setCatalogError("");
    }).catch(() => { if (current) setCatalogError("Couldn’t load project suggestions."); });
    return () => { current = false; };
  }, [sdk, projectIndex, refresh]);

  useEffect(() => {
    let current = true;
    rpc.call("presets").then(rows => {
      if (!current) return;
      setPresets(rows);
      setPresetError("");
    }).catch(() => { if (current) setPresetError("Couldn’t load presets."); });
    return () => { current = false; };
  }, [rpc, revision, refresh]);

  const selection = composer.selection;
  const selected = projects.find(p => p.id === selection?.projectId);
  const linked = linkedProjects(composer.text, projects);
  const suggestions = linked.length ? linked.filter(p => p.id !== selected?.id)
    : selected?.kind === "personal" ? recentProjects(projects, sidebar.threads) : [];
  const execution = selection?.providerId && selection.model && selection.reasoningLevel
    ? { providerId: selection.providerId, model: selection.model, reasoningLevel: selection.reasoningLevel } : null;
  const choices = presets.map(p => ({ ...p, available: resolvePreset(p, catalog, selection?.providerId) }));
  const activePreset = choices.find(p => p.available && matches(selection, p.available));
  const disabled = busy || composer.isSubmitting;

  async function change(next: ComposerSelection, stillCurrent?: () => boolean) {
    setBusy(true);
    setMessage("");
    try {
      const before = JSON.stringify([composer.key, composer.draft, composer.selection]);
      const projectId = next.projectId ?? selection?.projectId;
      const project = projects.find(p => p.id === projectId);
      const latest = (await sdk.projects.list({ includePersonal: true })).find(p => p.id === projectId);
      if (!project || !latest || latest.gitRemoteUrl !== project.gitRemoteUrl || latest.name !== project.name) {
        refreshCatalog();
        throw new Error("The project changed. Choose it again from the refreshed list.");
      }
      if (next.providerId && next.model) {
        const routing = projectId !== selection?.projectId ? { projectId } : modelRouting(selection);
        const current = await readCatalog(sdk.providers, routing);
        const model = current.find(p => p.providerId === next.providerId)?.models.find(m => m.model === next.model);
        if (!model || (next.reasoningLevel && !supports(model, next.reasoningLevel))) {
          refreshCatalog();
          throw new Error("That model or effort is no longer available. Choose another setup.");
        }
      }
      if (stillCurrent && !stillCurrent()) return false;
      if (before !== JSON.stringify([composer.key, composer.draft, composer.selection])) return false;
      const actual = await composer.setSelection(next);
      if (Object.entries(next).some(([key, wanted]) => actual[key as keyof ComposerSelection] !== wanted)) {
        setMessage("BB kept the available settings shown here.");
        return false;
      }
      return true;
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn’t update the draft settings.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function choosePreset(action: string) {
    const [verb, name] = action.split("/");
    const preset = choices.find(p => p.name === name);
    if (!preset) return;
    if (verb === "use") return preset.available && change(preset.available);
    if (!execution || verb !== "save") return;
    setBusy(true);
    try {
      await rpc.call("save", { name: preset.name, execution });
      setPresets(current => current.map(p => p.name === name ? { ...p, execution, saved: true } : p));
      setMessage("Saved current model and effort as " + name + ".");
    } catch {
      setMessage("Couldn’t save this preset.");
    } finally {
      setBusy(false);
    }
  }

  return <div ref={banner} className="tl-launcher" role="group" aria-label="Thread launcher">
    <div className="tl-strip">
      <SuggestSetup key={composer.key} projects={projects} presets={presets} aliases={aliases} modelIndex={modelIndex}
        disabled={disabled || !selected || !presets.length || !catalog.some(p => p.models.length)} apply={change} />
      <button type="button" className="tl-settings" aria-expanded={settingsOpen}
        onClick={() => setSettingsOpen(open => !open)}>Choose setup</button>
    </div>
    {settingsOpen && <div className="tl-manual">
      <div className="tl-row">
        {!!projects.length && <select aria-label="Thread project" value={selection?.projectId ?? ""}
          disabled={disabled || !selection} onChange={e => void change({ projectId: e.target.value })}>
          {!selected && <option value={selection?.projectId ?? ""}>Choose project</option>}
          {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <select title="Type opus on its own line, or :opus after your prompt, then press Return." aria-label="Model and effort preset" value="" disabled={disabled || !presets.length || !execution}
          onChange={e => void choosePreset(e.target.value)}>
          <option value="" disabled>{execution
            ? [activePreset?.name, execution.model, execution.reasoningLevel].filter(Boolean).join(" · ")
            : "Model and effort"}</option>
          <optgroup label="Apply preset">{choices.map(p => <option key={p.name} disabled={!p.available} value={"use/" + p.name}>
            {p.name} · {p.available ? [p.available.model, p.available.reasoningLevel].join(" · ") : "Unavailable"}
          </option>)}</optgroup>
          <optgroup label="Save current model and effort as">{presets.map(p =>
            <option key={p.name} value={"save/" + p.name}>{p.name}</option>)}</optgroup>
        </select>
      </div>
      {!!suggestions.length && <div className="tl-suggestions">
        <span>{linked.length ? "From link" : "Recent"}</span>
        {suggestions.map(p => <button type="button" key={p.id} disabled={disabled}
          onClick={() => void change({ projectId: p.id })}>{p.name}</button>)}
      </div>}
    </div>}
    {(message || catalogError || presetError) && <div role="status">{message || catalogError || presetError}</div>}
  </div>;
}

export default definePluginApp(app => {
  app.composer.customize({
    id: "launcher", scopes: ["new-thread"],
    banners: [{ id: "settings", chrome: "bare", component: Launcher }],
  });
});
