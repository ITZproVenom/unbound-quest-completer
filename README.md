# Quest Completer v2

A fresh Unbound quest status and diagnostics plugin. It uses Discord's existing quest store and reports actual availability, enrollment, progress, completion and claims. Complete requirements and claim rewards in Discord; it does not simulate task activity or make reward requests.

## Install

In Unbound → Plugins → Install from URL, use:

https://itzprovenom.github.io/unbound-quest-completer/manifest.json

Enable the plugin and open Discord's Quests page. Look for the v2.1.0 startup toast. Open the plugin gear for diagnostics and the quest list. Tap Refresh to rescan the local store. Logs contain the prefix [QuestCompleter]. If you see Waiting for Quest store, open the native quest page and retry. A real device is needed to verify private store names and UI compatibility.

## Background monitoring

The plugin registers a scoped Unbound background job when available. It scans Discord's existing local quest state, including game quests, during OS-granted refresh windows. It does not independently fetch server state, launch games, simulate activity, or guarantee execution after force-quit. Real completions observed in background are queued for a foreground toast during the next timer scan or manual refresh. The diagnostics panel reports registration and last scan. Older loaders continue foreground scans.

## Build and tests

Requires Node 20 or newer. No external dependencies.

```sh
npm run build
npm run check
```

The build emits a self-contained expression at index.js and dist/bundle.js, matching Unbound's scoped expression evaluator. No CommonJS imports, Metro searches at module evaluation, or direct network requests. The previous author's placeholder Discord ID remains until a verified public author ID is supplied.
