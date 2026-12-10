/**
 * The candidate list of the related-card picker: the pool of cards that may be
 * linked at all, and the filters the operator narrows that pool with.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LINK_CANDIDATE_TYPES,
  LINK_CANDIDATE_STATUSES,
  LINK_CANDIDATE_TYPES,
  filterLinkCandidates,
  linkCandidatePool,
  matchesLinkQuery,
} from '../src/core/link-candidates.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

function card(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

describe('the pool of linkable cards', () => {
  it('operator opening the picker sees every card that may be linked', () => {
    // Given a board of four cards, one of them the card that holds the link,
    // one archived and one already named
    const subject = card('subject', { type: 'task', relatedTaskIds: ['linked'] })
    const tasks = [
      subject,
      card('linked', { type: 'task' }),
      card('archived', { type: 'task', archivedAt: NOW }),
      card('free', { type: 'task' }),
    ]

    // When the pool is read
    const pool = linkCandidatePool(tasks, subject)

    // Then the card itself and the one already named are out, and the archived
    // card stays in: a link that points at an archived card is still only
    // context, and the Host records it
    expect(pool.map(entry => entry.id)).toEqual(['archived', 'free'])
  })

  it('operator opening the picker sees a feature among the cards that may be linked', () => {
    // Given a board with a feature and a task beside it
    const subject = card('subject', { type: 'task' })
    const tasks = [subject, card('feature', { type: 'feature' }), card('task', { type: 'task' })]

    // When the pool is read
    const pool = linkCandidatePool(tasks, subject)

    // Then the feature is in it: the relation is not narrowed by a kind
    expect(pool.map(entry => entry.id)).toEqual(['feature', 'task'])
  })
})

describe('the kind filter of the picker', () => {
  it('operator reading the kind filter sees that a feature is not ticked by default', () => {
    // Given the picker that opens with its kind filter
    // When the default of the kind filter is read
    const kinds = DEFAULT_LINK_CANDIDATE_TYPES

    // Then a task, a bug, a research card and an experiment card are ticked
    // and a feature is not: a finding of a research card and a finding of an
    // experiment card are the neighbours a card is linked to, and a feature is
    // the coarse container rather than the neighbour
    expect(kinds).toEqual(['task', 'bug', 'research', 'experiment'])
    expect(kinds).not.toContain('feature')
  })

  it('operator reading the kind filter sees every kind it may tick', () => {
    // Given the picker that opens with its kind filter
    // When the kinds of the filter are read
    const kinds = LINK_CANDIDATE_TYPES

    // Then all five kinds are there
    expect(kinds).toEqual(['feature', 'task', 'bug', 'research', 'experiment'])
  })

  it('operator reading the status filter sees every status of the board', () => {
    // Given the picker that opens with its status filter
    // When the statuses of the filter are read
    const statuses = LINK_CANDIDATE_STATUSES

    // Then every column of the board is there
    expect(statuses).toEqual(['backlog', 'todo', 'running', 'test', 'review', 'done'])
  })
})

describe('the narrowing of the candidate list', () => {
  it('operator searching by a word sees the cards that carry it', () => {
    // Given two cards, one of them carrying the word in its title
    const tasks = [card('alpha', { type: 'task', title: 'Alpha login' }), card('beta', { type: 'task', title: 'Beta export' })]

    // When the list is narrowed by the word
    const found = filterLinkCandidates(tasks, { query: 'login', statuses: LINK_CANDIDATE_STATUSES, types: LINK_CANDIDATE_TYPES })

    // Then only the card that carries the word is left
    expect(found.map(entry => entry.id)).toEqual(['alpha'])
  })

  it('operator searching by a word sees the card that carries it in its description', () => {
    // Given a card whose description carries the word
    const tasks = [card('alpha', { type: 'task', description: 'handles the login flow' })]

    // When the needle is matched
    const matched = matchesLinkQuery(tasks[0]!, 'LOGIN')

    // Then the card matches it, whatever the case of the needle
    expect(matched).toBe(true)
  })

  it('operator searching sees every card when the needle is empty', () => {
    // Given two cards
    const tasks = [card('alpha', { type: 'task' }), card('beta', { type: 'task' })]

    // When the list is narrowed by an empty needle
    const found = filterLinkCandidates(tasks, { query: '   ', statuses: LINK_CANDIDATE_STATUSES, types: LINK_CANDIDATE_TYPES })

    // Then both cards are left
    expect(found.map(entry => entry.id)).toEqual(['alpha', 'beta'])
  })

  it('operator turning a status off sees no card in that status', () => {
    // Given one card in the running column and one in the todo column
    const tasks = [card('running', { type: 'task', status: 'running' }), card('todo', { type: 'task', status: 'todo' })]

    // When the list is narrowed to the statuses that are on
    const found = filterLinkCandidates(tasks, {
      query: '',
      statuses: ['todo'],
      types: LINK_CANDIDATE_TYPES,
    })

    // Then only the card of the status that is on is left
    expect(found.map(entry => entry.id)).toEqual(['todo'])
  })

  it('operator turning a kind off sees no card of that kind', () => {
    // Given a feature and a task beside it
    const tasks = [card('feature', { type: 'feature' }), card('task', { type: 'task' })]

    // When the list is narrowed to the kinds that are on
    const found = filterLinkCandidates(tasks, {
      query: '',
      statuses: LINK_CANDIDATE_STATUSES,
      types: DEFAULT_LINK_CANDIDATE_TYPES,
    })

    // Then the feature is hidden and the task is left
    expect(found.map(entry => entry.id)).toEqual(['task'])
  })

  it('operator ticking the feature kind sees the features again', () => {
    // Given a feature and a task beside it
    const tasks = [card('feature', { type: 'feature' }), card('task', { type: 'task' })]

    // When the list is narrowed with the feature kind ticked
    const found = filterLinkCandidates(tasks, {
      query: '',
      statuses: LINK_CANDIDATE_STATUSES,
      types: LINK_CANDIDATE_TYPES,
    })

    // Then both cards are left
    expect(found.map(entry => entry.id)).toEqual(['feature', 'task'])
  })
})
