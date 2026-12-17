# Agent Note: The workflow test suite stand, coverage scope and case discipline

Status: implemented

Related decision: [contracts compression mode](../process/2026-12-17-contracts-compression-mode.md) — that note owns the relocation rule; this note carries the narrative moved out of the former `docs/features/contributing.md` contract. The live case-writing rules stay in [contributing.md](../../../../packages/dsh-tasks-flow/docs/features/contributing.md); the traceability matrix and the defect log now live in [docs/testing.md](../../../../packages/dsh-tasks-flow/docs/testing.md).

## Problem

The phased card workflow (own branch and checkout → model work → separate review session → synchronization → board-run project test → merge → `done`) was specified across eight contract documents, but had no regression protection: a correct path could silently break and known defects had no named catcher. Cards #102–#109 built the suite; later the bootstrap queue (card T2) and the passport-as-judge defect #286 added two more specification files. Over time the contract document grew to 32 326 bytes, most of it a coverage matrix (nine specification files, 69 workflow-case rows naming 106 literal case names) and a defect journal — traceability artifacts, not live rules.

## Decision

The suite covers the full card lifecycle with the gates on, as built by cards #102–#109:

- **Isolation and merge** (`tests/workflow-isolation.spec.ts`, card #104): the card checkout lives inside the project, the card run opens there, the base branch stays untouched until the merge phase, conflicts resolve in the card checkout, a failed run keeps its work on the card branch, the branch is removed only at `done`.
- **Automatic review** (`tests/workflow-auto-review.spec.ts`, card #105): merge defers to the verdict, the reviewer is a separate read-only session in the card checkout, prose is not a verdict, silence is not approval, one rejection reworks exactly once in the work session, a second rejection is final, approval merges and moves the card, auto-review also works without isolation (defect #114).
- **Phase order and the test phase** (`tests/workflow-phase-order.spec.ts`, card #107, rewritten for the board-run test): the column derives from the phase; a green test puts exactly the tested tree into the base; a red test leaves the base untouched; a missing report is neither green nor red; the manual gate waits on the synchronized branch; a base that moved during the test still merges; an unresolved sync conflict keeps the card waiting.
- **Phase recovery** (`tests/workflow-phase-recovery.spec.ts`): a lost phase session reconciles to an explicit state (silence or `crashed`), never an eternal `pending`; an interrupted test ends `no-report` and the card waits for a person.
- **No-merge cards** (`tests/workflow-no-merge.spec.ts`): `experiment`/`research` cards discard the merge, wait for the operator's read confirmation, and close without touching the base.
- **Run results and persistence** (`tests/workflow-run-results.spec.ts` card #108, `tests/workflow-persistence.spec.ts` card #109): only `tasks_flow_report` writes results, a card that owes a report fails with `report-missing`, and cards, isolation, gates, results and verdicts survive a Host restart; the ledger file matches Host memory.
- **Test infrastructure** (`tests/workflow-test-infra-bootstrap.spec.ts` card T2, `tests/workflow-test-passport.spec.ts` bug #286): one bootstrap card per missing passport with queue release, and the card is judged by the project passport script, including the anti-tamper rule.

The stand design (card #103): the board under test is real — a temporary git repository (branch `main`, one commit, a clean working tree, git identity set inside the repository, the machine's global git config untouched), a real `HostTaskLedger` in its own temporary directory, the real `TasksFlowHostService`; only the DSH host and the clock are scripted. Rationale: the board rules (registry, gates, phases, merge, revert) are the behavior under verification, so stubbing them would verify the stub; the external boundary only supplies events the board reacts to. The harness contains no behavioral assertions, and every scenario is a single observable assertion with explicit event ordering — no wall-clock waits, no races. The helpers carry the observable mechanics: `startTheCardRun()` and `workOnTheCard()` run the card in its own checkout directory and produce a commit and a report, `review()` delivers the review-phase verdict through the board's real tool, `restart()` brings the board back over the same ledger file, `waitForCard()` / `waitForFile()` / `waitForPathToGo()` wait on an observed fact instead of a pause, and `cleanup()` removes the temporary directories so no live session or unclosed lock remains.

Case discipline: known defects are never skipped — the expectation names the defect, and the case stays in the suite green as regression protection once the defect is fixed. Every new case must appear in the coverage matrix naming an existing case.

## Alternatives considered

<!-- agent-note-format: alternatives-not-recorded (pre-format Agent Note) -->

## Consequences

- The traceability matrix and the defect log (defects #111–#115, #286) moved whole into `packages/dsh-tasks-flow/docs/testing.md` ("Defect-to-test matrix", "Defect log"); no matrix row was dropped. At the time the source contract was written, defect cards #111, #112, #113 and #115 were closed and #114 still ran, while all five defects were already fixed in the tree, so their catcher cases are green guards.
- The former `docs/features/contributing.md` was superseded by the compressed stand-and-discipline section of `docs/features/contributing.md`, which points at `docs/testing.md` and at this note.
- Fixing a defect means keeping its case: the case named in the defect log entry is the regression contract for the fix described in the owning feature contract ([workflow](../../../../packages/dsh-tasks-flow/docs/features/workflow.md), [review](../../../../packages/dsh-tasks-flow/docs/features/review.md), [reports](../../../../packages/dsh-tasks-flow/docs/features/reports.md), [project-testing](../../../../packages/dsh-tasks-flow/docs/features/project-testing.md)).
- A new workflow case without a matrix row breaks the discipline rule stated in `contributing.md`; the matrix is the inventory a reviewer checks against `pnpm --filter @local/dsh-tasks-flow test`.
