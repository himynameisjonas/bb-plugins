---
name: second-opinion
description: Start a new review thread using a paired model from another provider when the user requests a second opinion on a BB thread.
---

Run `bb second-opinion review <thread-id> --json`. Omit the ID to review the
current BB thread. The source must be an unarchived Claude Code or Codex thread
with a ready workspace. The command starts a child thread under the source
and returns the review thread's ID, provider, and model.
