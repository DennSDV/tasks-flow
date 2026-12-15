/**
 * The open questions of a card as the board stores them (schema v20): a number
 * to point at, the model's advisory kind, and the history of what people and
 * runs said about the question.
 *
 * A question is a unit of triage, so three facts about it have to hold on the
 * card itself: the number is minted once and never reused (a link `#12/3` must
 * keep pointing at the same question), the kind is the model's advisory mark
 * and reads as a decision when nothing said otherwise, and the entries are the
 * one home of what was said about the question - they survive the compression
 * of the history and a whole-card write.
 *
 * The cases pin the migration of a ledger written before these fields existed,
 * the repair of a hand-edited question, the mark the tile reads, and the one
 * predicate the briefs and the tile share.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hasOperatorMark } from '../src/core/card-results.ts'
import {
  CARD_QUESTION_ENTRIES_LIMIT,
  appendOpenQuestions,
  createTask,
  nextQuestionNumber,
  normalizeOpenQuestions,
  type CardOpenQuestion,
  type QuestionEntry,
  type TaskRecord,
} from '../src/core/tasks.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TASKS_FLOW_PRE_OPEN_QUESTIONS_SCHEMA_VERSION, TASKS_FLOW_SCHEMA_VERSION } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-open-questions-'))
  roots.push(root)
  return root
}

/** A card as the ledger holds it. */
function card(extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Triage the queue', description: 'desc', prompt: 'do it', type: 'bug' }, NOW - 1000, 'card-a'),
    ...extra,
  }
}

/** One question of a card, already numbered. */
function question(overrides: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'question-1',
    text: 'which of the two report formats is the standard one?',
    raisedAt: NOW - 500,
    status: 'open',
    number: 1,
    kind: 'decision',
    entries: [],
    ...overrides,
  }
}

/** One entry of a question's history. */
function entry(overrides: Partial<QuestionEntry> = {}): QuestionEntry {
  return { id: 'entry-1', at: NOW, kind: 'comment', author: 'operator', text: 'use the short format', ...overrides }
}

/** A document of the given generation holding one card with the given rows. */
function writeDocument(root: string, schemaVersion: number, tasks: readonly unknown[]): void {
  writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
    schemaVersion, revision: 12, tasks, scheduler: { timeZone: 'UTC', ledgerId: 'ledger-v20' }, recentRequests: [],
  }), 'utf8')
}

/** A question row as a ledger written before the number, the kind and the entries existed holds it. */
function legacyQuestion(id: string, raisedAt: number): Record<string, unknown> {
  return { id, text: `the question ${id}`, raisedAt, status: 'open' }
}

/** The document on disk, read back. */
function documentOnDisk(root: string): { schemaVersion: number; tasks: TaskRecord[] } {
  return JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8')) as { schemaVersion: number; tasks: TaskRecord[] }
}

describe('the number of an open question', () => {
  it('operator upgrading a ledger written before numbers existed sees every question numbered in the order it was raised', () => {
    // Given a ledger of the previous generation whose card carries two
    // questions in the opposite order to the one they were raised in
    const root = tempRoot()
    writeDocument(root, TASKS_FLOW_PRE_OPEN_QUESTIONS_SCHEMA_VERSION, [card({
      openQuestions: [legacyQuestion('question-late', NOW), legacyQuestion('question-first', NOW - 1000)] as unknown as CardOpenQuestion[],
    })])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)
    const loaded = ledger.state().tasks[0]

    // Then both questions survive, numbered oldest first
    const numbered = [...(loaded?.openQuestions ?? [])].sort((left, right) => left.number - right.number)
    expect(numbered.map(item => item.id)).toEqual(['question-first', 'question-late'])
    expect(numbered.map(item => item.number)).toEqual([1, 2])
    // And each of them reads as a decision nobody has said anything about
    expect(numbered.map(item => item.kind)).toEqual(['decision', 'decision'])
    expect(numbered.map(item => item.entries)).toEqual([[], []])
    // And the card names the number it has not spent yet
    expect(loaded?.questionNextNumber).toBe(3)

    // And the document is written back as the current generation, with the
    // numbers and the counter on it
    const onDisk = documentOnDisk(root)
    expect(onDisk.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
    expect(onDisk.tasks[0]?.questionNextNumber).toBe(3)
    expect([...(onDisk.tasks[0]?.openQuestions ?? [])].sort((left, right) => left.number - right.number).map(item => item.number))
      .toEqual([1, 2])
    ledger.dispose()
  })

  it('operator sees a card never reuse a number after the question that held it disappeared', () => {
    // Given a migrated card that has already spent the numbers one and two
    const root = tempRoot()
    writeDocument(root, TASKS_FLOW_PRE_OPEN_QUESTIONS_SCHEMA_VERSION, [card({
      openQuestions: [legacyQuestion('question-first', NOW - 1000), legacyQuestion('question-late', NOW)] as unknown as CardOpenQuestion[],
    })])
    const migrated = new HostTaskLedger(root, () => NOW)
    expect(migrated.state().tasks[0]?.questionNextNumber).toBe(3)
    migrated.dispose()

    // When the newest question is gone from the document and a later run raises one
    const document = documentOnDisk(root)
    document.tasks[0]!.openQuestions = (document.tasks[0]?.openQuestions ?? []).filter(item => item.id !== 'question-late')
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify(document), 'utf8')
    const reopened = new HostTaskLedger(root, () => NOW)
    reopened.applyRequest('raise-a-question', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-2', result: 'the next run is done', openQuestions: ['a question nobody asked before'] },
    })

    // Then the new question takes the number the card had already spent, and
    // the counter moves past it
    const questions = reopened.state().tasks[0]?.openQuestions ?? []
    const raised = questions.find(item => item.text === 'a question nobody asked before')
    expect(raised?.number).toBe(3)
    expect(reopened.state().tasks[0]?.questionNextNumber).toBe(4)
    // And the question that stayed keeps the number it had
    expect(questions.find(item => item.id === 'question-first')?.number).toBe(1)
    reopened.dispose()
  })

  it('operator sees a newly raised question take the next number of the card and the counter move on', () => {
    // Given a card that has already spent the numbers one and two
    const held = card({ openQuestions: [question({ id: 'question-1', number: 1 }), question({ id: 'question-2', number: 2 })], questionNextNumber: 3 })

    // When one more question is raised on it
    const raised = appendOpenQuestions(held, [{
      id: 'question-3', text: 'shall the old format stay?', raisedAt: NOW, status: 'open', kind: 'decision', entries: [],
    }])

    // Then the new question takes the number the counter names, and the counter
    // names the one after it
    expect(raised.openQuestions.map(item => [item.id, item.number])).toEqual([['question-1', 1], ['question-2', 2], ['question-3', 3]])
    expect(raised.questionNextNumber).toBe(4)
  })

  it('operator sees the counter of a card that never asked anything start from the first number', () => {
    // Given a card without a question and without a counter
    const held = card()

    // When one question is raised on it
    const raised = appendOpenQuestions(held, [{
      id: 'question-1', text: 'which format?', raisedAt: NOW, status: 'open', kind: 'decision', entries: [],
    }])

    // Then the question is the first one and the counter names the second
    expect(raised.openQuestions[0]?.number).toBe(1)
    expect(raised.questionNextNumber).toBe(2)
    // And a card with no question and no counter names no counter at all
    expect(nextQuestionNumber(undefined)).toBeUndefined()
  })
})

describe('the kind of an open question', () => {
  it('operator sees a question the model said nothing about read as one that needs a decision', () => {
    // Given two stored questions, one without a kind and one the model marked as information
    const questions = normalizeOpenQuestions([
      { id: 'question-1', text: 'does the flag need a default?', raisedAt: NOW, status: 'open' },
      { id: 'question-2', text: 'the browser was reloaded', raisedAt: NOW, status: 'open', kind: 'info' },
    ])

    // When the board repairs them
    // Then the unmarked one needs a decision and the marked one stays information
    expect(questions?.map(item => item.kind)).toEqual(['decision', 'info'])
  })

  it('operator sees a question marked with a kind this build does not know read as a decision', () => {
    // Given a question whose kind is a stranger
    const questions = normalizeOpenQuestions([{ id: 'question-1', text: 'why?', raisedAt: NOW, status: 'open', kind: 'urgent' }])

    // When the board repairs it
    // Then the question needs a decision rather than losing itself
    expect(questions?.[0]?.kind).toBe('decision')
  })
})

describe('the history of an open question', () => {
  it('operator sees only the history entries the board can read survive a hand-edited question', () => {
    // Given a question carrying a comment that is too long, an entry of an
    // unknown kind, an entry of an author the board does not trust and an
    // entry with no text at all
    const handEdited = [{
      id: 'question-1',
      text: 'which format?',
      raisedAt: NOW,
      status: 'open',
      entries: [
        entry({ id: 'long', text: 'x'.repeat(80) }),
        entry({ id: 'stranger-kind', kind: 'shout' as QuestionEntry['kind'], text: 'read this' }),
        entry({ id: 'stranger-author', author: 'someone' as QuestionEntry['author'], text: 'and this' }),
        entry({ id: 'blank', text: '   ' }),
      ],
    }]

    // When the card repairs the question under a text limit of 20
    const [repaired] = normalizeOpenQuestions(handEdited, 20) ?? []

    // Then the readable entries survive WHOLE - a limit bounds what the board
    // writes, never what it keeps of what it already stores - and the two
    // strangers are read as what the board can trust
    expect(repaired?.entries.map(item => item.id)).toEqual(['long', 'stranger-kind', 'stranger-author'])
    expect(repaired?.entries[0]?.text).toBe('x'.repeat(80))
    expect(repaired?.entries[1]?.kind).toBe('comment')
    expect(repaired?.entries[2]?.author).toBe('board')
  })

  it('operator sees a stored link to an explanation survive the repair of the history', () => {
    // Given a hand-edited question whose comment links an explanation entry,
    // with a link of the wrong shape that no line can open
    const handEdited = [{
      id: 'question-1',
      text: 'which format?',
      raisedAt: NOW,
      status: 'open',
      entries: [
        entry({ id: 'head', kind: 'explanation', author: 'model', text: 'the short one' }),
        entry({ id: 'link', text: 'Open explanation', linksExplanation: 'head' }),
        entry({ id: 'broken', text: 'Open explanation', linksExplanation: 42 as unknown as string }),
      ],
    }]

    // When the card repairs the question
    const [repaired] = normalizeOpenQuestions(handEdited, 80) ?? []

    // Then the anchor is kept as it was stored, and an anchor that cannot be
    // read is dropped: the line stays a comment, never a link to nothing
    expect(repaired?.entries.find(item => item.id === 'link')?.linksExplanation).toBe('head')
    expect(repaired?.entries.find(item => item.id === 'broken')).not.toHaveProperty('linksExplanation')
  })

  it('operator sees a question the board is told to store nothing of read as no question', () => {
    // Given a hand-written question with a long comment and a limit that says
    // this board stores no such text at all
    const stored = [{
      id: 'question-1',
      text: 'which format?',
      raisedAt: NOW,
      status: 'open',
      entries: [entry({ id: 'long', text: 'x'.repeat(80) })],
    }]

    // When the card repairs it under that limit
    const [repaired] = normalizeOpenQuestions(stored, 0) ?? []

    // Then nothing of it is left to read: the text a board refuses to store is
    // not silently shortened, it is gone by the reading of the setting
    expect(repaired).toBeUndefined()
  })

  it('operator sees a question keep no more history entries than the board stores', () => {
    // Given a question whose history is longer than the board's own cap
    const noisy = [question({
      entries: Array.from({ length: CARD_QUESTION_ENTRIES_LIMIT + 50 }, (_, index) => entry({ id: `entry-${String(index)}` })),
    })]

    // When the card repairs it
    const many = normalizeOpenQuestions(noisy)

    // Then the history is bounded by that cap and the question survives
    expect(many?.[0]?.entries).toHaveLength(CARD_QUESTION_ENTRIES_LIMIT)
  })

  it('operator sees the mark of a question stand only where the operator wrote a comment or a decision', () => {
    // Given questions with every kind of entry the board stores
    const operatorComment = question({ entries: [entry({ kind: 'comment', author: 'operator' })] })
    const operatorDecision = question({ entries: [entry({ kind: 'decision', author: 'operator' })] })
    const operatorInstruction = question({ entries: [entry({ kind: 'instruction', author: 'operator' })] })
    const modelComment = question({ entries: [entry({ kind: 'comment', author: 'model' })] })
    const boardEscalation = question({ entries: [entry({ kind: 'escalation', author: 'board' })] })

    // When the board asks which of them carries the operator's own mark
    // Then only the operator's comment and the operator's decision do
    expect(hasOperatorMark(operatorComment)).toBe(true)
    expect(hasOperatorMark(operatorDecision)).toBe(true)
    expect(hasOperatorMark(operatorInstruction)).toBe(false)
    expect(hasOperatorMark(modelComment)).toBe(false)
    expect(hasOperatorMark(boardEscalation)).toBe(false)
    expect(hasOperatorMark(question())).toBe(false)
  })
})
