import assert from "node:assert/strict";
import test from "node:test";
import { designRequest as design, interpret, suggestSetup } from "./decisions.ts";
import type { Project } from "./launcher.ts";

const aliases = ["sol", "opus"];
const designRequest = (draft: string, projects: Project[], current: string) => design(draft, projects, current, aliases);
const projects: Project[] = [
  { id: "home", kind: "personal", name: "Personal", gitRemoteUrl: null },
  { id: "one", kind: "standard", name: "Ledger", gitRemoteUrl: "git@github.com:demo/ledger.git" },
  { id: "two", kind: "standard", name: "Portal", gitRemoteUrl: null },
];
const choice = (value: string, probability = .95) => ({ type: "choice", choice: value, probabilities: { [value]: probability } });
const noul = (value: number) => ({ type: "noul", noul: value });
const answers = { work: choice("Build"), hasProject: noul(.09), project: choice("one") };

test("one request resolves work and project while a leading model instruction is honored locally", async () => {
  let calls = 0;
  const result = await suggestSetup("using opus, fix issue 123", projects, "home", "fixture", aliases, async (url, init) => {
    assert.equal(url, "https://api.typesafe.ai/v1/systemone");
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(Object.keys(body.questions).sort(), ["hasProject", "project", "work"]);
    assert.deepEqual(body.state, { draft: "using opus, fix issue 123" });
    return Response.json({ answers });
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { projectId: null, preset: "Build", requestedFamily: "opus", ambiguousModel: false });
});
test("a model mentioned as the subject leaves model selection to the preset", () => {
  const req = designRequest("Fix the bug where selecting Opus clears the draft", projects, "home");
  assert.equal(interpret(req, { answers: { ...answers, directsModel: noul(.02) } }).requestedFamily, null);
});
test("separates the requested executor from a second model under investigation", () => {
  const req = designRequest("Use Sol to investigate why Opus clears the Ledger draft", projects, "home");
  const raw = { answers: { work: choice("Investigate"), hasProject: noul(.9), project: choice("one"),
    directsModel: noul(.99), model: choice("sol") } };
  assert.deepEqual(interpret(req, raw), { requestedFamily: "sol", projectId: "one", preset: "Investigate", ambiguousModel: false });
  raw.answers.model = choice("sol", .51);
  assert.equal(interpret(req, raw).ambiguousModel, true);
});
test("explicit project and single exact repo match bypass project inference", () => {
  const draft = "Fix https://github.com/demo/ledger/issues/123";
  for (const [current, expected] of [["home", "one"], ["two", "two"]]) {
    const req = designRequest(draft, projects, current);
    assert.deepEqual(Object.keys(req.payload.questions), ["work"]);
    assert.equal(interpret(req, { answers: { work: choice("Build") } }).projectId, expected);
  }
});
test("unclear work, project and model intent abstain independently", () => {
  const req = designRequest("maybe Opus in the portal", projects, "home");
  assert.deepEqual(interpret(req, { answers: { work: choice("Build", .4), project: choice("one", .55),
    hasProject: noul(.99), directsModel: noul(.55) } }),
    { requestedFamily: null, ambiguousModel: true, projectId: null, preset: null });
});
test("service failures, malformed answers and unknown choices surface errors", async () => {
  const req = designRequest("use Sol", projects, "home");
  for (const raw of [{}, { answers }, { answers: { ...answers, work: choice("invented"), directsModel: noul(.99) } }]) {
    assert.throws(() => interpret(req, raw), /incomplete decision/);
  }
  await assert.rejects(suggestSetup("fix it", projects, "home", "fixture", aliases,
    async () => new Response(null, { status: 429 })), /HTTP 429/);
});

test("an affirmative task ending in a live model name takes precedence over classifier confidence", () => {
  for (const [draft, expected] of [["fix avo admin with opus", "opus"], ["Review the patch USING Sol!", "sol"],
    ["Please fix issue #123 with orbit/nova-v2.", "orbit/nova-v2"]]) {
    const req = design(draft, projects, "home", [...aliases, "orbit/nova-v2"]);
    assert.equal(req.payload.questions.directsModel, undefined);
    assert.deepEqual(interpret(req, { answers: { ...answers, directsModel: noul(.48) } }),
      { projectId: null, preset: "Build", requestedFamily: expected, ambiguousModel: false });
  }
});
test("negation, quotations, competing names and compatibility questions go through intent classification", () => {
  for (const draft of ["do not fix the admin with opus", "fix compatibility with opus",
    'review the phrase "fix avo admin with opus"', "fix the Sol issue with Opus", "fix the admin without opus"]) {
    const req = designRequest(draft, projects, "home");
    assert.equal(req.explicit, undefined);
    assert.ok(req.payload.questions.directsModel);
  }
});

test("a model and effort clause selects the executor even when the task mentions another model", () => {
  const req = designRequest("fix the Sol button, opus high effort", projects, "home");
  assert.equal(req.payload.questions.directsModel, undefined);
  assert.equal(interpret(req, { answers }).requestedFamily, "opus");
});
