# Quest Completer 2.1

An Unbound quest companion. It reports Discord's quest state and helps you participate; it does not create activity, report progress or redeem rewards for you. Discord's [Platform Manipulation Policy](https://discord.com/safety/platform-manipulation-policy-explainer) prohibits simulated Quest completion. The v1.x attempts are history, not a fallback. See [Discord's Quests FAQ](https://support.discord.com/hc/en-us/articles/22225719947543-Discord-Quests-FAQ) for genuine requirements.

## On your phone

1. In Unbound > Plugins > Install from URL, enter https://itzprovenom.github.io/unbound-quest-completer/manifest.json and enable it. Look for the `v2.1.0 loaded` toast or `[QuestCompleter] v2.1.0 lifecycle start` in logs. Open the plugin gear.
2. Open Discord Quest Home to populate the store. Local scans run every 15 seconds when available; Refresh rescans immediately. Tap Load account offers for a fresh account-specific snapshot through Discord's signed-in client. A snapshot does not poll the server; use Load account offers again if the store is missing. Unknown means there is insufficient evidence, not that you can enroll.
3. Tap Accept quest on an available offer. The plugin rechecks the account, current offer, exclusions and enrollment restriction before sending one enrollment request. It only reports enrollment as confirmed when Discord returns an enrolled status. If the client API is unavailable, use Settings > Quest or the Quest bar. Region, age, deadlines and account eligibility can restrict offers.
4. Follow the native card on a supported device. Desktop play requires the desktop client; desktop streaming needs a friend in voice. Use the designated player for video. A linked-game achievement can take up to 36 hours to be reported. The phone cannot determine whether another device is running Discord or a voice partner is present.
5. Compare the native counter with the plugin. A local transition to Ready to claim produces a toast. Filling a counter alone is not proof. Review claim in Discord rechecks the account for a completed, explicitly unclaimed quest within its claim period, then opens its card; tap the native Claim Reward button yourself. If iOS opens Safari instead, use the Quest bar. A stale card, no eligible campaign or a changed private store is not proof of earned credit.

## Build and delivery

Node 20+, no npm dependencies. Run `npm run build` and `npm run check`. Both `index.js` and `dist/bundle.js` are generated expressions; the URL installer resolves the manifest's `main` to `index.js`. Pages publishes `/` on `main` after merge. From the released checkout, run `node scripts/verify-pages.mjs` to fetch the live manifest and entry and compare their contents. An optional manifest URL argument verifies a preview. Node tests do not exercise iOS, real enrollment or reward redemption. The original author ID remains a placeholder.
