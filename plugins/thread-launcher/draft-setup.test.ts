import assert from "node:assert/strict";
import test from "node:test";
import { setupLine, repoProject } from "./draft-setup.ts";
import { designRequest, interpret } from "./decisions.ts";

const projects = ["Example", "Databox"].map((name, i) => ({
  name, id: "p" + i, kind: "standard", gitRemoteUrl: "git@github.com:example/" + name + ".git",
}));
const prompt = 'the example staging deploy queue reports repeated "Example Deploy Staging" messages.';
test("the final repo/model line overrides an existing destination and conflicting classifier defaults", () => {
  const draft = prompt + "\nrepo example model opus";
  assert.deepEqual(setupLine(draft), { project: "example", model: "opus" });
  const request = designRequest(draft, projects, "p1", ["opus"]);
  assert.deepEqual(Object.keys(request.payload.questions), ["work"]);
  const decision = interpret(request, { answers: { work: { type: "choice", choice: "Build", probabilities: { Build: 1 } } } });
  assert.equal(decision.projectId, "p0");
  assert.equal(decision.requestedFamily, "opus");
});
test("an unambiguous project subject resolves even with a different starting project", () => {
  const request = designRequest(prompt, projects, "p1", []);
  assert.equal(request.payload.questions.project, undefined);
  assert.equal(request.fixed?.id, "p0");
  assert.equal(designRequest("compare Example and Databox", projects, "p1", []).fixed?.id, "p1");
});
test("accepts exact identifiers and protects against unknown and ambiguous repos", () => {
  assert.deepEqual(setupLine('task\nMODEL=orbit/nova-v2, project: "Build tools" effort high'), {
    model: "orbit/nova-v2", project: "build tools", effort: "high" });
  assert.equal(repoProject("example/example", projects), projects[0]);
  assert.throws(() => repoProject("team", projects), /No BB project/);
  assert.throws(() => repoProject("example/example", [...projects, { ...projects[0], name: "copy" }]), /Several/);
});
test("does not treat quoted examples, fenced lines or trailing prose as settings", () => {
  for (const draft of ['report "repo example model opus"', 'task\n```\nrepo example model opus',
    "repo example model opus is the example", "task\n> repo example model opus"]) assert.deepEqual(setupLine(draft), {});
});
