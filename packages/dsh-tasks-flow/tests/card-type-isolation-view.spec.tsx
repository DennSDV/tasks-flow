// @vitest-environment jsdom
/**
 * The kind badge and the mark of the isolated mode on the board card.
 *
 * Two channels, never mixed: the kind of a card is said by a badge (a glyph,
 * a word, a shape), the isolated mode by a branch mark and a dashed frame.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { TaskCard } from '../src/client/board/TaskCard.tsx'
import { t } from '../src/client/locales.ts'
import type { TaskRecord, TaskType } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function mount(element: Parameters<Root['render']>[0]): HTMLElement {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(element))
  return container
}

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 'card',
    title: 'Card',
    description: '',
    prompt: '',
    status: 'todo',
    createdAt: 0,
    updatedAt: 0,
    executions: [],
    ...overrides,
  }
}

/** The card the operator reads, with the kind badge it wears. */
function renderCard(task: TaskRecord, options: { compact?: boolean } = {}): HTMLElement {
  const container = mount(
    <TaskCard
      task={task}
     
      pending={false}
      compact={options.compact ?? false}
      onClick={() => {}}
    />,
  )
  const element = container.querySelector<HTMLElement>('article[data-dsh-part="card"]')
  if (element === null) throw new Error('no card on the board')
  return element
}

describe('Given cards of every kind', () => {
  const kinds: TaskType[] = ['feature', 'task', 'bug', 'research', 'experiment']

  it.each(kinds)('operator reads the kind of a %s card in words', (kind) => {
    // Given a card of one kind
    const task = card({ id: kind, type: kind })

    // When the card paints
    const element = renderCard(task)

    // Then its badge names that kind and says it in words
    const badge = element.querySelector<HTMLElement>('[data-dsh-part="card-type"]')
    expect(badge?.getAttribute('data-type')).toBe(kind)
    expect(badge?.textContent).toContain(t(`type.${kind}`))
    expect(element.getAttribute('data-type')).toBe(kind)
  })

  it.each(kinds)('operator sees the glyph of a %s card beside its word', (kind) => {
    // Given a card of one kind
    const task = card({ id: kind, type: kind })

    // When the card paints
    const element = renderCard(task)

    // Then the badge carries a glyph as well as the word: the kind is read
    // without relying on the colour
    const badge = element.querySelector<HTMLElement>('[data-dsh-part="card-type"]')
    expect(badge?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 16 16')
  })

  it('operator reads the kind of a card whose kind this build does not know', () => {
    // Given a card that states a kind this build does not know
    const task = card({ id: 'odd', type: 'sprint' as unknown as TaskType })

    // When the card paints
    const element = renderCard(task)

    // Then the card says the kind is unknown and reads as no kind at all
    const badge = element.querySelector<HTMLElement>('[data-dsh-part="card-type"]')
    expect(badge?.getAttribute('data-type')).toBe('unknown')
    expect(badge?.textContent).toContain(t('type.unknown'))
    expect(element.getAttribute('data-type')).toBe('unknown')
  })
})

describe('Given a card of a task under a feature', () => {
  it('operator reads its kind in the same badge as every other card', () => {
    // Given a card that hangs under a feature
    const task = card({ id: 'leaf', parentId: 'feature-1' })

    // When the card paints
    const element = renderCard(task)

    // Then it wears the badge of a task, and only that one: the kind is said
    // once, not twice
    const badges = [...element.querySelectorAll('[data-dsh-part="card-type"]')]
    expect(badges).toHaveLength(1)
    expect(badges[0]?.getAttribute('data-type')).toBe('task')
    expect(badges[0]?.textContent).toContain(t('type.task'))
  })

  it('operator is not shown a second mark of the same kind', () => {
    // Given a card that hangs under a feature
    const task = card({ id: 'leaf', parentId: 'feature-1' })

    // When the card paints
    const element = renderCard(task)

    // Then the old lineage badge of a task is gone: one element says the kind
    expect(element.querySelector('[data-dsh-part="subtask-badge"]')).toBeNull()
    expect(element.querySelectorAll('[data-dsh-part="card-type"]')).toHaveLength(1)
  })
})

describe('Given a card in the settled column', () => {
  it('operator reads the kind by its glyph alone', () => {
    // Given a card of a bug kind in a compact column
    const task = card({ id: 'settled', type: 'bug', status: 'done' })

    // When the card paints in the compact density
    const element = renderCard(task, { compact: true })

    // Then the badge keeps its glyph and drops the word
    const badge = element.querySelector<HTMLElement>('[data-dsh-part="card-type"]')
    expect(badge?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 16 16')
    expect(badge?.textContent).toBe('')
    expect(element.getAttribute('data-type')).toBe('bug')
  })

  it('operator reads the isolated mode by its glyph alone', () => {
    // Given an isolated card in a compact column
    const task = card({ id: 'settled', isolationMode: 'worktree', status: 'done' })

    // When the card paints in the compact density
    const element = renderCard(task, { compact: true })

    // Then the mark keeps its branch glyph and drops the word
    const mark = element.querySelector<HTMLElement>('[data-dsh-part="card-isolation"]')
    expect(mark?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 16 16')
    expect(mark?.textContent).toBe('')
  })
})

describe('Given a card that runs isolated', () => {
  it('operator sees the mark as soon as the card asks for the isolated mode', () => {
    // Given a card whose box of the isolated mode is ticked, with no run yet
    const task = card({ id: 'isolated', isolationMode: 'worktree' })

    // When the card paints
    const element = renderCard(task)

    // Then the mark of the branch is on the card right away: the request
    // field of the card is the fact, not the record of a past run
    const mark = element.querySelector<HTMLElement>('[data-dsh-part="card-isolation"]')
    expect(mark?.textContent).toContain(t('card.isolation'))
    expect(element.getAttribute('data-isolation')).toBe('worktree')
  })

  it('operator sees the mark of an experiment card that asks for no isolation', () => {
    // Given an experiment card, whose kind always runs in a checkout of its own
    const task = card({ id: 'trial', type: 'experiment' })

    // When the card paints
    const element = renderCard(task)

    // Then the mark is on the card: the kind demands the isolation
    expect(element.querySelector('[data-dsh-part="card-isolation"]')?.getAttribute('data-dsh-part')).toBe('card-isolation')
    expect(element.getAttribute('data-isolation')).toBe('worktree')
  })

  it('operator sees no mark on a card that runs in the working copy', () => {
    // Given an ordinary card without the isolated mode
    const task = card({ id: 'plain' })

    // When the card paints
    const element = renderCard(task)

    // Then no mark of the branch is on the card, and the card claims no
    // isolation
    expect(element.querySelector('[data-dsh-part="card-isolation"]')).toBeNull()
    expect(element.getAttribute('data-isolation')).toBeNull()
  })

  it('operator sees no mark on a card that turned the isolated mode off', () => {
    // Given a card whose isolated mode is off
    const task = card({ id: 'plain', isolationMode: 'off' })

    // When the card paints
    const element = renderCard(task)

    // Then the card claims no isolation
    expect(element.querySelector('[data-dsh-part="card-isolation"]')).toBeNull()
    expect(element.getAttribute('data-isolation')).toBeNull()
  })

  it('operator reads the branch and the merge outcome in the tooltip of the mark', () => {
    // Given an isolated card that already ran and recorded its branch
    const task = card({
      id: 'isolated',
      isolationMode: 'worktree',
      isolation: {
        branch: 'dsh/card-isolated',
        worktreePath: '/tmp/wt',
        repositoryRoot: '/tmp/repo',
        baseBranch: 'dev',
        baseCommit: 'abc123',
        merge: { status: 'merged', commit: 'def456' },
      },
    })

    // When the card paints
    const element = renderCard(task)

    // Then the tooltip names the branch and says how the last merge went
    const mark = element.querySelector<HTMLElement>('[data-dsh-part="card-isolation"]')
    expect(mark?.getAttribute('title')).toContain('dsh/card-isolated')
    expect(mark?.getAttribute('title')).toContain(t('detail.merge.status.merged'))
  })
})

describe('Given a card read by a screen reader', () => {
  it('operator hears the kind of the card in its accessible name', () => {
    // Given a card of a research kind
    const task = card({ id: 'study', type: 'research' })

    // When the card paints
    const element = renderCard(task)

    // Then the accessible name names the kind: the difference between the
    // kinds is not left to the colour alone
    const open = element.querySelector<HTMLElement>('[data-dsh-part="card-open"]')
    expect(open?.getAttribute('aria-label')).toContain(t('type.research'))
  })

  it('operator hears the isolated mode in the accessible name of an isolated card', () => {
    // Given an isolated card
    const task = card({ id: 'isolated', isolationMode: 'worktree' })

    // When the card paints
    const element = renderCard(task)

    // Then the accessible name says the card runs in isolation
    const open = element.querySelector<HTMLElement>('[data-dsh-part="card-open"]')
    expect(open?.getAttribute('aria-label')).toContain(t('card.isolationLabel'))
  })

  it('operator hears no isolated mode in the accessible name of an ordinary card', () => {
    // Given an ordinary card
    const task = card({ id: 'plain' })

    // When the card paints
    const element = renderCard(task)

    // Then the accessible name claims no isolation
    const open = element.querySelector<HTMLElement>('[data-dsh-part="card-open"]')
    expect(open?.getAttribute('aria-label')).not.toContain(t('card.isolationLabel'))
  })
})
