import { test } from "node:test";
import assert from "node:assert/strict";
import { brief } from "./brief.ts";
import { replacement } from "./details.ts";
import { matches, groupsSchema } from "./groups.ts";
import { keepSnoozes, snoozeUntilUpdate } from "./snooze.ts";
test("A replacement compares what the reviewer saw to the new line", () => {
  const f = {
    filename: "Gemfile.lock",
    status: "modified",
    additions: 1,
    deletions: 1,
    patch: "@@ -1 +1 @@\n-1\n+2",
  };
  const g = { ...f, patch: f.patch.replace("+2", "+3") };
  assert.equal(replacement([f], [g]).patch, "-2\n+3");
  for (const other of [
    [f],
    [],
    [g, g],
    [{ ...g, filename: "different" }],
    [{ ...g, patch: g.patch.replace("-1", "-2") }],
    [{ ...g, additions: 2 }],
  ]) {
    assert.equal(replacement([f], other), undefined);
  }
});
test("Keep author guidance distinct from the summary", () => {
  const body =
    "> Alert\r\n## Summary\r\nKeep `this`.\r\n## Review focus\r\n- Check a.ts\r\n- Check b.ts\r\n## Tests\r\npassed";
  assert.deepEqual(brief(body), {
    excerpt: "Keep this.",
    focus: ["Check a.ts", "Check b.ts"],
  });
  assert.ok(brief("abc ".repeat(400)).excerpt.length <= 400);
  assert.equal(brief("").excerpt, "");
});
const rules = groupsSchema.parse([
  { name: "Other", fallback: true, authors: [], repos: ["org/hidden"] },
  { name: "Docs", fallback: false, authors: ["writer"], repos: [] },
  { name: "Widgets", fallback: false, authors: [], repos: ["org/widgets"] },
]);
test("matching groups overlap, exclusions only apply to unmatched reviews", () => {
  assert.deepEqual(matches({ author: "Writer", repo: "Org/Widgets" }, rules), ["Docs", "Widgets"]);
  assert.deepEqual(matches({ author: "other", repo: "org/HIDDEN" }, rules), []);
  assert.deepEqual(matches({ author: "writer", repo: "org/hidden" }, rules), ["Docs"]);
  assert.deepEqual(matches({ author: "other", repo: "org/site" }, rules), ["Other"]);
});
test("reject duplicate tab names, empty groups and ambiguous fallbacks", () => {
  for (const bad of [
    { ...rules[1], name: "docs" }, { ...rules[1], name: "New", authors: [] },
    { ...rules[0], name: "New" }, { ...rules[2], name: "New", repos: ["org"] },
  ]) assert.equal(groupsSchema.safeParse([...rules, bad]).success, false);
});
test("A review snooze survives a refresh and wakes on new commits", () => {
  const p = { id: "p", head: "one", reviewers: [] };
  const saved = { p: snoozeUntilUpdate(p, "1") };
  assert.deepEqual(
    keepSnoozes(saved, { pulls: [p], updatedAt: "2" }, 0),
    saved,
  );
  assert.deepEqual(
    keepSnoozes(saved, { pulls: [{ ...p, head: "two" }], updatedAt: "2" }, 0),
    {},
  );
});

import { numberedLines } from "./lines.ts";
import { publishReview, reviewSchema } from "./submit.ts";
test("Diff numbering uses old lines for deletions and new lines for context and additions", () => {
  const lines = numberedLines(
    "@@ -8,2 +12,2 @@ fn\n x\n-old\n+new\n\\ No newline at end of file\n@@ -30 +50,2 @@\n y\n+z",
  );
  assert.deepEqual(
    lines.map((l) => [l.old, l.new]),
    [
      [null, null],
      [8, 12],
      [9, null],
      [null, 13],
      [null, null],
      [null, null],
      [30, 50],
      [null, 51],
    ],
  );
});
const pr = { id: "test", repo: "example/mock", number: 8, head: "aaa" };
const comment = {
  path: "example.rb",
  line: 13,
  side: "RIGHT",
  body: "line question",
};
const input = {
  id: "test",
  login: "viewer",
  head: "aaa",
  body: "hello",
  comments: [comment],
  event: "COMMENT",
};
function mock(overrides = {}, login = "viewer") {
  const posts = [];
  const send = async (path, signal, payload) => {
    if (path === "user") return { login };
    if (!payload)
      return {
        node_id: "test",
        head: { sha: "aaa" },
        state: "open",
        draft: false,
        ...overrides,
      };
    posts.push({ path, payload });
    return {
      html_url: "https://github.com/example/mock/pull/8#review",
      state: "COMMENTED",
    };
  };
  return { posts, send };
}
const signal = new AbortController().signal;
test("Review events target the revision and send only visible fields", async () => {
  for (const event of ["APPROVE", "COMMENT", "REQUEST_CHANGES"]) {
    const { posts, send } = mock();
    const body = event === "APPROVE" ? "" : "hello";
    const result = await publishReview(
      pr,
      reviewSchema.parse({
        ...input,
        body,
        event,
        privateNotes: "not for GitHub",
      }),
      signal,
      send,
    );
    assert.equal(result.error, null);
    assert.deepEqual(posts, [
      {
        path: "repos/example/mock/pulls/8/reviews",
        payload: {
          event,
          commit_id: "aaa",
          ...(body ? { body } : {}),
          comments: [comment],
        },
      },
    ]);
  }
});
test("A stale head, closed or draft PR, or changed account blocks submission", async () => {
  for (const { posts, send } of [
    mock({ head: { sha: "bbb" } }),
    mock({ draft: true }),
    mock({ state: "closed" }),
    mock({ node_id: "other" }),
    mock({}, "other"),
  ]) {
    const result = await publishReview(pr, input, signal, send);
    assert.equal(result.url, null);
    assert.equal(posts.length, 0);
  }
});
test("Empty requests and empty comments are blocked, empty approvals allowed", async () => {
  const { posts, send } = mock();
  for (const event of ["COMMENT", "REQUEST_CHANGES", "APPROVE"])
    await publishReview(
      pr,
      { ...input, event, body: "", comments: [] },
      signal,
      send,
    );
  assert.deepEqual(
    posts.map((p) => p.payload),
    [{ event: "APPROVE", commit_id: "aaa" }],
  );
});
test("Unconfirmed submission does not automatically retry", async () => {
  const { send } = mock();
  let attempts = 0;
  const result = await publishReview(
    pr,
    input,
    signal,
    async (path, s, payload) => {
      if (payload) {
        attempts++;
        throw new Error("timeout");
      }
      return send(path, s);
    },
  );
  assert.match(result.error, /before retrying/);
  assert.equal(attempts, 1);
});
