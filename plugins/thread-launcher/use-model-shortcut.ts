import { useEffect, useRef } from "react";
import { useComposer, useSdk } from "@get-bb/plugin-sdk/app";
import type { Editor } from "@tiptap/core";
import { modelRouting, plainReturn, shortcutAtCaret, trackToken } from "./model-shortcut";

import { aliasesFor, readCatalog, resolveFamily } from "./catalog";

export function useModelShortcut(aliases: ReadonlyMap<string, string>, report: (message: string) => void) {
  const directory = useRef(aliases);
  directory.current = aliases;
  const banner = useRef<HTMLDivElement>(null);
  const composer = useComposer();
  const sdk = useSdk();

  useEffect(() => {
    const shell = banner.current?.closest<HTMLElement>("[data-app-composer]");
    if (!shell) return;
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    let consumedReturn = false;
    let compositionEnded = -Infinity;
    shell.addEventListener("compositionend", () => { compositionEnded = performance.now(); }, { signal });

    function keydown(event: KeyboardEvent) {
      if (performance.now() - compositionEnded < 32 || !plainReturn(event) || !(event.target instanceof HTMLElement)) return;
      const box = event.target.closest<HTMLElement & { editor?: Editor }>(".ProseMirror[contenteditable=true]");
      const editor = box?.editor;
      if (!editor || box.closest("[data-app-composer]") !== shell || editor.view.composing) return;
      const command = shortcutAtCaret(editor.state, directory.current);
      if (!pending && !(event.repeat && consumedReturn) && !command) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      consumedReturn = true;
      if (pending || !command || event.repeat) return;

      pending = true;
      const token = trackToken(editor, command);
      const selection = composer.selection;
      const { alias, providerId } = command;
      async function select() {
        report("Selecting " + alias + "…");
        const catalog = await readCatalog(sdk.providers, modelRouting(selection), signal);
        if (signal.aborted) return;
        const current = composer.selection;
        if (current?.projectId !== selection?.projectId || current?.providerId !== selection?.providerId ||
            current?.model !== selection?.model || current?.reasoningLevel !== selection?.reasoningLevel ||
            JSON.stringify(current?.environment) !== JSON.stringify(selection?.environment)) {
          report("Kept your newer draft settings.");
          return;
        }
        const models = catalog.find(p => p.providerId === providerId)?.models ?? [];
        const model = resolveFamily(models, alias);
        if (aliasesFor(catalog).get(alias) !== providerId || !model) throw new Error("This model is unavailable here.");
        const effort = selection?.reasoningLevel;
        const keepEffort = model.supportedReasoningEfforts.some(e => e.reasoningEffort === effort);
        const actual = await composer.setSelection({
          providerId, model: model.model, ...(keepEffort ? { reasoningLevel: effort } : {}),
        });
        if (signal.aborted) return;
        if (actual.providerId !== providerId || actual.model !== model.model) throw new Error("BB kept the current model.");
        token.remove();
        report("Selected " + model.displayName + ".");
      }
      void select().catch(error => {
        if (!signal.aborted) report("Couldn’t select " + command.alias + ". " +
          (error instanceof Error ? error.message : "Use the model picker to try again."));
      }).finally(() => { token.dispose(); pending = false; });
    }

    shell.addEventListener("keydown", keydown, { capture: true, signal });
    shell.addEventListener("keyup", event => { if (event.key === "Enter") consumedReturn = false; }, { signal });
    return () => controller.abort();
  }, [composer, sdk, report]);
  return banner;
}
