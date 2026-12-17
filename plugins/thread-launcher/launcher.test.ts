import assert from "node:assert/strict";
import test from "node:test";
import { linkedProjects, matches, recentProjects, defaults, type Project } from "./launcher.ts";

const projects: Project[] = [
  { id: "one", name: "Wiki", kind: "standard", gitRemoteUrl: "git@github.com:Org/Notes.git" },
  { id: "two", name: "Wiki dev", kind: "standard", gitRemoteUrl: "ssh://git@github.com/org/notes.git" },
  { id: "three", name: "Notes", kind: "standard", gitRemoteUrl: "https://github.com/else/notes.git" },
  { id: "four", name: "Solo", kind: "personal", gitRemoteUrl: null },
];
test("uses the remote, offers all exact owner/repo matches, and deduplicates repeated links", () => {
  const text = "Review [this](https://github.com/ORG/Notes/pull/42/files) and github.com/org/notes.";
  assert.deepEqual(linkedProjects(text, projects), projects.slice(0, 2));
  assert.deepEqual(linkedProjects(text + " github.com/else/notes/issues/1", projects), projects.slice(0, 3));
});
test("ignores project names, unknown repos, external domains and embedded URL parameters", () => {
  for (const text of ["Wiki", "github.com/org/subnotes", "https://github.com.example/org/notes",
    "https://example.com/github.com/org/notes", "https://example.com/?x=https://github.com/org/notes"]) {
    assert.deepEqual(linkedProjects(text, projects), []);
  }
});
test("recents are unique, ordered by visible thread activity, and exclude Personal", () => {
  const thread = (projectId: string, updatedAt: number) => ({ projectId, updatedAt, isHidden: false, isArchived: false });
  assert.deepEqual(recentProjects(projects, [thread("one", 4), thread("two", 8), thread("one", 5),
    thread("four", 12), { ...thread("three", 20), isHidden: true }, { ...thread("three", 21), isArchived: true }]),
    [projects[1], projects[0]]);
});
test("a manual change immediately stops matching the preset", () => {
  assert.ok(matches(defaults.Build, defaults.Build));
  assert.equal(matches({ ...defaults.Build, reasoningLevel: "high" }, defaults.Build), false);
  assert.equal(matches(null, defaults.Build), false);
});
