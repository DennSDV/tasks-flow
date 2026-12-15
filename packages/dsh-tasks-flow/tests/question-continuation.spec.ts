/**
 * Answering an open question of a card with a run of its own.
 *
 * A question the work left open is answered by a person, and the answer is
 * work: either an explanation of what the model already knows, or an
 * instruction it has to act on. Neither is the card's own work — an answer
 * never becomes the card's result, never turns the tile red when it could not
 * be delivered, and never owes the card a report — but an instruction that was
 * asked to go through the workflow judges the card by that workflow.
 *
 * These cases pin the rules of that run at the level the board itself works
 * on: the use case that decides what an answer is, the ledger that opens the
 * run, and the prompt the running session reads.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { latestRunResult } from '../src/core/card-results.ts'
import { cardOutcome } from '../src/client/board/card-view.ts'
import { reportMissing } from '../src/core/card-phase.ts'
import {
  CONTINUATION_WORDS_MAX_LENGTH,
  startExecution,
  type CardOpenQuestion,
  type TaskRecord,
} from '../src/core/tasks.ts'
import {
  gatesRefusalOf,
  prepareQuestionContinuation,
  REFUSED_ARCHIVED,
  REFUSED_CLOSED_QUESTION,
  REFUSED_INTENT,
  REFUSED_NO_CARD,
  REFUSED_NO_QUESTION,
  REFUSED_NO_WORDS,
  REFUSED_ROUTE,
  REFUSED_RUNNING,
  type QuestionContinuationRequest,
} from '../src/core/use-cases/task-question-continuation.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { promptText, type QuestionContinuationPrompt } from '../src/host-runner.ts'

const NOW = 1_700_000_000_000
const CARD = 'card-a'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A ledger on a scratch directory, disposed after the case. */
function ledgerAt(): HostTaskLedger {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-continuation-'))
  roots.push(root)
  return new HostTaskLedger(root, () => NOW)
}

/** A board holding one feature and one card under it. */
function board(): HostTaskLedger {
  const ledger = ledgerAt()
  ledger.applyRequest('create-feature', {
    kind: 'create',
    id: 'feature-1',
    input: { workspaceId: 'ws-1', title: 'the feature', description: '', prompt: '', type: 'feature' },
  })
  ledger.applyRequest('create-card', {
    kind: 'create',
    id: CARD,
    input: {
      workspaceId: 'ws-1',
      title: 'the card',
      description: '',
      prompt: 'do the work',
      type: 'task',
      parentId: 'feature-1',
      isolationMode: 'worktree',
    },
  })
  return ledger
}

/** The card the board holds, as the ledger has it now. */
function theCard(ledger: HostTaskLedger): TaskRecord {
  return ledger.getTask(CARD) as TaskRecord
}

/** One open question of the card, as the ledger holds it. */
function question(extra: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'question-1',
    text: 'which of the two report formats is the standard one?',
    raisedAt: NOW - 500,
    number: 1,
    kind: 'decision',
    entries: [],
    status: 'open',
    ...extra,
  }
}

/** Put one open question on the card the board holds. */
function withQuestion(ledger: HostTaskLedger, extra: Partial<CardOpenQuestion> = {}): void {
  ledger.saveTaskRecord({ ...theCard(ledger), openQuestions: [question(extra)] })
}

/**
 * Close the card the way a finished run does: the work settles and the card
 * reaches its last column.
 * @param ledger - the board.
 * @returns the card, now done and holding one settled run.
 */
function closeTheCard(ledger: HostTaskLedger): TaskRecord {
  ledger.saveTaskRecord(startExecution(theCard(ledger), NOW - 20_000, 'exec-1').task)
  ledger.attachSession(CARD, 'exec-1', 'session-1')
  ledger.settle(CARD, 'exec-1', 'succeeded')
  return theCard(ledger)
}

/** An answer to the card's question, as the operator stated it. */
function answer(extra: Partial<QuestionContinuationRequest> = {}): QuestionContinuationRequest {
  return { taskId: CARD, questionId: 'question-1', intent: 'explain', route: 'reuse', ...extra }
}

describe('what the board accepts as an answer', () => {
  it('operator gets a refusal for a card the board does not hold', () => {
    // Given a board that holds the card
    const ledger = board()
    withQuestion(ledger)

    // When the answer names a card that is not there
    const prepared = prepareQuestionContinuation(ledger.allTasks(), answer({ taskId: 'another-card' }), NOW)

    // Then nothing is answered
    expect(prepared).toMatchObject({ applied: false, error: REFUSED_NO_CARD })
    ledger.dispose()
  })

  it('operator gets a refusal for an archived card', () => {
    // Given a card on the archive
    const ledger = board()
    withQuestion(ledger)
    ledger.saveTaskRecord({ ...theCard(ledger), archivedAt: NOW })

    // When the operator answers its question
    const prepared = prepareQuestionContinuation(ledger.allTasks(), answer(), NOW)

    // Then the archived card is read-only as a whole
    expect(prepared).toMatchObject({ applied: false, error: REFUSED_ARCHIVED })
    ledger.dispose()
  })

  it('operator gets a refusal while the card is at work, and the host may still hand the answer to the run that asked', () => {
    // Given a card whose run is open
    const ledger = board()
    withQuestion(ledger)
    ledger.saveTaskRecord(startExecution(theCard(ledger), NOW - 1_000, 'exec-1').task)

    // When the answer arrives and no run is waiting for it
    const refused = prepareQuestionContinuation(ledger.allTasks(), answer(), NOW)

    // Then a second run is refused: two agents never write one checkout
    expect(refused).toMatchObject({ applied: false, error: REFUSED_RUNNING })

    // And the answer the Host found a waiting run for is accepted on that run
    const absorbed = prepareQuestionContinuation(ledger.allTasks(), answer({ absorbed: true }), NOW)
    expect(absorbed).toMatchObject({ applied: true, questionText: question().text })
    ledger.dispose()
  })

  it('operator gets a refusal for a question that is not open any more', () => {
    // Given a card with one closed question and one question nobody raised
    const ledger = board()
    withQuestion(ledger, { status: 'resolved', resolvedAt: NOW - 100 })

    // When the operator answers the closed question, or one that is not there
    const closed = prepareQuestionContinuation(ledger.allTasks(), answer(), NOW)
    const missing = prepareQuestionContinuation(ledger.allTasks(), answer({ questionId: 'question-9' }), NOW)

    // Then neither of them is answered
    expect(closed).toMatchObject({ applied: false, error: REFUSED_CLOSED_QUESTION })
    expect(missing).toMatchObject({ applied: false, error: REFUSED_NO_QUESTION })
    ledger.dispose()
  })

  it('operator asking for an explanation may say nothing, and an instruction may not', () => {
    // Given a card holding one open question
    const ledger = board()
    withQuestion(ledger)

    // When an explanation states no words, and an instruction states none
    const explained = prepareQuestionContinuation(ledger.allTasks(), answer({ intent: 'explain' }), NOW)
    const instructed = prepareQuestionContinuation(ledger.allTasks(), answer({ intent: 'instruction' }), NOW)

    // Then "explain it" is a complete request and "do it" is not
    expect(explained).toMatchObject({ applied: true })
    expect(explained.continuation?.words).toBe('')
    expect(instructed).toMatchObject({ applied: false, error: REFUSED_NO_WORDS })
    ledger.dispose()
  })

  it('operator sees the words of an instruction trimmed to the bound the board keeps', () => {
    // Given a card holding one open question
    const ledger = board()
    withQuestion(ledger)

    // When the instruction is long and surrounded by spaces
    const words = 'x'.repeat(CONTINUATION_WORDS_MAX_LENGTH + 500)
    const prepared = prepareQuestionContinuation(ledger.allTasks(), answer({ intent: 'instruction', words: '  ' + words + '  ' }), NOW)

    // Then the run carries the words the board can keep
    expect(prepared.continuation?.words).toHaveLength(CONTINUATION_WORDS_MAX_LENGTH)
    expect(prepared.continuation?.words).toBe(words.slice(0, CONTINUATION_WORDS_MAX_LENGTH))
    ledger.dispose()
  })

  it('operator gets a refusal for an intent and a route this build does not know', () => {
    // Given a card holding one open question
    const ledger = board()
    withQuestion(ledger)

    // When the answer names an intent or a conversation this board has no rule for
    const intent = prepareQuestionContinuation(ledger.allTasks(), answer({ intent: 'summarise' as never }), NOW)
    const route = prepareQuestionContinuation(ledger.allTasks(), answer({ route: 'somewhere' as never }), NOW)

    // Then neither of them opens a run
    expect(intent).toMatchObject({ applied: false, error: REFUSED_INTENT })
    expect(route).toMatchObject({ applied: false, error: REFUSED_ROUTE })
    ledger.dispose()
  })

  it('operator sees an explanation carry no gates even when the answer states them', () => {
    // Given a card whose branch the workflow could judge
    const ledger = board()
    withQuestion(ledger)

    // When an explanation states a review and a test
    const prepared = prepareQuestionContinuation(
      ledger.allTasks(),
      answer({ intent: 'explain', needReview: true, testMode: 'auto' }),
      NOW,
    )

    // Then nothing is judged: an explanation changes nothing
    expect(prepared).toMatchObject({ applied: true })
    expect(prepared.continuation?.gates).toBeUndefined()
    ledger.dispose()
  })

  it('operator sees the gates of an instruction refused where no branch exists to judge them', () => {
    // Given a research card, an experiment card, and a card working in the
    // project's own checkout
    const ledger = board()
    withQuestion(ledger)
    const card = theCard(ledger)

    // When the answer asks for a review or a test
    const research = gatesRefusalOf({ ...card, type: 'research' })
    const experiment = gatesRefusalOf({ ...card, type: 'experiment' })
    const unisolated = gatesRefusalOf({ ...card, isolationMode: 'off' })
    const isolated = gatesRefusalOf(card)

    // Then only the card with a branch of its own may ask for them
    expect(research).toContain('never reaches the base branch')
    expect(experiment).toContain('never reaches the base branch')
    expect(unisolated).toContain('isolation mode')
    expect(isolated).toBeUndefined()
    ledger.dispose()
  })

  it('operator sees the prepared answer carry the question, the words and the column to return to', () => {
    // Given a card waiting for its review
    const ledger = board()
    withQuestion(ledger)
    ledger.saveTaskRecord({ ...theCard(ledger), status: 'review' })

    // When the operator instructs the run
    const prepared = prepareQuestionContinuation(
      ledger.allTasks(),
      answer({ intent: 'instruction', words: 'take the short format', route: 'new' }),
      NOW,
    )

    // Then the answer names the question, the words and the column it found
    expect(prepared.continuation).toEqual({
      questionId: 'question-1',
      questionNumber: 1,
      intent: 'instruction',
      words: 'take the short format',
      route: 'new',
      previousStatus: 'review',
    })
    ledger.dispose()
  })
})

describe('the run that answers an open question', () => {
  it('operator sees an explanation open a run and hand the card back where the question found it', () => {
    // Given a done card holding one open question
    const ledger = board()
    closeTheCard(ledger)
    withQuestion(ledger)

    // When the operator asks for an explanation
    ledger.applyRequest('answer-1', {
      kind: 'question-continuation',
      taskId: CARD,
      questionId: 'question-1',
      intent: 'explain',
      route: 'reuse',
    })

    // Then the card is at work and the run records what it answers
    const atWork = theCard(ledger)
    expect(atWork.status).toBe('running')
    const run = atWork.executions.at(-1)
    expect(run?.continuation).toMatchObject({ questionId: 'question-1', intent: 'explain', previousStatus: 'done' })
    expect(atWork.runGates).toBeUndefined()

    // And when the answer arrives the card is exactly where it was: answering
    // a question neither closes the card nor moves it
    ledger.settle(CARD, run?.id ?? '', 'succeeded')
    expect(theCard(ledger).status).toBe('done')
    ledger.dispose()
  })

  it('operator sees an answer that could not be delivered leave the card as it was, with its own result intact', () => {
    // Given a done card that reported its work and holds one open question
    const ledger = board()
    ledger.saveTaskRecord({ ...theCard(ledger), reportResults: true })
    closeTheCard(ledger)
    ledger.applyRequest('report-1', {
      kind: 'report-result',
      taskId: CARD,
      operation: 'record',
      record: { resultId: 'result-1', result: 'the widget answers both formats' },
    })
    withQuestion(ledger)

    // When the answer is asked for and its session crashes
    ledger.applyRequest('answer-1', {
      kind: 'question-continuation',
      taskId: CARD,
      questionId: 'question-1',
      intent: 'explain',
      route: 'reuse',
    })
    const run = theCard(ledger).executions.at(-1)
    ledger.settle(CARD, run?.id ?? '', 'failed', 'the session died before it answered')

    // Then the card is back where it was and its own account is still the one
    // it reports: an answer is not the work of the card
    const after = theCard(ledger)
    expect(after.status).toBe('done')
    expect(latestRunResult(after)?.result).toBe('the widget answers both formats')
    expect(cardOutcome(after, false).tone).toBe('succeeded')
    ledger.dispose()
  })

  it('operator sees an answer owe the card no report, so a silent one is not a failure', () => {
    // Given a card that asks its runs for a report and holds one open question
    const ledger = board()
    ledger.saveTaskRecord({ ...theCard(ledger), reportResults: true })
    closeTheCard(ledger)
    withQuestion(ledger)

    // When the answering run settles without writing anything down
    ledger.applyRequest('answer-1', {
      kind: 'question-continuation',
      taskId: CARD,
      questionId: 'question-1',
      intent: 'explain',
      route: 'reuse',
    })
    const opened = theCard(ledger).executions.at(-1)
    expect(reportMissing(ledger.getTask(CARD) as TaskRecord, opened as never)).toBe(false)
    ledger.settle(CARD, opened?.id ?? '', 'succeeded')

    // Then the run keeps the success the turn earned
    const run = theCard(ledger).executions.at(-1)
    expect(run?.result).toBe('succeeded')
    expect(run?.errorCode).toBeUndefined()
    ledger.dispose()
  })

  it('operator sees an instruction write their words on the question and run under the gates it asked for', () => {
    // Given a done card holding one open question
    const ledger = board()
    closeTheCard(ledger)
    withQuestion(ledger)

    // When the operator instructs the run through the workflow
    ledger.applyRequest('answer-1', {
      kind: 'question-continuation',
      taskId: CARD,
      questionId: 'question-1',
      intent: 'instruction',
      words: 'take the short format and prove it parses',
      route: 'new',
      needReview: true,
      testMode: 'auto',
    })

    // Then the question carries the operator's words and the run carries its gates
    const atWork = theCard(ledger)
    const updated = atWork.openQuestions?.[0]
    expect(updated?.status).toBe('open')
    expect(updated?.entries?.[0]).toMatchObject({ kind: 'comment', author: 'operator', text: 'take the short format and prove it parses' })
    expect(atWork.runGates).toEqual({ needReview: true, testMode: 'auto' })
    expect(atWork.executions.at(-1)?.continuation?.gates).toEqual({ needReview: true, testMode: 'auto' })

    // And when the instruction came through, the card enters the workflow it
    // asked for instead of closing
    ledger.settle(CARD, atWork.executions.at(-1)?.id ?? '', 'succeeded')
    expect(theCard(ledger).status).toBe('review')
    ledger.dispose()
  })

  it('operator gets a refusal for gates on a card that works in the project checkout', () => {
    // Given a card without a branch of its own
    const ledger = board()
    ledger.saveTaskRecord({ ...theCard(ledger), isolationMode: 'off' })
    closeTheCard(ledger)
    withQuestion(ledger)

    // When the operator asks the instruction for a review
    const attempt = () => ledger.applyRequest('answer-1', {
      kind: 'question-continuation',
      taskId: CARD,
      questionId: 'question-1',
      intent: 'instruction',
      words: 'take the short format',
      route: 'new',
      needReview: true,
    })

    // Then the board refuses it and nothing is opened
    expect(attempt).toThrow(/isolation mode/)
    expect(theCard(ledger).executions).toHaveLength(1)
    expect(theCard(ledger).status).toBe('done')
    ledger.dispose()
  })

  it('operator gets a refusal for a second run on a card whose run is at work', () => {
    // Given a card whose run is open and holds one open question
    const ledger = board()
    withQuestion(ledger)
    ledger.saveTaskRecord(startExecution(theCard(ledger), NOW - 1_000, 'exec-1').task)

    // When the answer arrives without the Host having found a waiting run
    const attempt = () => ledger.applyRequest('answer-1', {
      kind: 'question-continuation',
      taskId: CARD,
      questionId: 'question-1',
      intent: 'explain',
      route: 'reuse',
    })

    // Then no second run is opened
    expect(attempt).toThrow(REFUSED_RUNNING)
    expect(theCard(ledger).executions).toHaveLength(1)
    ledger.dispose()
  })

  it('operator sees the host hand the answer to the run that asked, with no second run opened', () => {
    // Given a card whose run is open and waiting for the answer
    const ledger = board()
    withQuestion(ledger)
    ledger.saveTaskRecord(startExecution(theCard(ledger), NOW - 1_000, 'exec-1').task)

    // When the Host writes the answer onto that run
    ledger.applyRequest('answer-1', {
      kind: 'question-continuation',
      taskId: CARD,
      questionId: 'question-1',
      intent: 'instruction',
      words: 'take the short format',
      route: 'reuse',
      needReview: true,
      absorbed: true,
    })

    // Then one run carries the answer, its gates and the column it found
    const card = theCard(ledger)
    expect(card.executions).toHaveLength(1)
    expect(card.executions[0]?.continuation).toMatchObject({
      questionId: 'question-1',
      intent: 'instruction',
      absorbed: true,
      previousStatus: 'running',
    })
    expect(card.runGates).toEqual({ needReview: true })
    ledger.dispose()
  })
})

describe('what the run that answers a question is told', () => {
  /** The answer the prompt of a run states. */
  function promptAnswer(continued: boolean): QuestionContinuationPrompt {
    return {
      questionId: 'question-1',
      questionNumber: 1,
      questionText: 'which of the two report formats is the standard one?',
      intent: 'explain',
      words: 'say it in one sentence',
      continued,
    }
  }

  /** A card with a number, a body and a report request. */
  function numberedCard(ledger: HostTaskLedger): TaskRecord {
    return { ...theCard(ledger), number: 12, reportResults: true }
  }

  it('operator sees an answer given in the raising conversation carry the question alone', () => {
    // Given a card that asks its runs for a report
    const ledger = board()
    const card = numberedCard(ledger)

    // When the answer runs in the conversation that raised the question
    const prompt = promptText(card, { continuation: promptAnswer(true), workReport: { cardId: CARD } })

    // Then the block names the question and the words, and the card body and
    // the report request are not repeated: that conversation holds them
    expect(prompt).toContain('Open question #12/1:')
    expect(prompt).toContain('"which of the two report formats is the standard one?"')
    expect(prompt).toContain("Operator's words:\nsay it in one sentence")
    expect(prompt).toContain('"answer-question"')
    expect(prompt).not.toContain('do the work')
    expect(prompt).not.toContain('Report this run on card')
    ledger.dispose()
  })

  it('operator sees an answer given in a conversation that does not hold the card point at the card instead of repeating its prompt', () => {
    // Given a card that asks its runs for a report
    const ledger = board()
    const card = numberedCard(ledger)

    // When the answer runs in a conversation the card never worked in
    const prompt = promptText(card, { continuation: promptAnswer(false), workReport: { cardId: CARD } })

    // Then the block carries the question and the words, names the card to read,
    // and repeats none of the card's own prompt
    expect(prompt).toContain('Open question #12/1:')
    expect(prompt).toContain('"which of the two report formats is the standard one?"')
    expect(prompt).toContain(CARD)
    expect(prompt).toContain('tasks_flow_get')
    expect(prompt).not.toContain('do the work')
    expect(prompt).not.toContain('Report this run on card')
    expect(prompt).not.toContain('Task board instructions for this run')
    expect(prompt).not.toContain('This run was started from a task card')
    ledger.dispose()
  })

  it('operator sees two answers of the same question cost the same new words, never the card prompt again', () => {
    // Given a card with a report request, a yardstick and a tag hint
    const ledger = board()
    const card = {
      ...numberedCard(ledger),
      expectedResult: 'the report contract names one format',
      tags: [{ name: 'reports', promptPrefix: 'keep the report short' }],
    }

    // When the same question is answered twice in a conversation that never saw
    // the card, and once more in the conversation that did
    const first = promptText(card, { continuation: promptAnswer(false), workReport: { cardId: CARD } })
    const second = promptText(card, { continuation: promptAnswer(false), workReport: { cardId: CARD } })
    const inPlace = promptText(card, { continuation: promptAnswer(true), workReport: { cardId: CARD } })

    // Then the two requests are the same words, and neither drags the framing of
    // a card launch along with it: no block header, no report duty, no tag
    // hints, no skills, no launch context, no yardstick section
    expect(second).toBe(first)
    for (const prompt of [first, inPlace]) {
      expect(prompt).not.toContain('Task board instructions for this run')
      expect(prompt).not.toContain('Report this run on card')
      expect(prompt).not.toContain('Tag hints')
      expect(prompt).not.toContain('Skills for this run')
      expect(prompt).not.toContain('Expected result (written by the person who created the card)')
      expect(prompt).not.toContain('the report contract names one format')
      expect(prompt).not.toContain('do the work')
    }
    // The conversation that holds the card is told the answer alone
    expect(inPlace).not.toContain('tasks_flow_get')
    // The one that does not is told the card to read, by its id
    expect(first).toContain('read the card ' + CARD + ' with tasks_flow_get')
  })
})
