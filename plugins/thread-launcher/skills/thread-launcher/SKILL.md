---
name: thread-launcher
description: Explain the project suggestions and model presets on BB’s New thread composer.
---

On New thread, choose a suggested project to apply it. Links are matched to the full GitHub owner and repository in the BB project remote. Recent suggestions use the latest activity of visible, open threads. The sidebar + keeps the project you opened.

Type `opus` on its own line and press Return to select the available Opus model. At the end of a prompt, use a space and `:opus` to make the shortcut explicit. Family names like `fable`, `sol` and `terra` and exact model IDs come from the selected environment’s available providers. A shortcut shared by multiple providers requires the model picker. The launcher keeps the current effort when supported. Only a successful switch removes the shortcut, leaving the surrounding text and caret in place.

Select Quick, Build, or Investigate from the preset menu to apply its saved provider, model, and reasoning effort. Choose the desired individual settings in the model picker, then pick a name under “Save current model and effort as” to customize the preset. Picks update automatically while you edit.

TypeSafe Jev runs automatically after a one-second pause in an edited draft. The suggestion row shows its status. The launcher applies the resolved setup automatically. A manual model or project choice takes precedence for the rest of the draft. Choose setup opens the manual controls. Configure the secret TypeSafe API key in this plugin’s BB settings. Project and work-type suggestions are independent. An explicitly requested model family takes priority over the preset’s model.

Suggest setup checks the resolved project’s past 14 days of first-turn model and effort choices locally. A dominant setup is selected automatically. Among two close matches it retains the current setup if possible, otherwise it selects the most frequent available one. Explicit model requests and customized presets take precedence. Counts include archived threads and defaults the user accepted.

The launcher refreshes projects and models when you return to BB and every five minutes while New thread is visible. Stock presets follow the provider’s available family and use its default model or effort when needed. Saved presets keep their exact settings and show as unavailable when those settings disappear. The launcher rechecks availability before changing the pickers.

An explicit setup clause such as `opus high effort` chooses Opus and its high reasoning effort. An effort instruction such as `effort: low` takes precedence over the task preset or project history. The native picker must support the requested level.

A final line such as `repo example model opus` explicitly sets both picks after the typing pause. BB resolves the project and model locally and keeps the current effort if supported. You can add `effort high` to the same line.
