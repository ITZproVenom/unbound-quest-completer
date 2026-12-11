# Quest Completer v2

A fresh Unbound quest status and diagnostics plugin. It uses Discord's existing quest store and reports actual availability, enrollment, progress, completion and claims. Complete requirements and claim rewards in Discord; it does not simulate task activity or make reward requests.

## Install

In Unbound → Plugins → Install from URL, use:

https://itzprovenom.github.io/unbound-quest-completer/manifest.json

Enable the plugin. Look for the v2.1.0 startup toast or `[QuestCompleter] v2.1.0 lifecycle start` in the logs. In the plugin gear, tap **Open Discord Quest Home**. If iOS opens Safari or the link cannot be opened, use Discord Settings > Quest or the Quest bar instead. Select and accept an eligible quest in Discord. The button itself does not enroll the account.

For a desktop play quest, sign into the same account in the Discord desktop app and actually play the named game for the required time. For a desktop stream quest, stream the game to a friend in voice. Other campaigns can have different requirements; follow the native quest card. A Rich Presence badge is not a progress receipt. See [Discord's Quests FAQ](https://support.discord.com/hc/en-us/articles/22225719947543-Discord-Quests-FAQ).

Verify progress on the native card first. Tap Refresh in the plugin gear to compare the cached counter. A finished quest should show Claim Reward in Discord; use that button and reopen the card to verify the claim. If the plugin says Waiting for Quest store while the native card works, that is a tracker compatibility problem, not a failed claim. Open Quest Home and retry Refresh. No iPhone runtime or reward verification is performed by the Node tests.

## Build and tests

Requires Node 20 or newer. No external dependencies.

```sh
npm run build
npm run check
```

The build emits a self-contained expression at index.js and dist/bundle.js, matching Unbound's scoped expression evaluator. No CommonJS imports, Metro searches at module evaluation, or direct network requests. The previous author's placeholder Discord ID remains until a verified public author ID is supplied.

## Verify a deployment

This repository's Pages configuration publishes the root of `main`. The URL installer resolves `manifest.main` relative to the manifest URL; it does not install `dist/bundle.js` just because that file exists. Run `node scripts/verify-pages.mjs` from a checkout of the release after merge and Pages deployment. It fetches both the manifest and its resolved entry, prints the served version and SHA-256, and fails if they differ from the checkout. A PR alone does not update Pages. An optional manifest URL argument can verify a commit-pinned preview before merge.
