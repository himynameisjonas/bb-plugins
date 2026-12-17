# BB plugins

Install any plugin independently. Each folder has its own dependencies and lockfile. BB discovers the collection through [.bb/plugins.json](.bb/plugins.json).

| Plugin | What it does |
| --- | --- |
| [24-hour Message Clock](plugins/message-clock-24h) | Show local message times in 24-hour format. |
| [My PRs](plugins/my-prs) | Track your GitHub pull requests, reviewers and checks. |
| [Project Sidebar](plugins/project-sidebar) | Group threads by project and snooze work. |
| [Reviews requested](plugins/review-requests) | Triage and review GitHub pull requests in configurable groups. |
| [Second Opinion](plugins/second-opinion) | Get another agent’s perspective on a conversation. |
| [Thread Launcher](plugins/thread-launcher) | Pick project, model and effort for new threads. |

## Install

Review the plugin before granting it access to BB. For example, to install My PRs from the default branch, run

```sh
bb plugin install git:https://github.com/himynameisjonas/bb-plugins.git@main --plugin my-prs
```

Replace `my-prs` with the folder name of another plugin to install it. For local development, use Node 26 and the BB CLI. Inside the plugin folder run `npm ci`, then `bb plugin build .` and `bb plugin install .`. After editing, rebuild and reload the installed plugin.

## Preview

[Reviews requested](plugins/review-requests) keeps the queue beside the review brief. The screenshots in this collection use sample data.

[![Review queue beside a pull request’s changes and review notes](plugins/review-requests/screenshots/review-brief.png)](plugins/review-requests)

## Settings and access

The GitHub panels use the account signed in through the BB server’s GitHub CLI. Reviews requested can submit reviews after confirmation. Configure merge queue branches and review groups in the respective BB plugin settings. The rules are shared by users of that BB server.

Thread Launcher’s optional automatic setup sends draft text and, when needed, candidate project and repository names to TypeSafe when you configure a key. See the [Thread Launcher guide](plugins/thread-launcher/README.md) before enabling it.
