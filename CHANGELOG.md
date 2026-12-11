# Changelog

## 2.1.0

- Open Discord Quest Home from plugin settings even when the local quest store cannot be read.
- Explain desktop play and streaming requirements alongside the store's actual counters.
- Distinguish incompatible quest data from an empty store and recognize Date-valued campaign boundaries.
- Require positive offer evidence for Available. Distinguish enrolled, progressing, requirements met, claimable, claimed and unknown states.
- Recheck current account offers for one-tap enrollment and claim-card handoff. The claim button never submits a reward request.
- Follow Discord's [Platform Manipulation Policy](https://discord.com/safety/platform-manipulation-policy-explainer) and [Quests FAQ](https://support.discord.com/hc/en-us/articles/22225719947543-Discord-Quests-FAQ); do not restore v1.x completion attempts.
- Add install-artifact and release-version checks.

## 2.0.0

- New scoped expression loader-compatible architecture.
- Live quest status and refreshable diagnostics panel.
- Real progress and completion reminders.
- Cancellable scan scheduler and bounded retries.
- Dependency-free reproducible build and regression checks.
- No fabricated progress, automated enrollment or automated reward claiming.
