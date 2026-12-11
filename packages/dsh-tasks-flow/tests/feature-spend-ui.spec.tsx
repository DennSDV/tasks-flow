// @vitest-environment jsdom
/**
 * The token counter of a feature card: the fold at the very top of the right
 * column that says what the feature and the cards inside it cost, which model
 * spent it, and how long those models worked.
 *
 * Only a feature has an inside to add up, so only a feature shows the fold: a
 * task and a bug keep the panel they always had.
 *
 * The spend of a feature is always three numbers — input, cache and output —
 * written compactly (`134K`, `60K`, `6.3M`). There is no separate sum next
 * to them, and every other row of the fold writes its numbers the same way.
 * The cache count carries the share of the prompt the cache served right
 * after it (`60K (30.9%)`).
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { FeatureSpendReport } from '../src/core/feature-spend.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Feature', description: 'desc', prompt: 'do it' }, 0, 't1'),
    ...overrides,
  }
}

/** What the Host published for the feature card. */
const report: FeatureSpendReport = {
  tokens: 6494000,
  kinds: { input: 134000, output: 6300000, cache: 60000 },
  models: [
    { model: 'deepseek-chat', provider: 'deepseek', tokens: 6434000, kinds: { input: 134000, output: 6300000, cache: 0 }, timeMs: 5_400_000 },
    { model: 'deepseek-reasoner', provider: 'deepseek', tokens: 60000, kinds: { input: 0, output: 0, cache: 60000 }, timeMs: 600_000 },
  ],
  timeMs: 6_000_000,
  unattributedTokens: 0,
  unattributedKinds: { input: 0, output: 0, cache: 0 },
  unattributedTimeMs: 0,
}

/** What the Host published for a feature whose some tokens name no model. */
const reportWithUnattributed: FeatureSpendReport = {
  ...report,
  unattributedTokens: 4500000,
  unattributedKinds: { input: 4500000, output: 0, cache: 0 },
  unattributedTimeMs: 300_000,
}

/** A controller whose mirror carries the published feature spend. */
function controllerFake(featureSpend: Record<string, FeatureSpendReport> = { t1: report }, cardSpend: Record<string, FeatureSpendReport> = {}): BoardController {
  const snapshot: ControllerSnapshot = {
    tasks: [],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [], models: [] },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
      sessionDefaultPermission: 'read-only',
      featureSpend,
      cardSpend,
    },
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    createTaskConfirmed: vi.fn(async () => ({ id: 'created' } as TaskRecord)),
    runTask: vi.fn(async () => true),
    openTask: vi.fn(),
    closeTask: vi.fn(),
    openSession: vi.fn(),
    confirmPermission: vi.fn(async () => true),
    archiveTask: vi.fn(async () => true),
    restoreTask: vi.fn(),
    moveTask: vi.fn(),
    deleteTask: vi.fn(),
    rerunTask: vi.fn(async () => {}),
    setSchedule: vi.fn(() => true),
    setParent: vi.fn(async () => true),
    dispatchExtension: vi.fn(async () => true),
    updateTask: vi.fn(async () => true),
    isHostBacked: () => false,
  } as unknown as BoardController
}

function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

describe('the token counter of a feature card', () => {
  it('operator opening a feature finds the counter at the very top of the right column', () => {
    // Given a feature card
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the user opens the card
    // Then the fold sits at the top of the right column and says what it cost
    const column = container.querySelector('[data-detail-column="execution"]') as HTMLElement
    const first = column.firstElementChild as HTMLElement
    expect(first.getAttribute('data-dsh-part')).toBe('form-section')
    expect(first.textContent).toContain(t('detail.spend.title'))
    expect(first.textContent).toContain('134K/60K (30.9%)/6.3M')
  })

  it('operator opening the fold finds the model that spent the tokens and how much', async () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the user opens the fold
    const header = (container.querySelector('[data-detail-column="execution"] section button') as HTMLButtonElement)
    await act(async () => { header.click() })

    // Then every model that spent the tokens is named with the tokens it spent
    const fold = container.querySelector('[data-detail-column="execution"] section') as HTMLElement
    expect(fold.textContent).toContain('deepseek-chat')
    expect(fold.textContent).toContain('deepseek-reasoner')
    expect(fold.textContent).toContain('6.3M')
    expect(fold.textContent).toContain('60K')
  })

  it('operator opening the fold finds no total of the tokens next to a model', async () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the user opens the fold
    const header = (container.querySelector('[data-detail-column="execution"] section button') as HTMLButtonElement)
    await act(async () => { header.click() })

    // Then a model's row carries its split alone and no sum of the three numbers
    const fold = container.querySelector('[data-detail-column="execution"] section') as HTMLElement
    const row = [...fold.querySelectorAll('li')].find(item => item.textContent?.includes('deepseek-chat')) as HTMLElement
    expect(row.textContent).toContain(`${t('detail.spend.input')} 134K`)
    expect(row.textContent).toContain(`${t('detail.spend.cache')} 0 (0%)`)
    expect(row.textContent).toContain(`${t('detail.spend.output')} 6.3M`)
    expect(row.textContent).not.toContain('6.4M')
  })

  it('operator opening the fold finds the tokens split by input, cache and output', async () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the user opens the fold
    const header = (container.querySelector('[data-detail-column="execution"] section button') as HTMLButtonElement)
    await act(async () => { header.click() })

    // Then every row says how the tokens split, in the compact form
    const fold = container.querySelector('[data-detail-column="execution"] section') as HTMLElement
    expect(fold.textContent).toContain(`${t('detail.spend.input')} 134K`)
    expect(fold.textContent).toContain(`${t('detail.spend.cache')} 60K (30.9%)`)
    expect(fold.textContent).toContain(`${t('detail.spend.output')} 6.3M`)
  })

  it('operator opening the fold finds the time the models of the feature worked', async () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the user opens the fold
    const header = (container.querySelector('[data-detail-column="execution"] section button') as HTMLButtonElement)
    await act(async () => { header.click() })

    // Then the whole time of the feature is named, in hours and minutes
    const fold = container.querySelector('[data-detail-column="execution"] section') as HTMLElement
    expect(fold.textContent).toContain(t('detail.spend.timeTotal'))
    expect(fold.textContent).toContain(`1 ${t('detail.spend.unit.hour')} 40 ${t('detail.spend.unit.minute')}`)
  })

  it('operator finds the time of the feature in the header of the fold', async () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the operator reads the closed fold
    const header = (container.querySelector('[data-detail-column="execution"] section button') as HTMLButtonElement)

    // Then the header carries the whole time of the feature's models
    expect(header.textContent).toContain(`1 ${t('detail.spend.unit.hour')} 40 ${t('detail.spend.unit.minute')}`)
  })

  it('operator opening the fold finds the time each model worked', async () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the user opens the fold
    const header = (container.querySelector('[data-detail-column="execution"] section button') as HTMLButtonElement)
    await act(async () => { header.click() })

    // Then every model's row carries the time that model worked
    const fold = container.querySelector('[data-detail-column="execution"] section') as HTMLElement
    const row = [...fold.querySelectorAll('li')].find(item => item.textContent?.includes('deepseek-chat')) as HTMLElement
    expect(row.textContent).toContain(`${t('detail.spend.time')} 1 ${t('detail.spend.unit.hour')} 30 ${t('detail.spend.unit.minute')}`)
    const other = [...fold.querySelectorAll('li')].find(item => item.textContent?.includes('deepseek-reasoner')) as HTMLElement
    expect(other.textContent).toContain(`${t('detail.spend.time')} 10 ${t('detail.spend.unit.minute')}`)
  })

  it('operator opening the fold finds the time that names no model named apart', async () => {
    // Given a feature card whose some time names no model
    const container = render(
      <TaskDetail controller={controllerFake({ t1: reportWithUnattributed })} task={card({ type: 'feature' })} />,
    )

    // When the user opens the fold
    const header = (container.querySelector('[data-detail-column="execution"] section button') as HTMLButtonElement)
    await act(async () => { header.click() })

    // Then the time of no named model is named apart
    const fold = container.querySelector('[data-detail-column="execution"] section') as HTMLElement
    expect(fold.textContent).toContain(t('detail.spend.unattributedTime', { time: `5 ${t('detail.spend.unit.minute')}` }))
  })

  it('operator reading the fold header finds the split of the tokens right there', () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the user reads the fold without opening it
    const header = container.querySelector('[data-detail-column="execution"] section') as HTMLElement

    // Then the header carries the three numbers of the split, divided by slashes
    expect(header.textContent).toContain('134K/60K (30.9%)/6.3M')
  })

  it('operator reading the fold finds the share of the prompt the cache served', () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the operator reads the fold without opening it
    const header = container.querySelector('[data-detail-column="execution"] section') as HTMLElement

    // Then the cache count carries the share of the prompt the cache served
    expect(header.textContent).toContain('60K (30.9%)')
  })

  it('operator reading the fold header finds no sum of the three numbers', () => {
    // Given a feature card with a published spend
    const container = render(<TaskDetail controller={controllerFake()} task={card({ type: 'feature' })} />)

    // When the operator reads the fold without opening it
    const header = container.querySelector('[data-detail-column="execution"] section') as HTMLElement

    // Then the header carries no separate total of the three numbers
    expect(header.textContent).not.toContain('6.5M')
  })

  it('operator opening the fold finds the tokens that name no model in the compact form', async () => {
    // Given a feature card whose some tokens name no model
    const container = render(
      <TaskDetail controller={controllerFake({ t1: reportWithUnattributed })} task={card({ type: 'feature' })} />,
    )

    // When the user opens the fold
    const header = (container.querySelector('[data-detail-column="execution"] section button') as HTMLButtonElement)
    await act(async () => { header.click() })

    // Then the unattributed tokens are named with the compact count
    const fold = container.querySelector('[data-detail-column="execution"] section') as HTMLElement
    expect(fold.textContent).toContain('4.5M')
  })

  it('operator opening a task or a bug finds no counter at all', () => {
    // Given a task card and a bug card, with a spend published for the same ids
    const container = render(
      <TaskDetail controller={controllerFake({ t1: report })} task={card({ type: 'task', parentId: 'feature' })} />,
    )
    const bug = render(
      <TaskDetail controller={controllerFake({ t1: report })} task={card({ type: 'bug' })} />,
    )

    // When the user opens either of them
    // Then neither panel shows the token counter
    expect(container.textContent).not.toContain(t('detail.spend.title'))
    expect(bug.textContent).not.toContain(t('detail.spend.title'))
  })

  it('operator opening a research card finds the counter of its own runs', () => {
    // Given a research card whose own spend the Host published
    const container = render(
      <TaskDetail controller={controllerFake({}, { t1: report })} task={card({ type: 'research' })} />,
    )

    // When the user opens the card
    // Then the fold shows what the card itself cost
    expect(container.textContent).toContain(t('detail.spend.title'))
    expect(container.textContent).toContain('134K/60K (30.9%)/6.3M')
  })

  it('operator opening an experiment card finds the counter of its own runs', () => {
    // Given an experiment card whose own spend the Host published
    const container = render(
      <TaskDetail controller={controllerFake({}, { t1: report })} task={card({ type: 'experiment' })} />,
    )

    // When the user opens the card
    // Then the fold shows what the card itself cost
    expect(container.textContent).toContain(t('detail.spend.title'))
  })
})
