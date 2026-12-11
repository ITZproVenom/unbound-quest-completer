# Changelog

## 2.1.0

- Register a scoped background quest monitoring job when supported.
- Track actual game quest completion and queue background completion reminders for foreground display.
- Show registration and last background scan in diagnostics.
- Unregister on stop and retain foreground fallback.
- Add regression coverage for registration, cleanup, real progress, and unavailable background API.

## 2.0.0

- New scoped expression loader-compatible architecture.
- Live quest status and refreshable diagnostics panel.
- Real progress and completion reminders.
- Cancellable scan scheduler and bounded retries.
- Dependency-free reproducible build and regression checks.
- No fabricated progress, automated enrollment or automated reward claiming.
