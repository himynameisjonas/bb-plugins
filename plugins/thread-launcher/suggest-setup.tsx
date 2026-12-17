import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";
import { useComposer, useRpc, useSdk, type ComposerSelection } from "@get-bb/plugin-sdk/app";
import type { contract } from "./server";
import type { Project } from "./launcher";
import { setupLine, repoProject } from "./draft-setup";
import { effortRequest, selectEffort } from "./effort";
import { modelRouting, shortcutAtCaret } from "./model-shortcut";
import { aliasesFor, mentionedAliases, readCatalog, resolveFamily, resolvePreset, supports, type Preset } from "./catalog";

type Props = {
  projects: Project[];
  presets: Preset[];
  aliases: ReadonlyMap<string, string>;
  modelIndex: string;
  disabled: boolean;
  apply(selection: ComposerSelection, stillCurrent: () => boolean): Promise<boolean>;
};
type Pick = { patch: ComposerSelection; label: string };
const pauseMs = 1000;
// BB remounts the banner when setSelection changes the project. This receipt lives only in this tab.
type Transfer = { draft: string; from: string; to: string; pick: Pick; manualModel: boolean; manualEffort: boolean; manualAt: ReturnType<typeof setupLine>; expires: number };
let transfer: Transfer | undefined;

export function SuggestSetup({ projects, presets, aliases, modelIndex, disabled, apply }: Props) {
  const composer = useComposer();
  const rpc = useRpc<typeof contract>();
  const sdk = useSdk();
  const row = useRef<HTMLDivElement>(null);
  const draft = composer.text.trim();
  const selection = composer.selection;
  const mentioned = mentionedAliases(draft, [...aliases.keys()]);
  const fields = setupLine(draft);
  const manualAt = useRef<ReturnType<typeof setupLine>>({});
  const previous = useRef(selection);
  const applying = useRef(false);
  const [manual, setManual] = useState({ project: false, model: false, effort: false });
  const origin = useRef<{ from: string; to: string } | null>(null);
  const projectId = selection?.projectId;
  const inferenceProject = !manual.project && origin.current && origin.current.to === projectId
    ? origin.current.from : projectId;
  const decisionKey = JSON.stringify([draft, inferenceProject, projects, mentioned]);
  const scope = JSON.stringify([decisionKey, selection, presets, modelIndex, manual]);
  const [edited, setEdited] = useState(false);
  const initialText = useRef(draft);
  const [composing, setComposing] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const [checking, setChecking] = useState("");
  const [handled, setHandled] = useState<{ draft: string; message: string; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const cache = useRef<{ key: string; value: ReturnType<typeof requestDecision> } | null>(null);
  const mounted = useRef(true);
  const done = handled?.draft === draft ? handled : undefined;
  const eligible = edited && !!draft && !disabled && !composing && !hidden && !done;

  function requestDecision(projectId: string) {
    return rpc.call("suggest", { draft, projectId, modelAliases: mentioned });
  }

  async function suggest(isCurrent: () => boolean): Promise<Pick | undefined> {
    if (!selection?.projectId || !inferenceProject) return;
    const shell = row.current?.closest("[data-app-composer]");
    const editor = shell?.querySelector<HTMLElement & { editor?: Editor }>(".ProseMirror")?.editor;
    const command = editor && shortcutAtCaret(editor.state, aliases);
    const explicitProject = fields.project && (!manual.project || fields.project !== manualAt.current.project)
      ? repoProject(fields.project, projects) : undefined;
    const explicitModel = fields.model && (!manual.model || fields.model !== manualAt.current.model) ? fields.model : undefined;
    let alias: string | null = explicitModel ?? command?.alias ?? null;
    let destination = explicitProject;
    let preset: Preset | undefined;
    const requested = effortRequest(draft, aliases);
    let ambiguousModel = false;
    if (!command && !(fields.project && fields.model)) {
      if (cache.current?.key !== decisionKey) cache.current = { key: decisionKey, value: requestDecision(inferenceProject) };
      const entry = cache.current;
      const decision = await entry.value.catch(cause => {
        if (cache.current === entry) cache.current = null;
        throw cause;
      });
      if (!isCurrent()) return;
      destination ??= projects.find(p => p.id === (manual.project ? projectId : decision.projectId));
      if (decision.projectId && !destination) throw new Error("The project list changed. Try again.");
      preset = presets.find(p => p.name === decision.preset);
      alias = explicitModel ?? requested?.alias ?? decision.requestedFamily;
      ambiguousModel = decision.ambiguousModel && !explicitModel && !requested?.alias;
    }
    const projectChange = destination && destination.id !== selection.projectId
      ? { patch: { projectId: destination.id }, label: destination.name } : undefined;
    const explicitEffort = fields.effort && (!manual.effort || fields.effort !== manualAt.current.effort) ? fields.effort : undefined;
    const requestedLevel = explicitEffort ?? (manual.effort ? selection.reasoningLevel : requested?.effort);
    const fixedModel = (manual.model && !explicitModel) || ambiguousModel;
    if (fixedModel && !requestedLevel) return projectChange;
    if (fixedModel) alias = null;
    const routing = projectChange ? projectChange.patch : modelRouting(selection);
    const catalog = await readCatalog(sdk.providers, routing);
    if (!isCurrent()) return;
    const resolved = preset && resolvePreset(preset, catalog, selection.providerId);
    if (destination && !alias && !fixedModel && !preset?.saved) {
      // History is queried locally after the destination has been resolved.
      const recent = await rpc.call("history", { projectId: destination.id }).catch(() => []);
      if (!isCurrent()) return;
      const usual = recent.map(setup => {
        const model = catalog.find(p => p.providerId === setup.providerId)?.models.find(m => m.model === setup.model);
        const effort = requestedLevel ?? setup.reasoningLevel;
        if (!model || !supports(model, effort)) return null;
        const patch: ComposerSelection = {
          providerId: setup.providerId, model: setup.model, reasoningLevel: effort,
        };
        if (destination.id !== selection.projectId) patch.projectId = destination.id;
        return { patch, label: [destination.name, model.displayName, effort].join(" · "),
          note: setup.count + " starts in the past 14 days" };
      });
      if (!isCurrent()) return;
      const choices = usual.filter(item => item !== null);
      if (choices.length) return choices.find(p => p.patch.providerId === selection.providerId &&
        p.patch.model === selection.model && p.patch.reasoningLevel === selection.reasoningLevel) ?? choices[0];
    }
    const patch: ComposerSelection = {};
    const labels: string[] = [];
    if (destination && destination.id !== selection.projectId) {
      patch.projectId = destination.id;
      labels.push(destination.name);
    }
    if (preset && !resolved && !alias && !fixedModel) throw new Error(
      preset.saved ? "The saved preset is unavailable here. Choose a model or update the preset." : "No models are available here.");
    const useCurrent = fixedModel || (!preset && !alias && !!requestedLevel);
    const providerId = alias ? aliasesFor(catalog).get(alias) : useCurrent ? selection.providerId : resolved?.providerId;
    if (alias && !providerId) throw new Error("That model name is unavailable or ambiguous in this project. Choose a model in the picker.");
    if (providerId) {
      const models = catalog.find(p => p.providerId === providerId)?.models ?? [];
      const model = alias ? resolveFamily(models, alias) : models.find(m =>
        m.model === (useCurrent ? selection.model : resolved?.model));
      if (!model) throw new Error("The suggested model is unavailable for this project. Choose a model in the picker.");
      patch.providerId = providerId;
      patch.model = model.model;
      patch.reasoningLevel = selectEffort(model, requestedLevel, preset?.execution.reasoningLevel, selection.reasoningLevel);
      if (preset && !alias && !requestedLevel && !fixedModel) labels.push(preset.name);
      labels.push(model.displayName);
      if (patch.reasoningLevel) labels.push(patch.reasoningLevel);
    }
    return labels.length ? { patch, label: labels.join(" · ") } : undefined;
  }

  const latest = useRef({ suggest, scope, eligible });
  latest.current = { suggest, scope, eligible };

  useEffect(() => {
    if (initialText.current !== draft) setEdited(true);
    setHandled(current => current?.draft === draft ? current : undefined);
    if (!draft) setManual(current => current.model || current.project || current.effort ? { model: false, project: false, effort: false } : current);
  }, [draft]);

  useEffect(() => {
    if (!transfer || transfer.expires < Date.now() || transfer.to !== projectId || transfer.draft !== draft) return;
    const receipt = transfer;
    origin.current = { from: receipt.from, to: receipt.to };
    manualAt.current = receipt.manualAt;
    const settled = Object.entries(receipt.pick.patch).every(([key, value]) =>
      selection?.[key as keyof ComposerSelection] === value);
    previous.current = selection;
    setManual(current => current.model === receipt.manualModel && current.effort === receipt.manualEffort ? current :
      { ...current, model: receipt.manualModel, effort: receipt.manualEffort });
    setHandled({ draft, message: settled ? "Using " + receipt.pick.label : "Updating setup…" });
    if (settled) transfer = undefined;
  }, [draft, projectId, selection]);

  useEffect(() => {
    const before = previous.current;
    previous.current = selection;
    if (applying.current || !before?.projectId || !selection?.projectId) return;
    const project = before.projectId !== selection.projectId;
    const model = !project && !!before.model && !!selection.model &&
      (before.providerId !== selection.providerId || before.model !== selection.model);
    const effort = !project && !!before.reasoningLevel && !!selection.reasoningLevel && before.reasoningLevel !== selection.reasoningLevel;
    if (!model && !project && !effort) return;
    if (project) {
      origin.current = null;
      manualAt.current.project = fields.project;
    }
    if (model) manualAt.current.model = fields.model;
    if (effort) manualAt.current.effort = fields.effort;
    setManual(current => ({ project: current.project || project, model: current.model || model, effort: current.effort || effort }));
    setHandled(undefined);
  }, [selection]);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const shell = row.current?.closest("[data-app-composer]");
    shell?.addEventListener("compositionstart", () => setComposing(true), options);
    shell?.addEventListener("compositionend", () => setComposing(false), options);
    document.addEventListener("visibilitychange", () => setHidden(document.hidden), options);
    return () => { mounted.current = false; controller.abort(); };
  }, []);

  useEffect(() => {
    if (!eligible) return;
    let active = true;
    const isCurrent = () => active && latest.current.eligible && latest.current.scope === scope;
    const timer = window.setTimeout(async () => {
      if (!isCurrent()) return;
      setChecking(scope);
      try {
        const pick = await latest.current.suggest(isCurrent);
        if (!isCurrent()) return;
        if (!pick || Object.entries(pick.patch).every(([key, value]) =>
          composer.selection?.[key as keyof ComposerSelection] === value)) {
          setHandled({ draft, message: pick ? "Using " + pick.label : "Keeping current setup" });
          return;
        }
        applying.current = true;
        const before = JSON.stringify(composer.selection);
        try {
          setHandled({ draft, message: "Updating setup…" });
          const ok = await apply(pick.patch, () => {
            if (!mounted.current || document.hidden || composer.isSubmitting || composer.text.trim() !== draft ||
                JSON.stringify(composer.selection) !== before) return false;
            if (pick.patch.projectId && inferenceProject) {
              transfer = { draft, from: inferenceProject, to: pick.patch.projectId, pick,
                manualModel: manual.model, manualEffort: manual.effort, manualAt: { ...manualAt.current }, expires: Date.now() + 15_000 };
            }
            return true;
          });
          if (!ok && transfer?.pick === pick) transfer = undefined;
          if (ok && pick.patch.projectId && inferenceProject) {
            origin.current = { from: inferenceProject, to: pick.patch.projectId };
          }
          previous.current = composer.selection;
          if (mounted.current && composer.text.trim() === draft) {
            setHandled({ draft, message: ok ? "Using " + pick.label : "Setup wasn’t updated", failed: !ok });
          }
        } finally {
          applying.current = false;
        }
      } catch (cause) {
        if (isCurrent()) setHandled({ draft, failed: true,
          message: cause instanceof Error ? cause.message : "Couldn’t check the setup." });
      } finally {
        if (mounted.current) setChecking(current => current === scope ? "" : current);
      }
    }, pauseMs);
    return () => { active = false; window.clearTimeout(timer); };
  }, [scope, eligible, attempt, composer]);

  const loading = eligible && checking === scope;
  let status = "Automatic setup";
  if (done) status = done.message;
  else if (loading) status = "Checking setup…";
  else if (eligible) status = "Waiting for a typing pause…";
  return <div ref={row} className="tl-auto">
    <span className="tl-status" role="status" aria-live="polite">
      {loading && <span className="tl-spinner" aria-hidden="true" />}{status}
    </span>
    {done?.failed && <button type="button" className="tl-secondary" onClick={() => {
      setHandled(undefined); setAttempt(n => n + 1);
    }}>Retry</button>}
  </div>;
}
