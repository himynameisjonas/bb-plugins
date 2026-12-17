import { test } from "node:test";
import assert from "node:assert/strict";
import { queuesSchema, queueTarget } from "./queues.ts";
import { status } from "./model.ts";

const queues = [{ repo: "Demo/Widget", branch: "main" }];
const pull = {
  repo: "demo/widget", base: "main", draft: false, required: 1, approvals: 1,
  reviewers: [], reviewDecision: "APPROVED", ci: "passed", mergeState: "BLOCKED",
};

test("only configured targets change the blocked status", () => {
  const label = (pr, rows) => status({ ...pr, queueTarget: queueTarget(pr, rows) }).label;
  assert.equal(label(pull, []), "Merge blocked");
  assert.equal(label(pull, queues), "Ready to enqueue");
  assert.equal(label({ ...pull, base: "Main" }, queues), "Merge blocked");
  assert.equal(label({ ...pull, repo: "fork/widget" }, queues), "Merge blocked");
  assert.equal(label({ ...pull, mergeState: "CLEAN" }, queues), "Ready");
});

test("a queue does not bypass earlier blockers or missing checks", () => {
  for (const patch of [
    { draft: true }, { required: 2 }, { ci: "pending" }, { ci: "failed" }, { ci: "none" },
    { reviewDecision: null }, { stackBlocker: { label: "Waiting on parent" } },
    { reviewers: [{ state: "changes" }] },
  ]) assert.notEqual(status({ ...pull, queueTarget: true, ...patch }).tone, "good");
});

test("reject malformed and duplicate targets", () => {
  for (const target of [{ repo: "demo" }, { repo: "demo/widget" }, { branch: " " }])
    assert.equal(queuesSchema.safeParse([...queues, { ...queues[0], ...target }]).success, false);
});
