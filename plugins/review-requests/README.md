# Reviews requested

BB sidebar companion to My PRs. Uses the GitHub account signed in through gh on github.com. The server fetches open, non-draft PRs requesting an individual review from that account.

![Review groups and a selected pull request showing what changed since the last review and the author’s notes](screenshots/review-brief.png)

## Review groups

All reviews shows every direct request by default. In BB settings, open Reviews requested and add up to eight groups. Give each tab a name and enter comma-separated GitHub logins or repositories such as `example/widgets`. Matching is case-insensitive. A match on either field includes the request. An optional unmatched group collects everything else except repositories you exclude from that group. Without an unmatched group, only matching requests appear.

Save groups to apply changes to the current queue. The groups are stored in the installed plugin on this BB server. All groups counts each request once even if several tabs match it. Use Move up to arrange tabs. The number keys 1 through 9 follow the tab order. Counts follow search and the Queue, Unread or Snoozed view. A PR can match an author and a repository. The combined queue counts it once. Requests with a prior review appear first. Select a row to read the brief or Command-click to open GitHub. J and K move through the queue, F toggles files, S opens snooze options and / focuses search. In a narrow panel use Queue to switch back to the list.

## Review a pull request

The brief extracts a short summary and review guidance from the PR body. When there is no guidance, the panel suggests files based on change size, implementation, tests and supporting files. These suggestions use local rules. No AI service runs. Links to BB threads load separately.

The Files tab shows up to 100 files. The server limits individual patches to 100,000 characters and each set of patches to 480,000 characters. Larger or missing previews require GitHub. For a previous review, the server compares the reviewed SHA to the current head. Direct descendants can show a separate delta. A rewritten single-line edit can show reviewed and current lines when both commits have the same single parent and identical remaining patch context. Other divergent histories show a warning and the full PR. Use Expand all, Collapse all, Filter files, Wrap lines, Viewed and Hide viewed to work through the changes. Viewed marks are local to the account, PR, revision and comparison.

![Files tab showing a numbered diff, the inline comment button and the option to see only new changes](screenshots/files.png)

Choose Review to approve, comment or request changes. Use + next to a line in the full PR diff to draft an inline comment. Done saves the draft locally. Review shows the message and all inline comments before sending. Private notes are never included. Drafts are local to the browser profile, user, PR and head SHA. A new revision starts a separate draft. The server verifies the GitHub account, PR and current head before submitting a single review for that SHA. On a timeout, check GitHub before retrying.

Commits shows author, message and links for up to 250 PR commits. Click the CI status for check details or a reviewer for the discussion. Activity combines the current commits, reviews, general and inline comments, and current check results. The query loads up to the latest 60 general comments, 60 reviews and 50 threads with 20 comments each, and 100 check contexts. Check history from previous revisions is not retained. Open a timestamp to read the original on GitHub or the check provider.

Notes, read markers and snoozes stay in this BB browser profile under the GitHub login. Clear a note by emptying its text area. On first load the panel attempts a read-only import of unchanged snoozes and read markers from PR dashboard. Snooze for a day, a week, or until activity changes.

The background service refreshes two minutes after each attempt. A cold start needs one GitHub query per 50 requests, up to 200. Cached results remain available during refreshes and after a failed refresh. Only the selected request loads file data. The server caches up to 20 detail results keyed by request and revisions. All group and search controls operate on the shared queue.

Run node --test review.test.mjs on Node 26, then node_modules/.bin/tsc and bb plugin build . after installing dependencies. Use bb plugin reload review-requests for the installed local copy.
