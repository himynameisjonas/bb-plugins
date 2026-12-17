import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { ComposerSelection } from "@get-bb/plugin-sdk/app";

export function plainReturn(event: KeyboardEvent) {
  return event.key === "Enter" && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 &&
    !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
}

function leafText(node: Node) {
  return node.type.name === "hardBreak" ? "\n" : "\uFFFC";
}

export function inFence(prefix: string) {
  let fence = "";
  for (const line of prefix.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!marker) continue;
    if (!fence) fence = marker[1];
    else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
  }
  return !!fence;
}

export function shortcutAtCaret(state: EditorState, aliases: ReadonlyMap<string, string>) {
  const { empty, $from } = state.selection;
  if (!empty || $from.depth !== 1 || $from.parent.type.name !== "paragraph") return;
  const before = $from.parent.textBetween(0, $from.parentOffset, "\n", leafText);
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const inline = /(?:^|[ \t])(:[a-z0-9._/-]+)$/i.exec(line);
  const token = inline?.[1] ?? line;
  const alias = (inline ? token.slice(1) : token).toLowerCase();
  const providerId = aliases.get(alias);
  if (!providerId) return;
  const next = $from.nodeAfter;
  if (next && next.type.name !== "hardBreak") return;
  const from = $from.pos - token.length;
  if (inFence(state.doc.textBetween(0, from, "\n", leafText))) return;
  return { alias, providerId, token, from, to: $from.pos };
}

type TokenRange = { from: number; to: number };

// Map the original characters through edits on either side. Editing the token itself cancels removal.
export function mapToken(range: TokenRange, transaction: Transaction): TokenRange | undefined {
  let { from, to } = range;
  for (const map of transaction.mapping.maps) {
    let touched = false;
    map.forEach((start, end) => { if (start < to && end > from) touched = true; });
    if (touched) return;
    from = map.map(from, 1);
    to = map.map(to, -1);
  }
  return { from, to };
}

export function trackToken(editor: Editor, command: NonNullable<ReturnType<typeof shortcutAtCaret>>) {
  let range: TokenRange | undefined = command;
  const update = ({ transaction }: { transaction: Transaction }) => {
    if (range) range = mapToken(range, transaction);
  };
  editor.on("transaction", update);
  return {
    remove() {
      if (!range || editor.isDestroyed) return;
      const { from, to } = range;
      if (editor.state.doc.textBetween(from, to, "\n", leafText) === command.token) {
        editor.view.dispatch(editor.state.tr.delete(from, to));
      }
    },
    dispose() { editor.off("transaction", update); },
  };
}

export function modelRouting(selection: ComposerSelection | null) {
  const env = selection?.environment;
  if (env?.type === "reuse") return { environmentId: env.environmentId };
  const hostId = env?.type === "host" ? env.hostId
    : env?.type === "provider" && env.machine?.type === "existing" ? env.machine.hostId : undefined;
  return { hostId, projectId: selection?.projectId };
}
