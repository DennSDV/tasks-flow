// @vitest-environment jsdom
/**
 * "Parse pasted text" section of the new-task form (issue #1540): it appears
 * only where the deployment can parse, sends the pasted text plus the picked
 * model route to the Host, fills the three fields from the draft, offers the
 * kind the parse named as a proposal the operator takes or ignores, and shows a
 * plain-language reason when the parse fails.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { openFormSection } from './form-sections.ts'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  // The remembered parse model lives in localStorage; keep tests independent.
  window.localStorage.clear()
})

const draft = { title: 'Parsed title', description: 'Parsed description', prompt: 'Parsed prompt' }

function renderModal(options: {
  canParseTask?: boolean
  parseTaskDraft?: unknown
  parentTask?: TaskRecord
  defaultWorkspaceId?: string
  createTaskConfirmed?: (input: never) => Promise<unknown>
} = {}): {
  container: HTMLElement
  parseTaskDraft: ReturnType<typeof vi.fn>
  createTaskConfirmed: ReturnType<typeof vi.fn>
} {
  const parseTaskDraft = (options.parseTaskDraft ?? vi.fn(async () => draft)) as ReturnType<typeof vi.fn>
  const createTaskConfirmed = vi.fn(options.createTaskConfirmed ?? (async () => undefined)) as ReturnType<typeof vi.fn>
  const snapshot: ControllerSnapshot = {
    tasks: [],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: {
      workspaces: [],
      presets: [],
      models: [{ id: 'deepseek/deepseek-chat', name: 'deepseek-chat' }],
    },
    pendingTaskIds: [],
    ...(options.canParseTask === false ? {} : { canParseTask: true }),
  }
  const controller = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    createTaskConfirmed,
    parseTaskDraft,
  } as unknown as BoardController
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => {
    root.render(
      <NewTaskModal
        controller={controller}
        onClose={() => undefined}
        {...(options.parentTask === undefined ? {} : { parentTask: options.parentTask })}
        {...(options.defaultWorkspaceId === undefined ? {} : { defaultWorkspaceId: options.defaultWorkspaceId })}
      />,
    )
  })
  // The parse region starts collapsed; every test below drives its fields.
  if (options.canParseTask !== false) openFormSection(container, t('new.section.parse'))
  return { container, parseTaskDraft, createTaskConfirmed }
}

function field(container: HTMLElement, placeholder: string): HTMLInputElement | HTMLTextAreaElement {
  const element = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[placeholder="${placeholder}"]`)
  if (element === null) throw new Error(`no field with placeholder ${placeholder}`)
  return element
}

function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')!.set!
  act(() => {
    setter.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function chooseOption(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
  act(() => {
    setter.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

function parseButton(container: HTMLElement): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find(candidate => candidate.textContent === t('new.aiParseRun'))
  if (button === undefined) throw new Error('no parse button')
  return button as HTMLButtonElement
}

/** Pick the kind of the card the dialog is about to create. */
function chooseCardType(container: HTMLElement, type: 'feature' | 'bug'): void {
  const choice = container.querySelector(`[data-dsh-part="new-card-type-choice"][data-type="${type}"]`)
  if (choice === null) throw new Error(`no card type choice for ${type}`)
  act(() => { choice.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

describe('new-task AI parse section (#1540)', () => {
  it('stays hidden when the deployment cannot parse', () => {
    const { container } = renderModal({ canParseTask: false })
    expect(container.querySelector('[data-dsh-part="ai-parse"]')).toBeNull()
  })

  it('sends the pasted text and the picked model, then fills the form', async () => {
    const { container, parseTaskDraft } = renderModal()
    const section = container.querySelector('[data-dsh-part="ai-parse"]')
    expect(section).not.toBeNull()
    // A bug is the kind that carries a run prompt, so the parse has a prompt
    // field to fill; a feature has none (see the card-kind rule).
    chooseCardType(container, 'bug')
    // Issue #1621: with nothing remembered the picker starts on the Host
    // default, not on the roster's first entry.
    expect(section!.querySelector('select')!.value).toBe('')
    chooseOption(section!.querySelector('select')!, 'deepseek/deepseek-chat')
    expect(parseButton(container).disabled).toBe(true)

    typeInto(field(container, t('new.aiParsePlaceholder')), '  Send the quote to Zhang Gong before next Wednesday  ')
    await act(async () => { parseButton(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    expect(parseTaskDraft).toHaveBeenCalledOnce()
    expect(parseTaskDraft.mock.calls[0]![0]).toEqual({ text: 'Send the quote to Zhang Gong before next Wednesday', model: 'deepseek/deepseek-chat' })
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', draft.title)
    expect(field(container, t('new.descriptionPlaceholder'))).toHaveProperty('value', draft.description)
    expect(field(container, t('new.promptPlaceholder'))).toHaveProperty('value', draft.prompt)
  })

  it('operator sees the kind the parse named offered, never picked for them', async () => {
    // Given a parse that answers with a research kind and an expected result
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, type: 'research' as const, expectedResult: 'the answer names the file' })),
    })
    typeInto(field(container, t('new.aiParsePlaceholder')), 'why is the cache cold?')

    // When the parse runs
    await act(async () => { parseButton(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the kind picker still shows the kind the operator had, the parse
    // offers the research kind as a proposal, and the expected result the
    // form demands of that kind is filled
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="feature"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]')?.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('[data-dsh-part="new-card-type-proposal"]')?.textContent).toContain(t('type.research'))
    expect(field(container, t('new.expectedResultPlaceholder'))).toHaveProperty('value', 'the answer names the file')
  })

  it('operator takes the proposed kind with one click', async () => {
    // Given a parse that answered with a research kind
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, type: 'research' as const, expectedResult: 'the answer names the file' })),
    })
    typeInto(field(container, t('new.aiParsePlaceholder')), 'why is the cache cold?')
    await act(async () => { parseButton(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // When the operator takes the proposal
    const apply = container.querySelector<HTMLButtonElement>('[data-dsh-part="new-card-type-proposal-apply"]')
    if (apply === null) throw new Error('no proposal to take')
    act(() => { apply.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the picker shows the research kind, and the proposal is gone
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('[data-dsh-part="new-card-type-proposal"]')).toBeNull()
  })

  it('operator keeps the kind they named by hand when the parse proposes another', async () => {
    // Given a parse that answered with a research kind, on a form where the
    // operator already named the kind by hand
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, type: 'research' as const, expectedResult: 'the answer names the file' })),
    })
    chooseCardType(container, 'bug')
    typeInto(field(container, t('new.aiParsePlaceholder')), 'why is the cache cold?')

    // When the parse runs
    await act(async () => { parseButton(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the kind of the operator stands, and the parse proposes nothing
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="bug"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]')?.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('[data-dsh-part="new-card-type-proposal"]')).toBeNull()
  })

  it('shows the reason a parse failed', async () => {
    const { container } = renderModal({ parseTaskDraft: vi.fn(async () => { throw new Error('no model available') }) })
    typeInto(field(container, t('new.aiParsePlaceholder')), 'some note')
    await act(async () => { parseButton(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(container.querySelector('[data-dsh-part="ai-parse"]')!.textContent).toContain('no model available')
    // A failed parse never overwrites what the user already typed.
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', '')
  })

  it('keeps already typed fields when the parse fails', async () => {
    const { container } = renderModal({ parseTaskDraft: vi.fn(async () => { throw new Error('boom') }) })
    typeInto(field(container, t('new.titlePlaceholder')), 'a hand-written title')
    typeInto(field(container, t('new.aiParsePlaceholder')), 'some note')
    await act(async () => { parseButton(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', 'a hand-written title')
  })

  it('user sees the picker start from the model this browser used last (#1621)', () => {
    // Given this browser remembered the parse model deepseek/deepseek-chat
    window.localStorage.setItem('dsh-tasks-flow.parse-model', 'deepseek/deepseek-chat')

    // When the new-task modal opens
    const { container } = renderModal()

    // Then the picker starts on the remembered model rather than the roster default
    expect(container.querySelector<HTMLSelectElement>('[data-dsh-part="ai-parse"] select')!.value).toBe('deepseek/deepseek-chat')
  })

  it('user sees a remembered model the roster dropped fall back to the default (#1621)', () => {
    // Given this browser remembered a model the deployment no longer offers
    window.localStorage.setItem('dsh-tasks-flow.parse-model', 'vendor/gone')

    // When the new-task modal opens
    const { container } = renderModal()

    // Then the picker falls back to the Host default and forgets the stale model
    expect(container.querySelector<HTMLSelectElement>('[data-dsh-part="ai-parse"] select')!.value).toBe('')
    expect(window.localStorage.getItem('dsh-tasks-flow.parse-model')).toBe('')
  })

  it('user sees the model picked for the next modal remembered (#1621)', () => {
    // Given an open new-task modal
    const { container } = renderModal()
    const select = container.querySelector<HTMLSelectElement>('[data-dsh-part="ai-parse"] select')!

    // When a model is picked
    chooseOption(select, 'deepseek/deepseek-chat')

    // Then it is remembered for the next modal
    expect(window.localStorage.getItem('dsh-tasks-flow.parse-model')).toBe('deepseek/deepseek-chat')

    // And clearing the picker forgets it
    chooseOption(select, '')
    expect(window.localStorage.getItem('dsh-tasks-flow.parse-model')).toBe('')
  })

  it('user starting a parse sees a secondary action, never a second primary one', () => {
    // Given the create dialog with the parse region open
    const { container } = renderModal()

    // When the user looks at the parse action beside the model picker
    const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]')
    const run = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find(button => button.textContent === t('new.aiParseRun'))

    // Then the parse action is a plain button that lives inside the parse
    // region, and it wears the dialog's secondary style rather than the submit's
    expect(run?.getAttribute('type')).toBe('button')
    expect(run?.closest('[data-dsh-part="ai-parse"]')).toBe(container.querySelector('[data-dsh-part="ai-parse"]'))
    expect(run?.className).not.toBe(submit?.className)
  })
})

/** Find a button by its exact label. */
function buttonByText(container: HTMLElement, label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll<HTMLButtonElement>('button')].find(candidate => candidate.textContent === label)
  if (button === undefined) throw new Error(`no button labelled ${label}`)
  return button
}

/** Click a button and let the async handler settle. */
async function click(button: HTMLButtonElement): Promise<void> {
  await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/** Run one parse of a pasted note. */
async function runParseOf(container: HTMLElement, note: string): Promise<void> {
  typeInto(field(container, t('new.aiParsePlaceholder')), note)
  await click(parseButton(container))
}

const analysis = {
  skills: ['dsh-web-agent-coding'],
  tools: ['read', 'grep'],
  context: ['the export loads everything into memory'],
  constraints: ['keep the v1 format'],
  dependencies: [],
  risks: ['large ledgers time out'],
  unknowns: [],
  definitionOfDone: ['a 10k-card ledger exports under 5s'],
}

describe('new-task AI parse analysis', () => {
  it('operator parsing a note sees the structured review inside the parse region', async () => {
    // Given the create dialog whose parse returns a full analysis
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })

    // When the operator parses a note
    await runParseOf(container, 'rework the export')

    // Then the review reads inside the parse region, and empty facets are not rendered
    const region = container.querySelector('[data-dsh-part="ai-parse"]')!
    expect(region.textContent).toContain(t('new.aiAnalysis.title'))
    expect(region.textContent).toContain('the export loads everything into memory')
    expect(region.textContent).toContain('keep the v1 format')
    expect(region.textContent).toContain('large ledgers time out')
    expect(region.textContent).toContain('a 10k-card ledger exports under 5s')
    expect(region.textContent).toContain('read, grep')
    expect(region.textContent).not.toContain(t('new.aiAnalysis.dependencies'))
  })

  it('operator creating a card after a parse gets the suggested skills on it', async () => {
    // Given a parse that suggests a skill, and a bug kind that carries a run prompt
    const { container, createTaskConfirmed } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })
    chooseCardType(container, 'bug')

    // When the operator parses and submits the form
    await runParseOf(container, 'fix the export')
    await click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!)

    // Then the created card names the suggested skill
    expect(createTaskConfirmed).toHaveBeenCalledOnce()
    expect(createTaskConfirmed.mock.calls[0]![0]).toMatchObject({ type: 'bug', skills: ['dsh-web-agent-coding'] })
  })

  it('operator parsing from a workspace-targeted form sends that workspace', async () => {
    // Given the create dialog opened with a default workspace
    const { container, parseTaskDraft } = renderModal({ defaultWorkspaceId: 'ws-1' })

    // When the operator parses a note
    await runParseOf(container, 'a note')

    // Then the request carries the workspace so the Host reads its skill roster
    expect(parseTaskDraft.mock.calls[0]![0]).toEqual({ text: 'a note', workspaceId: 'ws-1' })
  })

  it('operator appending the analysis to the description does it once', async () => {
    // Given a parse whose analysis carries facets and tools
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })
    await runParseOf(container, 'rework the export')

    // When the operator appends the analysis to the description
    await click(buttonByText(container, t('new.aiAnalysis.addToDescription')))

    // Then the description carries the labelled block, and the action is spent
    const description = field(container, t('new.descriptionPlaceholder')).value
    expect(description).toContain(draft.description)
    expect(description).toContain(t('new.aiAnalysis.blockHeading'))
    expect(description).toContain('- the export loads everything into memory')
    expect(description).toContain(`${t('new.aiAnalysis.tools')}: read, grep`)
    expect(buttonByText(container, t('new.aiAnalysis.addedToDescription')).disabled).toBe(true)
  })

  it('operator accepting the feature proposal gets the feature created at submit and the card nested as a task', async () => {
    // Given a parse that proposes a feature container
    const { container, createTaskConfirmed } = renderModal({
      parseTaskDraft: vi.fn(async () => ({
        ...draft,
        analysis: { ...analysis, feature: { title: 'Export rework', reason: 'several deliverables' } },
      })),
      createTaskConfirmed: async (input: { type?: string }) => ({
        id: input.type === 'feature' ? 'feature-1' : 'task-1',
      }),
    })
    await runParseOf(container, 'rework the export, it is several deliverables')

    // When the operator accepts the proposal and submits
    await click(buttonByText(container, t('new.aiAnalysis.featureApply')))
    // The kind picker is replaced by the plan statement.
    expect(container.querySelector('[data-dsh-part="new-card-type"]')).toBeNull()
    expect(container.textContent).toContain(t('new.aiAnalysis.featurePlanned', { title: 'Export rework' }))
    await click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!)

    // Then nothing was created before the submit, and the submit creates the
    // feature first and the work card as a task under it
    expect(createTaskConfirmed).toHaveBeenCalledTimes(2)
    expect(createTaskConfirmed.mock.calls[0]![0]).toMatchObject({
      title: 'Export rework', type: 'feature', description: 'several deliverables',
    })
    expect(createTaskConfirmed.mock.calls[1]![0]).toMatchObject({
      title: draft.title, type: 'task', parentId: 'feature-1', skills: ['dsh-web-agent-coding'],
    })
  })

  it('operator cancelling the plan gets the standalone feature form back', async () => {
    // Given an accepted feature plan
    const { container, createTaskConfirmed } = renderModal({
      parseTaskDraft: vi.fn(async () => ({
        ...draft,
        analysis: { ...analysis, feature: { title: 'Export rework', reason: '' } },
      })),
    })
    await runParseOf(container, 'rework the export')
    await click(buttonByText(container, t('new.aiAnalysis.featureApply')))

    // When the operator cancels the plan and submits
    await click(buttonByText(container, t('new.aiAnalysis.featureCancel')))
    await click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!)

    // Then the form is a standalone feature again and no parent link is sent
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="feature"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(createTaskConfirmed).toHaveBeenCalledOnce()
    expect(createTaskConfirmed.mock.calls[0]![0]).toMatchObject({ type: 'feature' })
    expect(createTaskConfirmed.mock.calls[0]![0]).not.toHaveProperty('parentId')
  })

  it('operator creating a subtask is offered no feature container', async () => {
    // Given the subtask form under an existing feature
    const parentTask = { id: 'parent-1', number: 7, title: 'Parent feature', type: 'feature' } as unknown as TaskRecord
    const { container } = renderModal({
      parentTask,
      parseTaskDraft: vi.fn(async () => ({
        ...draft,
        analysis: { ...analysis, feature: { title: 'Export rework', reason: '' } },
      })),
    })

    // When the operator parses a note that proposes a feature
    await runParseOf(container, 'rework the export')

    // Then no feature offer appears: the subtask already has a container
    expect([...container.querySelectorAll('button')].some(button => button.textContent === t('new.aiAnalysis.featureApply'))).toBe(false)
  })

  it('operator naming a standalone kind is offered no feature container', async () => {
    // Given the create dialog with the bug kind named by hand
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({
        ...draft,
        analysis: { ...analysis, feature: { title: 'Export rework', reason: '' } },
      })),
    })
    chooseCardType(container, 'bug')

    // When the operator parses a note that proposes a feature
    await runParseOf(container, 'fix the export')

    // Then no feature offer appears: a standalone kind is not nested
    expect([...container.querySelectorAll('button')].some(button => button.textContent === t('new.aiAnalysis.featureApply'))).toBe(false)
  })

  it('operator retrying a failed card create reuses the feature the first attempt created', async () => {
    // Given an accepted plan whose first card create fails and whose retry succeeds
    let taskCreates = 0
    const { container, createTaskConfirmed } = renderModal({
      parseTaskDraft: vi.fn(async () => ({
        ...draft,
        analysis: { ...analysis, feature: { title: 'Export rework', reason: '' } },
      })),
      createTaskConfirmed: async (input: { type?: string }) => {
        if (input.type === 'feature') return { id: 'feature-1' }
        taskCreates += 1
        return taskCreates === 1 ? undefined : { id: 'task-1' }
      },
    })
    await runParseOf(container, 'rework the export')
    await click(buttonByText(container, t('new.aiAnalysis.featureApply')))

    // When the first submit fails at the card create
    await click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!)

    // Then the feature exists, the plan says so, and the cancel is gone with it
    expect(createTaskConfirmed).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain(t('new.aiAnalysis.featureCreated', { title: 'Export rework' }))
    expect([...container.querySelectorAll('button')].some(button => button.textContent === t('new.aiAnalysis.featureCancel'))).toBe(false)

    // When the operator retries the submit
    await click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!)

    // Then three creates in total: one feature, two card attempts — never a second feature
    expect(createTaskConfirmed).toHaveBeenCalledTimes(3)
    expect(createTaskConfirmed.mock.calls[2]![0]).toMatchObject({ type: 'task', parentId: 'feature-1' })
  })
})
