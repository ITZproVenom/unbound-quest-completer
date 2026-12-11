# Unbound Quest Completer

An Unbound add-on for requesting enrollment in available Discord Quests and reporting actual enrollment status.

## Install

In Unbound's Plugins page, choose **Install from URL** and use:

https://itzprovenom.github.io/unbound-quest-completer/manifest.json

Open Discord's Quests page to populate its quest store. The plugin checks every 30 seconds while enabled. A request is not a confirmation: only Discord's reported enrollment status is counted as confirmed. Complete quest requirements and claim rewards through Discord normally.

## Development

Run `npm ci`, then `npm run build`. The source is `src/plugin.js`; the distributable is `dist/bundle.js`. Run `node --test tests/plugin.test.cjs` for mocked lifecycle tests.

## Limitations

Discord's private Flux actions and stores may change. An enrollment request may be rejected or ignored. This plugin does not implement automatic quest task completion or reward claiming. Unofficial client modifications may violate Discord's terms. Runtime behavior on a real device is not verified by mocked tests.
