# Agent Note: The question dialog shell carries no "write in flight" flag

Status: implemented

Extends [the open questions of a card](../../../../packages/dsh-tasks-flow/docs/features/open-questions.md): that document owns the contract of the open questions and their dialogs; this note owns the reasoning behind the shell's props.

## Problem

The four dialogs of a card's open questions — the explanation, the escalation into a session, the comment, and the window of an explanation a run wrote — are built on one shell, `QuestionModalShell.tsx`. The shell draws the footer, and with it the cancel button ("Close window" in the window of a written explanation); the buttons of the actions themselves are drawn by the dialogs.

The shell's props carried a `pending` flag — "Whether the write is in flight". All four dialogs passed their own write state into it honestly, and the shell only ever accepted it: the cancel button was never gated on it, and no other line of the shell ever read it. The field was born dead in the commit that introduced these dialogs and stayed dead — no test and no contract line ever tied it to anything.

That dead field was one of the eight findings the lint gate refused on `dev`: a value declared, passed and never read.

Two ways out exist, and they are not the same thing. Either the flag is wired up — the shell makes the cancel button inactive while a write is on its way — or it is dropped, and the shell never learns about writes at all.

## Decision

The flag is dropped, and the behaviour of the board stays exactly what it was.

- `QuestionModalShellProps` has no `pending`, and the shell does not know whether a write is on its way. The cancel button of a question dialog is never disabled, and Escape closes the dialog, at any moment of the write.
- The four dialogs that used to pass the flag (`RunResultQuestionExplainModal`, `RunResultQuestionSessionModal`, `RunResultQuestionCommentModal`, `RunResultQuestionExplanationWindow`) keep their own `pending` state and keep gating their own action buttons with it — the submit button, the decision checkbox, the "add to the comment" button. That half of the behaviour is untouched.
- Nothing on the screen changes: before the change and after it, a question dialog closes on Cancel while the answer or the comment is still on its way. The request has already reached the Host by then, and the write lands on the card all the same; what the operator loses is the sight of the dialog closing on the answer's own, and the text of a refusal the Host sends back, because the dialog is gone by then.

The operator chose this way (card #289): the dead field goes, the behaviour does not move.

## Alternatives considered

**Wire the flag up: the shell makes the cancel button inactive while a write is on its way.** Rejected for now, and left as a separate card's business: it is a change of the interface's behaviour, and this repository asks every behaviour change to be pinned by a test and to carry a line in the contract. Inventing that behaviour inside a card that repairs gates would have put it in the wrong place. If the operator wants it, the field comes back to the shell together with that card's test and its contract line — the cancel button is the only thing that would read it, so nothing else has to change.

**Leave the field in place and silence the linter.** Rejected: the field promises that the shell knows whether the write is in flight, and the shell does not keep that promise, while the four call sites keep feeding it. A lint waiver would keep the promise in the interface for as long as the waiver lives.

## Consequences

- The shell's props are smaller and mean what they say: every prop of the question shell is read by the shell.
- The lint gate has nothing left to say about the question dialogs: the finding the dead `pending` produced is gone.
- The behaviour is stated instead of accidental: `packages/dsh-tasks-flow/docs/features/open-questions.md` says that the question shell has no "write in flight" field, that Cancel closes the dialog during a write, and that the dialogs gate their own action buttons.
- The operator still cannot lose a write by cancelling: the request is already at the Host, so the answer or the comment lands on the card anyway — the operator only stops seeing the dialog, and a refusal arrives with no window left to read it in.
- Blocking Cancel during a write is not implemented. It is a behaviour change of its own and needs its own card, a test and a contract line.

## Testing

`packages/dsh-tasks-flow/tests/run-results-view.spec.tsx` pins the behaviour this decision keeps: while the comment write is on its way, the dialog's own submit button is disabled, the cancel button is not, and pressing Cancel closes the dialog.

## Required verification

- `packages/dsh-tasks-flow/tests/run-results-view.spec.tsx` — "operator cancelling a comment while the write is on its way closes the window".
- `pnpm lint` — the finding of the dead `pending` is gone and no other finding appeared.
- `pnpm test:standards` — the new test keeps the business-test discipline (the role in the title, Given / When / Then in the body).
