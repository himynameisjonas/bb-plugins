# Second Opinion

Click the eye button next to the thread's context usage circle. Hover or
focus it to see which model will give the second opinion. The button uses
the composer toolbar when the context circle is unavailable.
The action is also available from **⋯ → Get a second opinion**, including
when the composer is compact. The reviewer opens in a child thread under
the source conversation, uses the same workspace, and gets a link back. Its prompt
asks for feedback on the PR, plan, work, or idea.

| Source model | Preferred reviewer |
| --- | --- |
| Claude Opus and other Claude Code models | Codex Sol 6.2 |
| Codex Sol and other Codex models | Claude Opus 5.5 |
| Claude Fable | Codex Astra 6.2 |
| Codex Astra | Claude Fable 5.2 |

If the preferred Fable or Astra version is unavailable, the plugin tries
another version in that family. If the preferred model or family is
unavailable, it uses the other provider’s default.

Run `bb second-opinion review <thread-id>` from a terminal. Inside a BB
thread the ID defaults to that thread. Use `--json` for the new thread's ID,
provider, and model.

The same operation is available through the plugin's `review` RPC, which takes
`{ threadId }` and returns `{ threadId, providerId, model }`.
