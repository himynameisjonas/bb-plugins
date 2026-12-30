# Project Sidebar

Project Sidebar groups visible threads by project. Pin a project to keep it in the list when it has no visible threads.

<img src="screenshots/threads.png" width="344" alt="Project Sidebar with nested threads, a shared workspace, an attention badge and snooze controls">

## Project tabs

Every project starts in **Work**. Drag its name onto **Private** or use **Move to “Private”** in the project menu. Move it back the same way. **All** shows both groups together. Pinned projects keep their relative order. Assignments sync across devices and each device remembers its selected tab.

**Personal** can appear in both tabs. Drag a top-level Personal thread onto a tab or right-click it and choose **Move to Private** or **Move to Work**. Replies follow their parent. Other Personal threads stay where they are. Threads without an individual assignment follow Personal’s existing setting, which defaults to Work.

Search and the **Threads** attention count cover both groups. Opening a result from the other group switches tabs. An amber icon marks groups that need you.

## Organize projects and threads

Choose **Rename project** from its header menu to edit the BB project name. Press Enter to save or Escape to cancel. Use **Pin project** in the same menu, then drag the project name above or below another pinned project to reorder it. Move up and Move down are also available in the header menu. The remaining projects sort by name. Threads start newest first. Drag a thread title to the top or bottom edge of another row to place it before or after that thread. Drop on the middle of the row to nest it. Drop on a project name to move the whole family to its top level. Empty projects appear as destinations while dragging. These gestures work across projects. Right-click a thread for Move up and Move down. The plus on each header opens a new thread in that project. BB’s New thread picker includes empty projects.

Choose **Project appearance…** from the project header menu to preview a color and icon. **Auto** keeps the generated color and the initial button uses the first letter of the project name. Enter a pair such as **TT** or **Pi**, or one emoji, in **Two letters or an emoji** to replace the icon. Letter case is preserved. On a Mac, press Control-Command-Space in the field to open the system emoji picker. On a phone, use the emoji keyboard. Choose **Reset to automatic** to restore both defaults, then **Save** to apply. Thread groups have the same choices under **Thread group appearance…**, with a grid icon as the default. You can also edit the group name there. These choices follow the project or group ID across renames and devices connected to this BB server.

Use thread groups to organize related threads across projects and workspaces. A group sits at the top level next to your projects or inside one project. Use the grid button beside **Threads** to make a top-level group, or **New thread group…** in a project menu to make one there. Drag the group heading onto the middle of a project header to put it inside. Drag it to **Move to top level** to take it out. Both moves are also in the group menu.

A group can hold threads from any project. A small project mark shows where a thread runs when that differs from the project the group sits in. Top-level groups can be pinned, reordered and moved between Work and Private like projects. Their threads follow the group’s tab. Unpinned groups come before unpinned projects.

Drag a thread onto the group or choose **Move to group** from its context menu. Child threads follow and every thread keeps its workspace. Use **+** to start a thread in the group. It suggests the project of the group’s newest thread. Click the heading to collapse it. Choose **Remove from group** to return a thread to the project the group sits in, or to its own project if the group is at the top level. Removing a group keeps its threads.

You can also drag a shared workspace heading onto a group, or choose a destination from the workspace heading’s menu. This moves the heading and the threads it currently shows. Drop it back on the project header or choose **Remove from group** to move the workspace back.

Thread groups are BB thread sections, so `bb thread section list` shows their IDs and `bb thread spawn --section <id>` starts a thread in one. Group names are unique across BB. The plugin stores which project a group sits in. Groups made before this change move to sections the first time the sidebar loads. If a name is taken, the group gets its project name as a suffix.

`bb plugin rpc call project-sidebar <method> --input-file <path>` accepts these JSON arguments:

- `placeGroup` takes `{ "groupId": "sec_…", "projectId": "proj_…" }`. Use `null` for the top level.
- `moveThread` takes `{ "id": "<thread ID>", "drop": { "kind": "group", "id": "sec_…" } }`.
- `moveWorkspace` takes `{ "environmentId": "<workspace ID>", "from": "<group or project ID>", "toGroupId": "sec_…" }`. Use `null` as `toGroupId` to leave the group.

Two or more visible sibling threads in the same BB environment share a collapsible workspace heading, including across agent providers. Shared jj workspaces, Git worktrees and Git checkouts get a heading. Threads in ordinary directories appear directly under their project. A branch icon distinguishes these headings from thread groups. The heading uses the first workspace name, branch, or directory name that differs from the project. Otherwise it reads **Shared workspace**. Hover to see the full path. A lone thread stays directly in the list. Workspace headings follow the existing project and parent hierarchy.

Use the clock on a thread or its Snooze context menu to pick one hour, this evening at 17:00, tomorrow morning at 09:00, or next Monday at 09:00. At or after 17:00, the evening option switches to tomorrow evening. Select **Choose date and time…** for a custom wake time. All times are local. Snoozing a parent hides all its descendants, including threads nested across projects. The parent appears once in **Snoozed**. When its timer expires, you undo the snooze, or you choose **Wake now**, the family returns in place. A child with its own later timer stays snoozed. Sending a message wakes the thread and its snoozed ancestors, even if BB queues your message. Agent replies, new work, questions, and failures also wake the thread and its snoozed ancestors. A thread stays visible while an agent is working in it or any of its descendants.

Use **Find thread** to search visible threads by title or project, including threads inside collapsed groups. Enter opens the first match. Hover or focus a project to see its thread count, including nested threads. A teal spinner means an agent is working. A dot at the right edge and a bold title mark unread threads.

Collapsed project and thread group headings show a spinner while any thread inside is running and a dot while any is unread, including nested threads.

The amber count in **Threads** lists pending interactions, thread errors and failed sends. It clears automatically as those conditions resolve. Project badges and badges on collapsed thread groups, workspaces and parent threads reveal the first blocked thread in that group. Hover anywhere in a project to see the ages of all its visible threads. Keyboard focus shows the focused thread’s age. **Alt+Shift+J** cycles through blocked threads while the sidebar is mounted. Hover a row to reveal Snooze and Archive side by side, or Tab to either action. On touchscreens, long-press a thread for the same actions. Hold Cmd to see BB’s numbered thread shortcuts. Archive uses BB’s native thread action. Thread rows support BB’s context menu and Cmd/Ctrl-click to open a split.

Open **Recently archived** at the bottom of the sidebar to find threads by archive time across projects. Use **Unarchive** beside a thread to restore it. The list shows the latest 10 threads by default. Choose 5, 10, or 25 in the Project Sidebar plugin settings.

BB stores real parent links, including links across projects. Sidebar filing and ordering are saved with the plugin. A thread keeps its original BB project, checkout, and URL when filed elsewhere. Snoozes and project pins also persist on the BB server. Collapsed groups are remembered per browser.

## Development

Requires BB 0.48.1 and Node 24. Run `npm ci`, `npm test`, `npm run typecheck`, and `npm run build`. Install locally with `bb plugin install .`, then select **Project Sidebar** under **Settings → Appearance → Sidebar**.
