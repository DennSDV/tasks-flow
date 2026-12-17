/**
 * One matter, one question: a card that runs twice does not ask twice.
 *
 * A card sent back to work - after a review, after a returned report, after an
 * answer - reports again, and the report of the second run restates the questions
 * of the first one in reshaped words. An exact text test only catches a copy, so
 * the restated matter came back as a second question: the person answered it
 * twice, and escalating either copy opened a second card for one question. The
 * rules here are the board's own: the words of two texts decide whether they ask
 * the same thing (`isSameQuestionText` in `src/core/tasks.ts`), and the write path
 * applies that match (`appendQuestions` in `src/core/use-cases/task-result.ts`).
 */
import { describe, expect, it } from 'vitest'
import { applyReportResult, type ReportResultAction } from '../src/core/use-cases/task-result.ts'
import { createTask, isSameQuestionText, questionFullText, type CardOpenQuestion, type TaskRecord } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

/** One card, stamped before NOW. */
function card(id: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW - 1000, id), ...extra }
}

/** One card carrying one question written the way the first run stated it. */
function cardAsking(id: string, question: Partial<CardOpenQuestion> = {}): TaskRecord {
  return card(id, {
    openQuestions: [{
      id: 'question-1',
      number: 1,
      text: FIRST,
      raisedAt: NOW - 500,
      raisedByResultId: 'result-0',
      status: 'open',
      kind: 'decision',
      entries: [],
      ...question,
    }],
  })
}

/** One record action raising the given questions. */
function record(taskId: string, openQuestions: string[]): ReportResultAction {
  return {
    kind: 'report-result',
    taskId,
    operation: 'record',
    record: { resultId: 'result-2', result: 'the work is reported again', openQuestions },
  }
}

/** The question the first run asked, as a person reshapes it in the second one. */
const FIRST = 'Should the type badge of a feature card row stay compact - an icon alone - or show its word too, given that a feature gathers many cards?'
/** The same question restated: the same words, a different shape. */
const RESTATED = 'Should the type badge in the row of the feature card list stay compact (an icon alone) or show the icon and its word too: a feature gathers many cards and the row grows wider.'
/** Another question of the same card, about the same feature but another matter. */
const ANOTHER = 'Should the context of a feature carry a limit or a status filter now that research and bug cards are part of it?'
/** The pair the board actually doubled on a card, in its own language. */
const RUSSON_FIRST = 'Критерий «непосредственная связь» (тот же компонент, та же область кода, ссылка в тексте) записан только словами в подсказке формы привязки: доска не может проверить его сама. Если нужен машинно-проверяемый признак (например, поле «связано с фичей» у карточки), это отдельное решение и отдельная правка контракта.'
const RUSSON_RESTATED = 'Критерий «непосредственная связь» (тот же компонент, та же область кода, ссылка в тексте) записан словами в подсказке формы привязки: доска сама его проверить не может. Если нужен машинно-проверяемый признак, это отдельное решение и отдельная правка контракта.'

describe('the words that make one question', () => {
  it('operator sees a reworded restatement read as the question it restates', () => {
    // Given the same matter stated twice, the second time reshaped
    // When the board compares the two texts
    // Then the two are the one question
    expect(isSameQuestionText(FIRST, RESTATED)).toBe(true)
    // And the rule holds in the language the board's own cards are written in
    expect(isSameQuestionText(RUSSON_FIRST, RUSSON_RESTATED)).toBe(true)
  })

  it('operator sees case, punctuation and the order of the words carry no weight', () => {
    // Given two texts that differ by nothing but their shape
    // When the board compares them
    // Then the words decide, and the shape does not
    expect(isSameQuestionText(
      'The board checks the link of a card to a feature by nothing: the criterion lives in the hint of the form.',
      'the criterion lives IN the hint of the form - the board checks the link of a card to a feature by nothing.',
    )).toBe(true)
  })

  it('operator sees two different questions of one card stay two questions', () => {
    // Given two questions about one feature and two different matters
    // When the board compares them
    // Then they are not the same question, however many words they share
    expect(isSameQuestionText(FIRST, ANOTHER)).toBe(false)
    expect(isSameQuestionText(RUSSON_FIRST, ANOTHER)).toBe(false)
  })

  it('operator sees a question too short to carry evidence matched by its words alone', () => {
    // Given two short questions that turn on one word, and a short one stated twice
    // When the board compares them
    // Then the word overlap decides nothing: a short text matches its very same
    // words, whatever the case and the punctuation around them
    expect(isSameQuestionText('Does the run need a report?', 'Does the run need a reviewer?')).toBe(false)
    expect(isSameQuestionText('Does the run need a report?', ' does the run need a report ')).toBe(true)
  })
})

describe('the second run of a card', () => {
  it('operator sees a restated question of the first run add no second question', () => {
    // Given a card that already carries the question
    const tasks = [cardAsking('card-a')]

    // When a second run restates that very question in its own words
    const outcome = applyReportResult(tasks, record('card-a', [RESTATED]), NOW)

    // Then the card carries one question, with the number and the text it had
    const questions = outcome.tasks[0]?.openQuestions ?? []
    expect(questions).toHaveLength(1)
    expect(questions[0]?.id).toBe('question-1')
    expect(questions[0]?.number).toBe(1)
    expect(questions[0]?.text).toBe(FIRST)
  })

  it('operator sees the restated question traced in the record that restated it', () => {
    // Given a card that already carries the question
    const tasks = [cardAsking('card-a')]

    // When a second run restates it
    const outcome = applyReportResult(tasks, record('card-a', [RESTATED]), NOW)

    // Then the record of that run still says what it asked: the trace of a run
    // belongs to the run, and the card holds one question
    expect(outcome.tasks[0]?.runResults?.[0]?.raisedQuestions).toEqual([RESTATED])
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(1)
  })

  it('operator sees a new question raised next to a restated one', () => {
    // Given a card that already carries one question
    const tasks = [cardAsking('card-a')]

    // When a second run restates that question and asks another one as well
    const outcome = applyReportResult(tasks, record('card-a', [RESTATED, ANOTHER]), NOW)

    // Then the card carries two questions, and the new one takes the next number
    const questions = outcome.tasks[0]?.openQuestions ?? []
    expect(questions).toHaveLength(2)
    expect(questions[0]?.text).toBe(FIRST)
    expect(questions[1]?.text).toBe(ANOTHER)
    expect(questions[1]?.number).toBe(2)
    expect(outcome.tasks[0]?.questionNextNumber).toBe(3)
  })

  it('operator sees a restated question inside one report collapse into one', () => {
    // Given a card without any question
    const tasks = [card('card-a')]

    // When one run states the same matter twice in reshaped words
    const outcome = applyReportResult(tasks, record('card-a', [FIRST, RESTATED]), NOW)

    // Then the card holds the first statement of it
    const questions = outcome.tasks[0]?.openQuestions ?? []
    expect(questions).toHaveLength(1)
    expect(questions[0]?.text).toBe(FIRST)
  })

  it('operator sees a restated question leave the state the person gave it', () => {
    // Given a question the person has already closed
    const tasks = [cardAsking('card-a', { status: 'resolved', resolvedAt: NOW - 200 })]

    // When a second run restates it
    const outcome = applyReportResult(tasks, record('card-a', [RESTATED]), NOW)

    // Then the question stays closed: a run restating a matter is not a person
    // reopening it, and the card gains no second copy to answer
    const question = outcome.tasks[0]?.openQuestions?.[0]
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(1)
    expect(question?.status).toBe('resolved')
    expect(question?.resolvedAt).toBe(NOW - 200)
  })

  it('operator sees a restated question leave the card an escalation went to', () => {
    // Given a question escalated into a card of its own
    const tasks = [cardAsking('card-a', { status: 'escalated', escalatedCardId: 'card-b' })]

    // When a second run restates it
    const outcome = applyReportResult(tasks, record('card-a', [RESTATED]), NOW)

    // Then the question stays escalated and still names that card
    const question = outcome.tasks[0]?.openQuestions?.[0]
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(1)
    expect(question?.status).toBe('escalated')
    expect(question?.escalatedCardId).toBe('card-b')
  })

  it('operator sees a restatement of the whole of a long question match its head', () => {
    // Given a question longer than one piece, whose rest lives in its history
    const head = 'The board states the criterion of a direct link between a card and a feature in words only'
    const tail = 'so nothing on the board checks it and a machine-readable sign of the link is a separate decision'
    const long = `${head}: ${tail}`
    const tasks = [cardAsking('card-a', {
      text: `${head}: ${tail.slice(0, 8)}`,
      entries: [{ id: 'entry-1', at: NOW - 400, kind: 'comment', author: 'board', text: tail, carries: 'question' }],
    })]

    // When a second run restates the whole of it
    const outcome = applyReportResult(tasks, record('card-a', [long]), NOW)

    // Then the match reads the question whole, head and carry alike
    expect(questionFullText(outcome.tasks[0]?.openQuestions?.[0] ?? { text: '', entries: [] })).toContain(tail)
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(1)
  })
})
