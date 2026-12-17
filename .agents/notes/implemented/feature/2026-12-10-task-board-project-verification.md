# Agent Note: The board runs the project's own test script before the merge, and a red test leaves the base branch untouched

Status: implemented

Part of the sequence described by [A card walks fixed phases — isolation, review, sync, test, merge — and the board owns the order](2026-12-10-task-board-phased-card-workflow.md): this note owns the test itself — the script the board runs, the report it reads, the checkout it runs in, the outcome and the human decision — while that note owns the order of the phases as a whole.

## Problem

A card could say that its work needs a test (`needTest`) and the board could say who takes that stage (`auto` or `manual`) — but with the mode `auto` nothing happened: the card sat in the Test column and waited for a person.

The board asked a different question than the model does. The model writes the test together with the code, in the same session, where it still knows what it wrote; that is the model's own job. The board's question is about the work as it stands now: **does this change work on the branch it will be merged from?** The branch carries the card's own work and, after the sync phase, the current base branch as well — and that is the tree that will be merged into the base branch.

The operator asked for that check, with requirements that shaped every decision below:

- the test must run in a **checkout of the project**, not in the operator's own checkout — the files the operator is looking at must not change under them;
- the verdict must be **structural** — the report the script writes, read as data, exactly like the review verdict;
- a red test must leave the base branch **untouched**;
- a red test must **not** trigger an automatic rework by itself: the budget of fixes is the card's own, and a person decides.

## Decision

**The board runs the project's own test script — no model, no tester session.** The script lives in the repository and writes down what it found; the board reads that report and judges the card by it. The board knows two things about the script: the command that runs it and the path of the report it writes. Both are settings of the board, not of the card (`boardTestSettingsOf` in `src/host/test-runner.ts`; the command, the report path and the timeout are workspace-scoped settings of the Host configuration). A board with no command has no test at all: that is the outcome `not-configured`, not a broken card.

**The test runs before the merge, on the card's own branch.** The board first merges the base branch INTO the card's branch (the sync phase) and then tests the result: an isolated card is tested at the tip of its own branch, so the test judges the card's work together with the fresh base it will be merged with. A card without isolation is tested at the HEAD of the working copy the card worked in, so the test judges the project with the card's work in it. The base branch is moved only afterwards, and only with the tree that was tested.

**The report is a contract, and the rules of it live in one place.** `src/core/test-report.ts` is pure and owns the whole contract. The script writes one JSON file and learns its path from the environment variable `TASKS_FLOW_TEST_REPORT` (absolute, because the script writes into the checkout it runs in):

```json
{
  "checks": [
    { "name": "typecheck", "status": "passed" },
    { "name": "unit", "status": "failed", "message": "3 tests failed" },
    { "name": "e2e", "status": "skipped", "message": "no browser on this host" }
  ]
}
```

**Red is exactly one thing: at least one check with the status `failed`.** Nothing else stops the card — a `skipped` check and a non-zero exit code are recorded on the card, but they do not turn it red (`testReportIsRed`). The report is **mandatory**: a missing file, a file that does not parse and a report whose check list is empty all mean "no report was received" (`no-report`), and that is not a red test either. The outcomes of a run are `passed`, `failed`, `no-report`, `not-configured` and `timeout`; every one of them but `passed` leaves the card waiting for a person.

**The runner bounds what it keeps.** `runTestScript` spawns the command in the root of the checkout with `shell: true` and waits for its end. The output is bounded at a megabyte and only its tail is kept (`DEFAULT_TEST_OUTPUT_TAIL_LIMIT`, 4000 characters), because that tail is what a person reads to understand a failure and a build log is far too large to store on a card. The timeout is a setting of the board (60 minutes by default, from 1 to 1440) and it stops the whole process **tree** — on Windows `taskkill /f /t`, elsewhere a kill of the process group — so a timed-out script leaves no build running behind the card. The outcome of a timeout is `timeout`, and the card waits for a person.

**The test runs in a temporary checkout, and the operator's checkout is never written to.** `runCardTest` makes the checkout, runs the script in it, reads the report and removes the checkout again (`createCardTestCheckout` and `createWorkspaceTestCheckout` in `src/host/branch-isolation.ts`; the checkout lives under `<repository>/.dsh-tasks-flow/worktrees/test-<cardId>`). The operator's own working copy is not read and not written at any point of the test.

**The result lives on the card.** `CardTestResult` in `src/core/tasks.ts` carries the outcome, the command, the exit code, the duration, the checks, the tail of the output, the commit that was tested, the attempt number, the reason the run could not conclude and the moment it ran. The phase rule in `src/core/card-phase.ts` reads it: a card that owes a test waits in the Test column and only reaches `done` when the test passed.

**The report on the card is one folded row wearing the verdict's colour.** The panel's `TestReportSection` (`src/client/board/TaskDetail.tsx`) opens as a single closed row (`FoldSection` with `data-tone`): red when the outcome is `failed`, green when it is `passed`, and neutral for the three waiting outcomes, which by the rules above are not red tests. The row's summary names the outcome and every failed check, so the reason stays one glance away while the report is closed (the card never hides a red check behind a bare summary); the detail — command, exit code, duration, commit, attempt, checks, output tail — opens on a click into the panel's column and folds back on a second click. The open state lives inside the fold, so toggling it re-renders neither the card around it nor the panel.

**A red test leaves the base branch untouched, because there was no merge yet.** The test stands BEFORE the merge, so nothing has to be rolled back: the base branch still carries the tree it carried before the test, and the card waits in the Test column with a computed "test failed" mark (`cardLabels` in `src/client/board/card-view.ts`). The card's branch and its checkout stay, so the person who decides can look at the work.

**A person decides what happens next.** The Test column carries two actions: `test-rework` («На доработку») sends the card back to work, and `test-accept` («Принять») confirms the test, and the card is merged (`applyTestRework` and `applyTestAccept` in `src/core/use-cases/task-phase.ts`). Neither is automatic.

**The board may fix a red test, but only within the card's own budget.** The card carries `testAutoFix` (0 to 20, 0 by default) and `testAutoFixSpent` (`src/core/test-gate.ts`); `decideAutoFix` spends a fix only on a RED test — a report that never arrived, a board without a command and a timeout are not failures of the work, and no fix is spent on them. The fix is an ordinary new run of the card: the failed checks and the tail of the script's output go to the agent in a separate prompt section (`testFailurePromptSection`, English, model-visible). The work moved again, so the synchronization and the review verdict go with it and the cycle starts at the review again. A person who sends the card back to work ends the streak, and the counter starts again at zero.

**The gate is one field on the card.** `testMode` is `off`, `manual` or `auto` (`src/core/test-gate.ts`); the legacy pair `needTest`/`needTestMode` is migrated by `testModeFromLegacy` when the ledger is read. The card waits for a person in the Test column in every mode; what the mode decides is whether the board may fix a red test by itself.

**A restart of the Host does not leave the test phase waiting for a process that is not there.** `reconcileTestPhase` in `src/host-service.ts` finds a card whose `testRunning` is still set after the Host came back, writes `testRunning: false` and records the outcome `no-report` with the reason that the Host stopped while the board test of the card was running. The card waits for a person, and it waits with a reason.

## Alternatives considered

**A tester session in the project.** Rejected: the model does not need a second opinion about the tree it is going to merge, it needs the project's own script to run over it. A session costs a model call, needs a prompt of its own, and its verdict is prose that has to be parsed back into a decision; the script answers the same question with data the board already knows how to read.

**A verdict through a tool, `tasks_flow_verify`.** Rejected: the tool existed only because a model had to be asked. The board runs the script itself, so there is nothing for a model to report and nothing for a tool to record — the report file IS the verdict.

**Testing in the card's own checkout.** Rejected: that checkout is the working copy of the card, and the board writes to it while the card works. The test needs a tree nobody writes to, and it needs the branch's tip after the sync, not the state of a working copy.

**Testing after the merge, with a revert commit on a red result.** Rejected: a merge that has to be rolled back leaves two commits where one was asked for, and the rollback has to be refused when the base branch has moved on — a guard that exists only because the test was placed after the merge. The test stands before the merge, and the base branch is moved to the tree that was tested and nothing else.

**Treating a non-zero exit code as a red test.** Rejected: a script that exits non-zero for a reason of its own (a warning, a missing optional tool) would stop every card. The report names the checks, and a check is what fails.

**Treating a missing report as a red test.** Rejected: a missing report is not evidence that the work is broken, it is the absence of evidence. The card waits for a person with the reason written down.

**Letting the board fix a red test without a budget.** Rejected: a card whose test keeps failing would keep the board busy forever. The budget belongs to the card, and a person can end the streak.

## Consequences

- A card that asks for a test keeps its branch and its checkout until the test concludes; the branch is deleted only when the card reaches `done`.
- The base branch receives exactly the tree that was tested, and nothing else moves it.
- The model-facing surface does not grow: there is no tester tool, and the model-visible tools stay at ten (`TASKS_FLOW_TOOL_NAMES` in `src/host/agent-tools.ts`).
- The board stays awake while its own script runs: the card carries `testRunning`, and the actions of the Test column are inactive while it is set.
- A red test costs a fix only when the card has one; a person can always send the card back to work and end the streak.
- The host half changed (the test phase, the runner, the report contract): the new behavior reaches the running service after the user restarts the DSH service. The client half (the labels of the test column, the two buttons) needs a page reload.

## Required verification

- `packages/dsh-tasks-flow/tests/workflow-phase-order.spec.ts` runs the real board over a real git repository: a green test puts exactly the tested tree into the base branch; a red test leaves the base branch untouched and the card waiting in the Test column; a test that wrote no report leaves the card waiting and not green; a card without isolation is tested on the current branch with the working copy untouched.
- `packages/dsh-tasks-flow/tests/workflow-phase-recovery.spec.ts` pins the restart: an interrupted test leaves no phase without a process.
- `packages/dsh-tasks-flow/tests/test-runner.spec.ts` pins the runner and the report contract: the red rule, the skipped check, the mandatory report, the outcomes and the timeout.
- `packages/dsh-tasks-flow/tests/test-modes.spec.ts`, `test-human-actions.spec.ts` and `card-gates.spec.ts` pin the gate, the budget of fixes and the two human actions.
