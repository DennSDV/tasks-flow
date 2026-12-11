# Session Archive End-to-End Validation Snapshot (2026-08-31)

Status: validated on a real DSH Web instance. English summary at the bottom.

## Validation environment

- Commit: branch `dev` at `e1d650976` (feat(session-archive)) plus the fix commit of this round.
- QA instance: isolated sandbox `DSH_HOME=/tmp/dsh-qa-home`, profile `session-archive-qa` (copied from the `web` profile, `autoTunnel: false`), `dsh --profile session-archive-qa --port 3999`.
  The DSH service actually running (port 3080) was never restarted and never affected.
- Evidence screenshots: `/tmp/qa-evidence/01..17*.png` (empty state, list, preview, batch progress, delete confirmation, skip reasons, auto-maintenance validation, mobile, no console errors).

## Covered scenarios (against the task acceptance checklist)

1. Single-session archive / restore / physical delete: the GUI batch archive succeeded 2/2, the row-level unarchive succeeded, and the row-level delete succeeded (the disk directory, the workspace.json rows, archivedSessionIds, projcache and the ledger were cleared in all five places, with a ghost-row count of 0).
2. Multi-select / select-all: select-all covered the complete filtered result set (the server re-checks with `expectedTotal` and returns 409 only when it would really delete more; a protective reduction is reported as a skipped result).
3. Protection rules: the current session (the session currently being viewed), running sessions (the session is running) and live SessionStore members (feed running=false but still attached) were all skipped with an explicit reason; the batch statistics reported 2/2 skipped accurately.
4. Strong confirmation: with select-all on a large batch delete (the 952-row scenario) the confirm button is disabled, and it becomes available only after the "I understand" checkbox is ticked → this gate factually prevented an automation script from deleting against a real instance during a real incident.
5. Auto-maintenance: off by default; a day count of 0 is rejected with "the number of days must be an integer between 1 and 3650", and settings.yaml is not written (a defect where a clamp silently saved 1 existed before the fix and is now fixed); a valid value of 30 is saved immediately; the preview count, the run-now action and the last-run / next-check display all behave.
6. Restart persistence: after three QA-instance restarts the ledger, the run state and the settings are intact.
7. i18n: zh in full, en as the reference (i18n:check is green across 16 namespaces and 1298 keys); the dynamic reason / exception label keys inside the card are fixed to kebab-case to align with the wire code; ru is carried centrally by dsh-i18n (family settings card convention: card body falls back zh/en, slot labels go through locale.bind).
8. Mobile: at a 390px viewport the shell mobile drawer reaches this block, and all controls exist in the DOM (semantic attributes `data-dsh-plugin="session-archive"` plus `data-dsh-part`); the card's own CSS has a 640px breakpoint (batch buttons on their own row, row actions laid out horizontally).
9. Console: the window error / unhandledrejection listeners reported zero errors throughout.
10. Real instance: the user's 20:04 `dsh web` restart auto-mounted this plugin (web profile link closure plus aggregate row), `/api/dsh-session-archive/inventory` returned 200, the scheduler is armed (`~/.dsh/dsh-session-archive/state.json`), and the real data was never touched by the tests.

## Defects found and fixed during E2E

- Accessing the `ctx.workspaceRegistry` property needs an `inject` declaration (`cannot get property without inject`) → the host inject gains `workspaceRegistry`.
- The plan-mismatch check changed from "409 whenever the counts differ" to "409 only when the host would delete more"; a protective reduction goes to a skipped result (this avoids the current-session protection turning a whole batch into a 409).
- The confirmation dialog "deleted along with the parent-child relation" produced a negative number when the target count was smaller than the directly selected count → it now counts over the targets set.
- Clamping silently saved an illegal value when the day field lost focus → only legal integers are saved now, and an illegal value stays in the input box with an error shown.
- API error messages pass the server-side error detail through, so a batch failure shows the real reason.

---

English summary: end-to-end validated on a sandboxed real DSH Web instance
(fresh DSH_HOME, official `dsh --profile` boot): inventory, filters/search/sort,
full-result-set select-all, batch archive (2/2), row unarchive (ledger reset),
single and batch physical delete (all five storage traces removed, no ghosts),
protected-session skips with reasons (current / running / live-attached),
strong-confirm gate on large deletes (which factually blocked an automation
misclick against the real instance), default-off auto policies with strict day
validation (invalid values rejected, never saved), restart persistence, zero
console errors, and the plugin auto-mounted on the user's real instance after
its 20:04 restart. Five defects found during E2E were fixed and re-verified
(see list above); screenshots in /tmp/qa-evidence/.
