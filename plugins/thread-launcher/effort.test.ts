import assert from "node:assert/strict";
import test from "node:test";
import { effortRequest, selectEffort } from "./effort.ts";

const aliases = new Map([["opus", "claude-code"], ["orbit/nova-v2", "orbit"]]);
test("reads the model and effort from the screenshot and live catalog aliases", () => {
  assert.deepEqual(effortRequest("widgets needs a bug fix for issue 123, opus high effort", aliases),
    { alias: "opus", effort: "high" });
  assert.deepEqual(effortRequest("Using orbit/nova-v2 extra-high reasoning effort, review this", aliases),
    { alias: "orbit/nova-v2", effort: "xhigh" });
  assert.equal(effortRequest("review this with high effort", aliases)?.effort, "high");
  assert.equal(effortRequest("review this, effort: low", aliases)?.effort, "low");
});
test("ignores quoted, negative, and incidental descriptions of effort", () => {
  for (const draft of ['explain "opus high effort"', "don't use opus high effort", "a high effort migration",
    "fix the high effort label", "review this without high effort", "compare low and high effort"]) {
    assert.equal(effortRequest(draft, aliases), undefined);
  }
});
test("explicit effort wins over preset and current effort and must be supported", () => {
  const model = { model: "opus", displayName: "Opus", isDefault: true, defaultReasoningEffort: "low",
    supportedReasoningEfforts: ["low", "medium", "high"].map(reasoningEffort => ({ reasoningEffort })) };
  assert.equal(selectEffort(model, "high", "medium", "low"), "high");
  assert.equal(selectEffort(model, undefined, "medium", "low"), "medium");
  assert.throws(() => selectEffort(model, "ultra", "medium"), /doesn’t support ultra/);
});
