# Agent Note: The board reviews a card's own work in a separate session, and the verdict arrives as a tool call

Status: implemented

Part of the sequence described by [A card walks fixed phases — isolation, review, merge, test — and the board owns the order](2026-12-10-task-board-phased-card-workflow.md): this note owns the review stage itself — the separate session, the tool, the verdict and the single rework — while that note owns the order of the phases as a whole.

## Problem

A card could say that its work needs a review (`needReview`), and the board could say who takes that stage (`auto` or `manual`) — but with the mode `auto` nothing actually happened: the card sat in the Review column and waited for a person who had to open the diff and judge it by hand. The gate was a column, not a stage.

The operator asked for the board to take the review itself, with three requirements that shaped every decision below:

- the reviewer must be **separate** — a session that never saw the code being written, so its judgement is not anchored on the reasoning that produced it;
- the verdict must be **structural** — a decision the board reads as a decision, not a phrase the model wrote in the conversation;
- a reviewer that says nothing must **not** be read as an approval.

## Decision

**The merge waits for the verdict.** A card whose gate says `needReview === true` and `needReviewMode === 'auto'` does not get its branch merged back when its run succeeds. `settleIsolation` in `src/host-service.ts` passes `defer: true` into `settleCardIsolation` (`src/host/branch-isolation.ts`), which commits the work onto the card's branch and leaves `merge.status = 'pending'` with the message that the merge waits for the review verdict. The board then merges the branch itself, in `mergeApprovedCard`, when and only when a reviewer approves. The phase rule in `src/core/card-phase.ts` already reads this correctly: a card with an owed review whose merge is not `merged` waits in the Review column, so the deferral needs no second, parallel notion of "where a card waits".

**The reviewer is a separate session with a read-only permission and a brief in its prompt.** `startReview` builds a `TaskRecord` that is the card with its prompt replaced by `reviewPromptSection(brief)`, its expected result and report request dropped, and its permission set to `read-only`, then launches it with `cwd` pointing at the card's own checkout. The session is created fresh (`session/create`), so it has no context of the work: `reuseSession: false` on the reviewer's record makes that explicit. The brief (`reviewBrief` in `src/host-service.ts`) carries the base branch, the card's branch, the base commit, the changed file names, the diff and the card's `runResults` — everything a reviewer needs to judge the change, gathered by the Host out of the card's checkout.

The reviewer runs `read-only` and that is enough: it reads the change, it does not make one. The diff is supplied in the prompt precisely so the reviewer needs no write access at all — the session is a reader of the branch, not an editor of it. No loosening to `workspace-write` was needed, so none was made.

**The verdict arrives through a new tool, `tasks_flow_review`.** The tool takes `taskId`, `approved` and `reason`, and it is the ONLY way a review concludes: a reviewer that only writes prose in the conversation has delivered no verdict. The tool itself decides nothing — it hands the verdict to the Host (`recordReviewVerdict` in `src/host-service.ts`), which records it as `recorded` and answers the same; the board APPLIES the decision when the reviewer session ends, in `pollReviews` (see [A review verdict is applied at the end of the reviewer session](../bug-fix/2026-12-10-task-board-review-verdict-applied-at-session-end.md), which also owns the `crashed` state and the refusal of a second verdict). Applying it is still the board's decision, not the tool's: the merge, the rework and the card going to a person all happen at the session's end. The model-facing description says exactly that, so a reviewer knows its call is the verdict. The tool follows the shape of `tasks_flow_report` in the same file: a JSON output, domain refusals as `ok:false` values the model can react to, and no way to lift the permission confirmation gate.

**Silence is a rejection, and the board has to be awake to notice it.** A reviewer session that ends without calling the tool is recorded as `silent` (`pollReviews`), and a reviewer that could not even be opened is recorded the same way. Silence follows the rejection path: the work is not merged. This exposed a real gap in the board's polling: a card waiting for a verdict has no open execution, so the idle board stood down and never read the roster again — a silent reviewer would have been waited for forever. `reviewInFlight` now keeps the board reading the roster while a reviewer session is open, and it keeps doing so after the reviewer has spoken, because the board watches that session until it ends. A session that ends in an error without a verdict is not silence but `crashed`: the card is labelled for it, waits for a person, and spends no auto-rework on a fault of the board.

**A rejection sends the work back exactly once, in the session where the work happened.** `applyReviewVerdict` uses the board's own rework action (`kind: 'rework'` through `applyBoardAction`), which the ledger serves through `reworkInput` — it refuses a card that never ran or that recorded no session. `reworkSessionFor` then forces the reuse rule (`reusableSessionId` with `force: true`) onto the newest settled session of the card, so the agent continues where it left off: it still has everything it wrote, and only the reviewer's finding is added to it. The instructions of that rework are `reworkInstructionsFor(reason)` — the reviewer's own words, plus the rule that the branch stays on the card's branch and the board merges it.

**Two rounds, never three.** `MAX_REVIEW_ROUNDS` in `src/core/review-verdict.ts` is 2: the first rejection triggers the rework and the review repeats; a second rejection is final — the card waits in the Review column with its verdict label and a person decides. The rework is never triggered twice: the round counter is carried across the rounds, and the card's execution history shows one rework, not two.

**The verdict lives on the card.** `CardIsolation` gained an optional `review` field (`ReviewVerdict` in `src/core/review-verdict.ts`: `status`, `decision`, `reason`, `round`, `reviewedAt`, `sessionId`), written through `ledger.setIsolation`, which touches that field alone. The board's card view reads it (`cardLabels` in `src/client/board/card-view.ts`) and shows a computed label: the review is running, the verdict is recorded and waits for its session, the work was sent back, the reviewer stayed silent, the reviewer session did not finish, the work was approved. The label texts live in the locale dictionaries (`zh` / `en` in `src/client/locales.ts`, `ru` in `packages/dsh-i18n/src/client/ru/tasks-flow.ts`); the reviewer's brief is model-visible text and therefore English only.

## Alternatives considered

**Parsing the reviewer's prose for a verdict.** Rejected: a phrase is not a decision. The board would have to guess whether "looks good" meant approval, and a reviewer that said nothing would be read as a rejection only by accident. A tool call is a decision the model makes deliberately, with the two fields the board needs (approved, reason), and its absence is unambiguous.

**Letting the reviewer write into the card's checkout.** Rejected: the reviewer's job is to judge the change as it stands. A reviewer that edits the branch judges its own edit. The diff and the changed files are supplied in the prompt instead, so `read-only` suffices and the branch is exactly what the run left on it.

**Merging first and reviewing the base branch afterwards.** Rejected: the review would judge the base branch, where the work is already mixed with everyone else's changes, and a rejection could no longer keep the work out of it. The phase order (review, then merge, then test) is already the board's rule; the deferral follows it rather than inventing a second order.

**Reusing the work's own session for the review.** Rejected: that session saw every step of the work and its reasoning. A reviewer anchored on the reasoning that produced the change is not an independent judge, which is the whole point of the separate session.

**Starting the rework in a fresh session.** Rejected: the agent would no longer have what it wrote, and the reviewer's finding would arrive into a conversation that never saw the code. The existing rework mechanism already knows how to continue in the card's own session, and that is what the rejection path uses.

**A second rework after the second rejection.** Rejected: a card that the reviewer rejected twice is a card a person has to look at. Continuing to bounce work between a reviewer and an agent would hide the disagreement instead of surfacing it.

**Letting the reviewer decide the outcome itself.** Rejected: the verdict is a phase of the card's life, not a card edit. The tool carries the decision and the Host applies it, so the rules (one rework, two rounds, merge on approval) live in one place instead of being re-implemented per reviewer.

## Consequences

- A card with an automatic review gate keeps its branch and its checkout until the review concludes; the branch is merged by the board on approval, and the checkout goes with that merge — which the board carries out at the END of the reviewer session, so nothing is removed from under a session that is still reading it. The branch itself is deleted only when the card reaches `done`.
- The board stays awake (reads the roster) while a reviewer session is open, even though such a card has no open execution.
- The model-visible surface grows by one tool: `tasks_flow_review`. The announcement in `src/index.ts` names it, and the guidance-visibility gate counts ten tools now.
- A card whose reviewer never answers is treated as a rejected card, so its work is sent back once — the same path a real rejection takes.
- The host half changes (review phase, new tool, deferral of the merge): the new behavior reaches the running service after the user restarts the DSH service. The client half (labels) needs a page reload.

## Required verification

- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` runs the real board over a real git repository: the approval merges the branch back and completes the card once the reviewer session ends; the reviewer's brief names the branches, the diff, the run result and the tool, and the reviewer session is pinned `read-only`; a rejection sends the work back once, in the very session the work happened in, and the review repeats; a second rejection leaves the card in the Review column with its label and no second rework; a silent reviewer does not approve and does not merge the work; a reviewer session that ends in an error is a named state that costs no rework; a verdict for a card that owes no review, from a session that is not the reviewer, or a second verdict for one round is refused by name.
- `packages/dsh-tasks-flow/tests/workflow-auto-review.spec.ts` fixes WHEN a verdict becomes real — the recorded verdict moves nothing, the card's checkout survives the reviewer's decision and goes with its session, and a crash is observed rather than forgotten.
