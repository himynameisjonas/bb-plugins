# Thread Launcher

Open New thread, or choose the + beside a project in Project Sidebar. Choose setup opens the project and preset menus. A GitHub link offers the BB projects with that Git remote, including renamed projects and multiple checkouts. Global drafts without a recognized link offer your three most recently active projects. Choose a suggestion to apply it to the draft.

<img src="screenshots/choose-setup.png" width="460" alt="Choose setup expanded with the Build preset, model, effort and three recent projects">

Type `opus` on its own line and press Return to select the available Opus model. At the end of a prompt, use a space and `:opus` to make the shortcut explicit. Family names like `fable`, `sol` and `terra` and exact model IDs come from the selected environment’s available providers. A shortcut shared by multiple providers requires the model picker. The launcher keeps the current effort when supported. Only a successful switch removes the shortcut, leaving the surrounding text and caret in place.

Use the preset menu to apply Quick (Sol, low), Build (Sol, medium), or Investigate (Astra, high). Use BB’s model picker for individual changes. The same menu can save the current provider, model, and effort under any of the three names. Saved presets are shared across this BB installation. BB resolves availability for the selected machine.

Run `npm ci`, `npm run typecheck`, `npm test`, and `bb plugin build` before installing with `bb plugin install .`.

## Automatic setup suggestions

Set **TypeSafe API key** in BB’s installed plugin settings for Thread Launcher, or set `TYPESAFE_API_KEY` for the BB server. After you edit a draft and pause for one second, the launcher sends its text to TypeSafe. The status row shows when it is checking. When project inference is needed, the request includes candidate project names and their GitHub repository names. Attachment contents and thread history stay local.

The launcher updates the native project, model and effort pickers automatically and displays the selection above the draft. A manual model or project choice takes precedence for the rest of the draft. **Choose setup** opens the manual project and preset controls. A sidebar project or a unique repository link resolves the project locally. An explicit instruction such as “using Opus, fix issue 123” takes priority over the saved preset’s model. Editing the draft invalidates older decisions.

Once Suggest setup resolves a project, Thread Launcher also checks the first-turn model and effort of its visible user-started threads from the last 14 days, including archived threads. This lookup stays inside BB. A majority with at least two matching starts in a sample of at least three can produce one suggestion. Two setups appear together when the runner-up has at least 75% of the leader’s count, together they cover at least half the sample, and there is no comparable third choice. When the current setup is among two close matches, the launcher keeps it. Otherwise it picks the more frequent available setup.

Explicit model requests and a user-saved preset for the classified task take precedence. With little or inconclusive history, or no available historical model/effort pair, the launcher falls back to its usual preset suggestion.

The launcher refreshes projects and models when you return to BB and every five minutes while New thread is visible. Stock presets follow the provider’s available family and use its default model or effort when needed. Saved presets keep their exact settings and show as unavailable when those settings disappear. The launcher rechecks availability before changing the pickers.

An explicit setup clause such as `opus high effort` chooses Opus and its high reasoning effort. An effort instruction such as `effort: low` takes precedence over the task preset or project history. The native picker must support the requested level.

A final line such as `repo example model opus` explicitly sets both picks after the typing pause. BB resolves the project and model locally and keeps the current effort if supported. You can add `effort high` to the same line.
