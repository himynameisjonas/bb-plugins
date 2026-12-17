import test from "node:test";
import assert from "node:assert/strict";
import { Schema, type Node } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { shortcutAtCaret as detectShortcut, mapToken, plainReturn } from "./model-shortcut.ts";

import { resolveFamily, aliasesFor } from "./catalog.ts";

const fixture = (model: string, isDefault = false) => ({
  model, displayName: model, isDefault, supportedReasoningEfforts: [], defaultReasoningEffort: "low",
});
const aliases = aliasesFor([{ providerId: "test", models: ["opus", "sonnet"].map(m => fixture(m)) }]);
const shortcutAtCaret = (state: EditorState) => detectShortcut(state, aliases);
const schema = new Schema({ nodes: {
  doc: { content: "paragraph+" }, paragraph: { content: "inline*" }, text: { group: "inline" },
  hardBreak: { group: "inline", inline: true }, mention: { group: "inline", inline: true, atom: true },
}});
function draft(before: string | Node[], after = "") {
  const nodes = typeof before === "string" ? [schema.text(before)] : before;
  const doc = schema.node("doc", null, [schema.node("paragraph", null,
    after ? [...nodes, schema.text(after)] : nodes)]);
  const caret = 1 + nodes.reduce((sum, node) => sum + node.nodeSize, 0);
  return EditorState.create({ doc, selection: TextSelection.create(doc, caret) });
}

test("recognizes a complete alias or an explicit inline alias only at the caret", () => {
  assert.equal(shortcutAtCaret(draft("OpUs"))?.alias, "opus");
  assert.equal(shortcutAtCaret(draft("Review this :SONNET"))?.token, ":SONNET");
  for (const text of ["compare opus", "opus.", "opus123", "    opus", "tag:opus", "@opus", "äopus"]) {
    assert.equal(shortcutAtCaret(draft(text)), undefined);
  }
  assert.equal(shortcutAtCaret(draft("opus", " tail")), undefined);
  const state = draft("opus");
  assert.equal(shortcutAtCaret(state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 5)))), undefined);
});

test("ignores fenced content and preserves preceding inline atoms", () => {
  const br = schema.node("hardBreak");
  assert.equal(shortcutAtCaret(draft([schema.text("```md"), br, schema.text("opus")])), undefined);
  const mention = schema.node("mention");
  const state = draft([mention, br, schema.text("opus")]);
  const command = shortcutAtCaret(state)!;
  const edited = state.apply(state.tr.delete(command.from, command.to));
  assert.deepEqual(edited.doc.firstChild?.content.toJSON(), [mention.toJSON(), br.toJSON()]);
});

test("typing at either edge while switching preserves inserted text and the mapped caret", () => {
  const state = draft("opus");
  const command = shortcutAtCaret(state)!;
  const edits = state.tr.insertText("tail", command.to).insertText("prefix ", command.from);
  const range = mapToken(command, edits)!;
  const updated = state.apply(edits);
  const result = updated.apply(updated.tr.delete(range.from, range.to));
  assert.equal(result.doc.textContent, "prefix tail");
  assert.equal(result.selection.from, "prefix tail".length + 1);
});

test("editing, deleting or replacing the original characters cancels removal", () => {
  const state = draft("opus");
  const range = shortcutAtCaret(state)!;
  for (const tr of [state.tr.insertText("x", 3), state.tr.delete(1, 5), state.tr.insertText("opus", 1, 5)]) {
    assert.equal(mapToken(range, tr), undefined);
  }
});

test("modified Return, IME confirmation and previously handled keys fall through", () => {
  const event = { key: "Enter" } as KeyboardEvent;
  assert.ok(plainReturn(event));
  for (const extra of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true },
    { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }, { key: "Tab" }]) {
    assert.equal(plainReturn({ ...event, ...extra }), false);
  }
});

test("prefers the provider default within the exact family, then catalog order", () => {
  const models = ["opus-4", "opus-5", "solitude"].map((model, i) => fixture(model, i === 1));
  assert.equal(resolveFamily(models, "opus"), models[1]);
  assert.equal(resolveFamily(models, "sol"), undefined);
});
