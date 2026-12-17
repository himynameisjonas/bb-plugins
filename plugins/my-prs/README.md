# My PRs

My PRs is a BB sidebar plugin for open pull requests authored by the GitHub account signed in through the BB server's `gh` CLI.

![My PRs queue showing approvals, checks and reviewers for six sample pull requests](screenshots/queue.png)

The default queue includes drafts. Use Hide drafts to exclude them from the queue and failing checks, or Drafts to see only drafts. Status cards filter the list. Drafts, snoozed PRs, and PRs with failing checks have their own filters. Search matches titles, repositories, PR numbers, and reviewer logins. The list defaults to recently updated PRs, and Priority brings blockers to the top. Expand a title for change size and links. Rows link to BB threads working on the PR branch or mentioning the exact PR. Hover or focus a row to snooze it for one day, one week, or until it updates. Snooze buttons are always visible on touchscreens.

The list uses GitHub's review decision, latest individual reviews, check rollup, branch protection, and merge state. Approval targets appear when the branch protection rule exposes a count. Only individual review requests appear in the reviewer column. A PR can appear in both Short of reviewers and Changes requested. Readiness also accounts for earlier entries in a GitHub stack.

## Merge queue branches

In BB settings, open My PRs and add the repository and target branch for each merge queue. Save branches to update the current list. These rules stay in the installed plugin on this BB server. Repository names ignore case. Branch names match exactly.

On these branches an approved PR with passing checks can show **Ready to enqueue** when GitHub reports a blocked merge. Other blockers still take priority. This is a display heuristic. GitHub can block merges for other reasons and the plugin never enqueues a PR. With no branches configured, blocked PRs retain their normal status.

Snoozes apply in the current BB browser profile. A snooze until updated ends when GitHub reports new PR activity, a commit, or a change to checks or review state. The BB server refreshes GitHub data every two minutes while the plugin is enabled. Open panels receive the latest snapshot automatically, and Refresh runs an immediate check. The plugin reads up to 200 open PRs and shows a notice if the account has more.

Build with `npm ci` and `bb plugin build .`, then install with `bb plugin install .`. The plugin uses its own BB panel and has no dependency on PR dashboard.
