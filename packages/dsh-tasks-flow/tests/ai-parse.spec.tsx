// @vitest-environment jsdom
/**
 * "Parse pasted text" section of the new-task form (issue #1540): it appears
 * only where the deployment can parse, sends the pasted text plus the picked
 * model route and the shape of the card the form creates to the Host, and
 * answers with ONE EDITABLE REPORT — the proposed values under their field
 * names, the analysis facets, room for the operator's own columns. Nothing
 * touches the form until "Add to fields" maps the (edited) report back onto
 * it, and a failed parse still shows a plain-language reason.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { OVERLAY_EXIT_MS } from '../src/client/board/overlay.tsx'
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
    // A card under a feature takes its project from that feature, so the parent
    // the dialog opens on has to be on the board it reads (core/card-project.ts).
    tasks: options.parentTask === undefined ? [] : [options.parentTask],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: {
      // The deployment shows exactly one project, which is the one case the
      // board prefills into the dialog: a card must name its project.
      workspaces: [{ workspaceId: 'ws-1', title: 'Project one' }],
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

/**
 * Apply the report shown in the form, as the operator's one step. Applying
 * folds the parse region away, so the helper opens it back — the same gesture
 * a user makes — for the tests below that keep driving the region's fields.
 */
async function applyReport(container: HTMLElement): Promise<void> {
  await click(buttonByText(container, t('new.aiReport.applySelected')))
  openFormSection(container, t('new.section.parse'))
}

/** The report as the operator sees it, read back from the section blocks. */
function reportText(container: HTMLElement): string {
  return [...container.querySelectorAll<HTMLElement>('[data-report="section"]')]
    .map(section => {
      const label = section.getAttribute('data-label') ?? ''
      const body = section.querySelector('textarea')?.value ?? ''
      const oneLine = body !== '' && !body.includes('\n') && !body.startsWith('-')
      return oneLine ? `${label}: ${body}` : `${label}:\n${body}`
    })
    .filter(block => block !== ':\n' && !block.endsWith(':\n'))
    .join('\n\n')
}

/** The body of one section of the report. */
function sectionBody(container: HTMLElement, key: string): HTMLTextAreaElement {
  const section = container.querySelector<HTMLElement>(`[data-report="section"][data-key="${key}"]`)
  if (section === null) throw new Error(`no report section ${key}`)
  const body = section.querySelector('textarea')
  if (body === null) throw new Error(`no report body ${key}`)
  return body
}

describe('new-task AI parse section (#1540)', () => {
  it('operator sees no parse section when the deployment cannot parse', () => {
    // Given a deployment that offers no parse capability
    const { container } = renderModal({ canParseTask: false })

    // When the new-task form renders
    // Then the parse section is absent
    expect(container.querySelector('[data-dsh-part="ai-parse"]')).toBeNull()
  })

  it('operator starts a parse sees the pasted text, the picked model and the form shape sent; the report fills nothing on its own', async () => {
    // Given a rendered new-task modal carrying the parse section
    const { container, parseTaskDraft } = renderModal()
    const section = container.querySelector('[data-dsh-part="ai-parse"]')
    if (section === null) throw new Error('the parse section is missing')
    // A bug is the kind that carries a run prompt, so the report has a prompt
    // section to propose; a feature has none (see the card-kind rule).
    chooseCardType(container, 'bug')
    // Issue #1621: with nothing remembered the picker starts on the Host
    // default, not on the roster's first entry.
    expect(section!.querySelector('select')!.value).toBe('')
    chooseOption(section!.querySelector('select')!, 'deepseek/deepseek-chat')
    expect(parseButton(container).disabled).toBe(true)

    // When the operator parses a pasted note with a model picked
    await runParseOf(container, '  Send the quote to Zhang Gong before next Wednesday  ')

    expect(parseTaskDraft).toHaveBeenCalledOnce()
    expect(parseTaskDraft.mock.calls[0]![0]).toEqual({
      text: 'Send the quote to Zhang Gong before next Wednesday',
      model: 'deepseek/deepseek-chat',
      context: { type: 'bug' },
    })
    // The parse answers with the editable report, never with the form: every
    // proposed value stands under its field name, the fields stay untouched.
    expect(reportText(container)).toContain(`${t('new.aiReport.fieldTitle')}: ${draft.title}`)
    expect(reportText(container)).toContain(`${t('new.aiReport.fieldDescription')}:`)
    expect(reportText(container)).toContain(draft.description)
    expect(reportText(container)).toContain(`${t('new.aiReport.fieldPrompt')}:`)
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', '')
    expect(field(container, t('new.descriptionPlaceholder'))).toHaveProperty('value', '')
    expect(field(container, t('new.promptPlaceholder'))).toHaveProperty('value', '')

    // When the operator adds the report to the fields
    await applyReport(container)

    // Then the form carries exactly what the report proposed
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', draft.title)
    expect(field(container, t('new.descriptionPlaceholder'))).toHaveProperty('value', draft.description)
    expect(field(container, t('new.promptPlaceholder'))).toHaveProperty('value', draft.prompt)
  })

  it('operator applying the report sees the parse region fold away and the rank brought to the top', async () => {
    // Given a rendered report in the open parse region
    const { container } = renderModal()
    await runParseOf(container, 'some note')
    const header = [...container.querySelectorAll<HTMLButtonElement>('[data-dsh-part="form-section"] > button')]
      .find(button => (button.textContent ?? '').startsWith(t('new.section.parse')))
    if (header === undefined) throw new Error('no parse region header')
    expect(header.getAttribute('aria-expanded')).toBe('true')

    // jsdom ships no scrolling: record what the dialog brings into view, and
    // whether the fold had already given its space back at that moment.
    const scrolled: string[] = []
    const original = (Element.prototype as unknown as { scrollIntoView?: (this: Element, arg?: unknown) => void }).scrollIntoView
    ;(Element.prototype as unknown as { scrollIntoView: (this: Element, arg?: unknown) => void }).scrollIntoView = function scrollIntoView(this: Element) {
      const part = this.getAttribute('data-dsh-part') ?? 'unlabelled'
      scrolled.push(`${part}@${container.querySelector('[data-dsh-part="ai-parse"]') === null ? 'settled' : 'folding'}`)
    }
    try {
      // The fold's exit leg is timed: catch it under the fake clock so the
      // test drives the unmount instead of sleeping through it.
      vi.useFakeTimers()

      // When the operator adds the report to the fields
      await click(buttonByText(container, t('new.aiReport.applySelected')))

      // Then the fold closes on the spot, on the same click
      expect(header.getAttribute('aria-expanded')).toBe('false')

      // And the reveal waits on the fold node actually leaving the DOM, not
      // on a duration guess: advancing past the presence unmount is what
      // brings the triage rank into view, and it happens on the settled
      // layout — the fold has given its space back before the scroll aims.
      await act(async () => { await vi.advanceTimersByTimeAsync(OVERLAY_EXIT_MS + 10) })
      expect(scrolled).toEqual(['new-card-priority@settled'])
      expect(container.querySelector('[data-dsh-part="ai-parse"]')).toBeNull()
    } finally {
      vi.useRealTimers()
      ;(Element.prototype as unknown as { scrollIntoView?: (this: Element, arg?: unknown) => void }).scrollIntoView = original
    }
  })

  it('operator creating a feature gets no run prompt section in the report', async () => {
    // Given the root form on its default kind: a feature is a container, it
    // is never run, and its card carries no run prompt whatever the model
    // answered with
    const { container } = renderModal()

    // When the operator parses a note and the draft still names a prompt
    await runParseOf(container, 'a feature note')

    // Then the report proposes the feature's own fields and no prompt section
    expect(reportText(container)).toContain(`${t('new.aiReport.fieldTitle')}:`)
    expect(reportText(container)).not.toContain(`${t('new.aiReport.fieldPrompt')}:`)

    // And adding it to the fields leaves no prompt behind: the form has none
    await applyReport(container)
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', draft.title)
    expect(container.querySelector(`[placeholder="${t('new.promptPlaceholder')}"]`)).toBeNull()
  })

  it('operator edits the report and the apply step writes the edited words', async () => {
    // Given a rendered report whose title the operator reworded in place
    const { container } = renderModal()
    await runParseOf(container, 'some note')
    const title = sectionBody(container, 'title')
    typeInto(title, title.value.replace(draft.title, 'The quote to Zhang Gong'))

    // When the report is applied
    await applyReport(container)

    // Then the edited words reach the form, not the model's original
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', 'The quote to Zhang Gong')
    // And the applied marker reads as current only while nothing changed since.
    expect(container.textContent).toContain(t('new.aiReport.applied'))
    typeInto(title, `${title.value} now`)
    expect(container.textContent).not.toContain(t('new.aiReport.applied'))
  })

  it('operator sees the kind the report names offered, never picked for them', async () => {
    // Given a parse that answers with a research kind and an expected result
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, type: 'research' as const, expectedResult: 'the answer names the file' })),
    })

    // When the parse runs
    await runParseOf(container, 'why is the cache cold?')

    // Then the report names the kind under its field name, and nothing is
    // proposed or filled before the operator applies the report.
    expect(reportText(container)).toContain(`${t('new.aiReport.fieldType')}: ${t('type.research')}`)
    expect(container.querySelector('[data-dsh-part="new-card-type-proposal"]')).toBeNull()
    await applyReport(container)

    // Then the kind picker still shows the kind the operator had, the applied
    // report offers the research kind as a proposal, and the expected result
    // the form demands of that kind is filled.
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="feature"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]')?.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('[data-dsh-part="new-card-type-proposal"]')?.textContent).toContain(t('type.research'))
    expect(field(container, t('new.expectedResultPlaceholder'))).toHaveProperty('value', 'the answer names the file')
  })

  it('operator takes the proposed kind with one click', async () => {
    // Given an applied report that answered with a research kind
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, type: 'research' as const, expectedResult: 'the answer names the file' })),
    })
    await runParseOf(container, 'why is the cache cold?')
    await applyReport(container)

    // When the operator takes the proposal
    const apply = container.querySelector<HTMLButtonElement>('[data-dsh-part="new-card-type-proposal-apply"]')
    if (apply === null) throw new Error('no proposal to take')
    act(() => { apply.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the picker shows the research kind, and the proposal is gone
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('[data-dsh-part="new-card-type-proposal"]')).toBeNull()
  })

  it('operator keeps the kind they named by hand when the report proposes another', async () => {
    // Given a parse that answered with a research kind, on a form where the
    // operator already named the kind by hand
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, type: 'research' as const, expectedResult: 'the answer names the file' })),
    })

    // When the operator picks a kind by hand, then parses and applies a report
    // that proposes another
    chooseCardType(container, 'bug')
    await runParseOf(container, 'why is the cache cold?')
    await applyReport(container)

    // Then the kind of the operator stands, and the report proposes nothing
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="bug"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]')?.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('[data-dsh-part="new-card-type-proposal"]')).toBeNull()
  })

  it('operator sees the reason a parse failed', async () => {
    // Given a parse that cannot run: the model is not available
    const { container } = renderModal({ parseTaskDraft: vi.fn(async () => { throw new Error('no model available') }) })

    // When the operator parses a note
    await runParseOf(container, 'some note')

    // Then the report names the reason, and the typed fields stay as they were
    expect(container.querySelector('[data-dsh-part="ai-parse"]')!.textContent).toContain('no model available')
    // A failed parse never overwrites what the user already typed.
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', '')
  })

  it('keeps already typed fields when the parse fails', async () => {
    const { container } = renderModal({ parseTaskDraft: vi.fn(async () => { throw new Error('boom') }) })
    typeInto(field(container, t('new.titlePlaceholder')), 'a hand-written title')
    await runParseOf(container, 'some note')
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', 'a hand-written title')
  })

  it('a failed parse after a good one keeps the applied fields and the report', async () => {
    // Given a filled form from a first, successful parse
    let second = false
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => {
        if (second) throw new Error('boom')
        second = true
        return draft
      }),
    })
    await runParseOf(container, 'first note')
    await applyReport(container)
    const report = reportText(container)

    // When a second parse fails
    await runParseOf(container, 'second note')

    // Then what the operator already took stands, and the old report is kept
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', draft.title)
    expect(reportText(container)).toBe(report)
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

const analysis = {
  skills: ['dsh-web-agent-coding'],
  tools: ['read', 'grep'],
  context: ['the export loads everything into memory'],
  constraints: ['keep the v1 format'],
  dependencies: [],
  risks: ['large ledgers time out'],
  unknowns: [],
  suggestions: ['stream the payload'],
  definitionOfDone: ['a 10k-card ledger exports under 5s'],
}

describe('new-task AI parse report', () => {
  it('operator parsing a note sees the fields and the analysis as one editable report', async () => {
    // Given the create dialog whose parse returns a full analysis
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })

    // When the operator parses a note
    await runParseOf(container, 'rework the export')

    // Then the single report text carries the named values, then the facets;
    // empty facets are not written at all.
    const report = reportText(container)
    expect(report).toContain(`${t('new.aiReport.fieldTitle')}: ${draft.title}`)
    expect(report).toContain(`${t('new.aiAnalysis.skills')}: dsh-web-agent-coding`)
    expect(report).toContain(`${t('new.aiAnalysis.tools')}: read, grep`)
    expect(report).toContain(`${t('new.aiAnalysis.context')}:\n- the export loads everything into memory`)
    expect(report).toContain(`${t('new.aiAnalysis.risks')}:\n- large ledgers time out`)
    expect(report).toContain(`${t('new.aiAnalysis.suggestions')}:\n- stream the payload`)
    expect(report).toContain(`${t('new.aiAnalysis.definitionOfDone')}:\n- a 10k-card ledger exports under 5s`)
    expect(report).not.toContain(t('new.aiAnalysis.dependencies'))
  })

  it('operator applying the report moves the non-field sections into the description', async () => {
    // Given a parse whose analysis carries facets and tools
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })
    await runParseOf(container, 'rework the export')

    // When the operator applies the report
    await applyReport(container)

    // Then the description carries the operator's words plus the labelled
    // block of everything that is not a field, and nothing is written twice
    // on a second apply of the same text.
    const description = field(container, t('new.descriptionPlaceholder')).value
    expect(description).toContain(draft.description)
    expect(description).toContain(t('new.aiAnalysis.blockHeading'))
    expect(description).toContain('- the export loads everything into memory')
    expect(description).toContain(`${t('new.aiAnalysis.tools')}: read, grep`)
    await applyReport(container)
    expect(field(container, t('new.descriptionPlaceholder')).value).toBe(description)
  })

  it('operator columns added to the report survive the apply into the description', async () => {
    // Given a report the operator extended with a column of their own
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })
    await runParseOf(container, 'rework the export')
    const extras = field(container, t('new.aiReport.placeholder'))
    typeInto(extras, 'Who reviews:\n- the platform team')

    // When the report is applied
    await applyReport(container)

    // Then the added column rides into the description block
    const description = field(container, t('new.descriptionPlaceholder')).value
    expect(description).toContain('Who reviews:')
    expect(description).toContain('- the platform team')
  })

  it('operator creating a card after applying the report gets the suggested skills on it', async () => {
    // Given a parse that suggests a skill, and a bug kind that carries a run prompt
    const { container, createTaskConfirmed } = renderModal({
      // The card this form submits is a root card, so it names its project.
      defaultWorkspaceId: 'ws-1',
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })
    chooseCardType(container, 'bug')

    // When the operator parses, applies the report and submits the form
    await runParseOf(container, 'fix the export')
    await applyReport(container)
    await click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!)

    // Then the created card names the suggested skill
    expect(createTaskConfirmed).toHaveBeenCalledOnce()
    expect(createTaskConfirmed.mock.calls[0]![0]).toMatchObject({ type: 'bug', skills: ['dsh-web-agent-coding'] })
  })

  it('a parse without an apply leaves the skills the report named out of the card', async () => {
    // Given a parse that suggests a skill and a form the operator fills by hand
    const { container, createTaskConfirmed } = renderModal({
      // The card this form submits is a root card, so it names its project.
      defaultWorkspaceId: 'ws-1',
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })
    chooseCardType(container, 'bug')
    typeInto(field(container, t('new.titlePlaceholder')), 'a hand-written title')

    // When the operator submits without applying the report
    await click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!)

    // Then the report was a proposal, not a write: the skill never joined
    expect(createTaskConfirmed).toHaveBeenCalledOnce()
    expect(createTaskConfirmed.mock.calls[0]![0]).toMatchObject({ type: 'bug' })
    expect(createTaskConfirmed.mock.calls[0]![0]).not.toHaveProperty('skills')
  })

  it('operator parsing from a workspace-targeted form sends that workspace', async () => {
    // Given the create dialog opened with a default workspace
    const { container, parseTaskDraft } = renderModal({ defaultWorkspaceId: 'ws-1' })

    // When the operator parses a note
    await runParseOf(container, 'a note')

    // Then the request carries the workspace and the kind the form creates
    expect(parseTaskDraft.mock.calls[0]![0]).toEqual({ text: 'a note', workspaceId: 'ws-1', context: { type: 'feature' } })
  })

  it('operator parsing from a subtask form says which feature the task nests under', async () => {
    // Given the subtask form under an existing feature
    const parentTask = { id: 'parent-1', number: 7, title: 'Parent feature', type: 'feature', workspaceId: 'ws-1' } as unknown as TaskRecord
    const { container, parseTaskDraft } = renderModal({ parentTask })

    // When the operator parses a note
    await runParseOf(container, 'a note')

    // Then the Host model sees a task under that feature by name
    expect(parseTaskDraft.mock.calls[0]![0]).toMatchObject({
      text: 'a note',
      context: { type: 'task', parent: { type: 'feature', title: 'Parent feature' } },
    })
  })
})

describe('new-task AI parse feature proposal', () => {
  const withFeature = vi.fn(async () => ({
    ...draft,
    analysis: { ...analysis, feature: { title: 'Export rework', reason: 'several deliverables' } },
  }))

  it('operator accepting the feature proposal gets the feature created at submit and the card nested as a task', async () => {
    // Given a parse that proposes a feature container
    const { container, createTaskConfirmed } = renderModal({
      // Both cards the submit creates name this project: the feature picks it,
      // the task under it inherits it.
      defaultWorkspaceId: 'ws-1',
      parseTaskDraft: withFeature,
      createTaskConfirmed: async (input: { type?: string }) => ({
        id: input.type === 'feature' ? 'feature-1' : 'task-1',
      }),
    })
    await runParseOf(container, 'rework the export, it is several deliverables')
    await applyReport(container)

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
      // The cancelled plan leaves a root feature, which names its project.
      defaultWorkspaceId: 'ws-1',
      parseTaskDraft: vi.fn(async () => ({
        ...draft,
        analysis: { ...analysis, feature: { title: 'Export rework', reason: '' } },
      })),
    })
    await runParseOf(container, 'rework the export')
    await applyReport(container)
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

  it('a re-parse replaces the report and forgets a plan accepted from the old one', async () => {
    // Given an accepted plan from a parse that proposed a feature
    let parses = 0
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => {
        parses += 1
        return parses === 1
          ? { ...draft, analysis: { ...analysis, feature: { title: 'Export rework', reason: '' } } }
          : { ...draft, analysis }
      }),
    })
    await runParseOf(container, 'rework the export')
    await click(buttonByText(container, t('new.aiAnalysis.featureApply')))
    expect(container.textContent).toContain(t('new.aiAnalysis.featurePlanned', { title: 'Export rework' }))

    // When a second parse answers without a feature proposal
    await runParseOf(container, 'again, rework the export')

    // Then the plan is forgotten, the kind picker is back, and the report was
    // replaced by the fresh one
    expect(container.querySelector('[data-dsh-part="new-card-type"]')).not.toBeNull()
    expect([...container.querySelectorAll('button')].some(button => button.textContent === t('new.aiAnalysis.featureApply'))).toBe(false)
  })

  it('operator creating a subtask is offered no feature container', async () => {
    // Given the subtask form under an existing feature
    const parentTask = { id: 'parent-1', number: 7, title: 'Parent feature', type: 'feature', workspaceId: 'ws-1' } as unknown as TaskRecord
    const { container } = renderModal({ parentTask, parseTaskDraft: withFeature })

    // When the operator parses a note that proposes a feature
    await runParseOf(container, 'rework the export')

    // Then no feature offer appears: the subtask already has a container
    expect([...container.querySelectorAll('button')].some(button => button.textContent === t('new.aiAnalysis.featureApply'))).toBe(false)
  })

  it('operator naming a standalone kind is offered no feature container', async () => {
    // Given the create dialog with the bug kind named by hand
    const { container } = renderModal({ parseTaskDraft: withFeature })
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
      // Both cards the submit creates name this project: the feature picks it,
      // the task under it inherits it.
      defaultWorkspaceId: 'ws-1',
      parseTaskDraft: withFeature,
      createTaskConfirmed: async (input: { type?: string }) => {
        if (input.type === 'feature') return { id: 'feature-1' }
        taskCreates += 1
        return taskCreates === 1 ? undefined : { id: 'task-1' }
      },
    })
    await runParseOf(container, 'rework the export')
    await applyReport(container)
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

const bilingualDraft = {
  ...draft,
  english: {
    title: 'English title',
    description: 'English description',
    prompt: 'English prompt',
    expectedResult: 'the English result',
  },
  language: 'ru',
}

describe('new-task bilingual parse report', () => {
  /** The toggle of one section of the report. */
  function languageToggle(container: HTMLElement, key: string): HTMLButtonElement {
    const toggle = container.querySelector<HTMLButtonElement>(`[data-report="section"][data-key="${key}"] [data-report="language"]`)
    if (toggle === null) throw new Error(`no language toggle for ${key}`)
    return toggle
  }

  it('operator sees the wording of the note and a toggle that shows the English one', async () => {
    // Given a parse that answered in both wordings
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => bilingualDraft),
    })
    await runParseOf(container, 'some note')

    // Then the section shows the wording of the note
    expect(sectionBody(container, 'title').value).toBe(draft.title)

    // When the operator clicks the toggle of that section
    await click(languageToggle(container, 'title'))

    // Then the section shows the English wording
    expect(sectionBody(container, 'title').value).toBe('English title')

    // And a second click brings the wording of the user back
    await click(languageToggle(container, 'title'))
    expect(sectionBody(container, 'title').value).toBe(draft.title)
  })

  it('operator switches one section and leaves the other sections in their wording', async () => {
    // Given a parse that answered in both wordings
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => bilingualDraft),
    })
    // A bug is the kind that carries a run prompt, so the report has a prompt
    // section beside the title and the description.
    chooseCardType(container, 'bug')
    await runParseOf(container, 'some note')

    // When the operator switches one section to English
    await click(languageToggle(container, 'title'))

    // Then the other sections still show the wording of the user
    expect(sectionBody(container, 'description').value).toBe(draft.description)
    expect(sectionBody(container, 'prompt').value).toBe(draft.prompt)
  })

  it('operator adds the report with each section in the wording it shows', async () => {
    // Given a parse that answered in both wordings
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => bilingualDraft),
    })
    // A bug is the kind that carries a run prompt, so the report has a prompt
    // section beside the title and the description.
    chooseCardType(container, 'bug')
    await runParseOf(container, 'some note')

    // When the operator switches only the title to English and adds the report
    await click(languageToggle(container, 'title'))
    await click(buttonByText(container, t('new.aiReport.applySelected')))
    openFormSection(container, t('new.section.parse'))

    // Then the form carries the English wording of that section and the
    // wording of the note of every section left alone
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', 'English title')
    expect(field(container, t('new.descriptionPlaceholder'))).toHaveProperty('value', draft.description)
    expect(field(container, t('new.promptPlaceholder'))).toHaveProperty('value', draft.prompt)

    // And the applied marker stands while the form matches the selected report
    expect(container.textContent).toContain(t('new.aiReport.applied'))

    // And when the operator switches another section after the apply
    await click(languageToggle(container, 'description'))

    // Then the marker is gone: the form no longer matches what the report now selects
    expect(container.textContent).not.toContain(t('new.aiReport.applied'))

    // And when the operator adds the report again
    await click(buttonByText(container, t('new.aiReport.applySelected')))
    openFormSection(container, t('new.section.parse'))

    // Then both switched sections carry their English wording and the prompt
    // section, never touched, still carries the wording of the note
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', 'English title')
    expect(field(container, t('new.descriptionPlaceholder'))).toHaveProperty('value', 'English description')
    expect(field(container, t('new.promptPlaceholder'))).toHaveProperty('value', draft.prompt)
  })

  it('operator shortens the report and keeps the fields of the card', async () => {
    // Given a parse whose analysis carries the optional sections
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({ ...draft, analysis })),
    })
    await runParseOf(container, 'rework the export')

    // Then the full report is on screen
    expect(sectionBody(container, 'risks').value).toContain('large ledgers time out')

    // When the operator shortens the report
    await click(buttonByText(container, t('new.aiReport.shorten')))

    // Then the optional sections are gone and the fields of the card stay
    expect(container.querySelector('[data-report="section"][data-key="risks"]')).toBeNull()
    expect(container.querySelector('[data-report="section"][data-key="context"]')).toBeNull()
    expect(sectionBody(container, 'title').value).toBe(draft.title)
    expect(sectionBody(container, 'description').value).toBe(draft.description)

    // And a second press brings the full report back
    await click(buttonByText(container, t('new.aiReport.expand')))
    expect(sectionBody(container, 'risks').value).toContain('large ledgers time out')
    expect(sectionBody(container, 'context').value).toContain('the export loads everything into memory')
  })

  it('operator switches the wording and shortens the report without losing the fields', async () => {
    // Given a form the operator already filled in by hand
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => bilingualDraft),
    })
    typeInto(field(container, t('new.titlePlaceholder')), 'a hand-written title')
    typeInto(field(container, t('new.descriptionPlaceholder')), 'a hand-written description')

    // When the operator parses, switches a section, shortens the report and brings it back
    await runParseOf(container, 'some note')
    await click(languageToggle(container, 'title'))
    await click(buttonByText(container, t('new.aiReport.shorten')))
    await click(buttonByText(container, t('new.aiReport.expand')))

    // Then the hand-written fields stand
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', 'a hand-written title')
    expect(field(container, t('new.descriptionPlaceholder'))).toHaveProperty('value', 'a hand-written description')
  })

  it('operator keeps an edited wording when the wording of the section changes', async () => {
    // Given a parse the operator reworded in the language of the note
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => bilingualDraft),
    })
    await runParseOf(container, 'some note')
    typeInto(sectionBody(container, 'title'), 'Reworded title')

    // When the operator switches the section to English and back
    await click(languageToggle(container, 'title'))
    expect(sectionBody(container, 'title').value).toBe('English title')
    await click(languageToggle(container, 'title'))

    // Then the reworded words are still there
    expect(sectionBody(container, 'title').value).toBe('Reworded title')
  })

  it('operator reads the badge of the toggle as the language the click leads to', async () => {
    // Given a parse that answered in Russian and named that language
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => bilingualDraft),
    })
    await runParseOf(container, 'some note')

    // When the operator reads the badge of a section
    // Then the badge names the English wording the click leads to
    expect(languageToggle(container, 'title').textContent).toContain('EN')

    // And when the operator switches the section to the English wording
    await click(languageToggle(container, 'title'))

    // Then the badge names the language of the note
    expect(languageToggle(container, 'title').textContent).toContain('RU')
  })

  it('operator parsing an answer with no named language sees a badge that names nothing', async () => {
    // Given a parse that answered in two wordings but named no language
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({
        ...draft,
        english: { title: 'English title', description: 'English description', prompt: 'English prompt' },
      })),
    })
    await runParseOf(container, 'some note')

    // When the operator switches the section to English
    await click(languageToggle(container, 'title'))

    // Then the toggle shows the globe alone, not a guessed code
    expect(languageToggle(container, 'title').textContent).not.toContain('EN')
    expect(languageToggle(container, 'title').textContent).not.toContain('RU')
  })

  it('operator parsing an answer with one wording sees no toggle that changes nothing', async () => {
    // Given a parse that answered in one wording only
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => draft),
    })

    // When the operator parses the note
    await runParseOf(container, 'some note')

    // Then no section carries a language toggle
    expect(container.querySelector('[data-report="language"]')).toBeNull()

    // And the report offers the one button that adds what it shows
    expect(container.querySelector('[data-report="apply"]')?.textContent).toBe(t('new.aiReport.applySelected'))

    // And the button that would repeat the report in English stays hidden
    expect(container.querySelector('[data-report="apply-english"]')).toBeNull()
  })

  it('operator parsing an answer whose two wordings are equal sees no toggle', async () => {
    // Given a parse whose English wording repeats the wording of the note
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => ({
        ...draft,
        english: { title: draft.title, description: draft.description, prompt: draft.prompt },
      })),
    })

    // When the operator parses the note
    await runParseOf(container, 'some note')

    // Then no section carries a language toggle
    expect(container.querySelector('[data-report="language"]')).toBeNull()

    // And with nothing to translate the English button stays hidden too
    expect(container.querySelector('[data-report="apply-english"]')).toBeNull()
  })

  it('operator adds the whole report in English with the English button', async () => {
    // Given a parse that answered in both wordings
    const { container } = renderModal({
      parseTaskDraft: vi.fn(async () => bilingualDraft),
    })
    chooseCardType(container, 'bug')
    await runParseOf(container, 'some note')

    // When the operator adds the English version
    await click(buttonByText(container, t('new.aiReport.applyEnglish')))
    openFormSection(container, t('new.section.parse'))

    // Then the form carries the English wording of every field
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', 'English title')
    expect(field(container, t('new.descriptionPlaceholder'))).toHaveProperty('value', 'English description')
    expect(field(container, t('new.promptPlaceholder'))).toHaveProperty('value', 'English prompt')

    // And only the English version says the form matches it
    expect(container.textContent).toContain(t('new.aiReport.appliedEnglish'))
    expect(container.textContent).not.toContain(t('new.aiReport.applied'))

    // And when the operator adds the report as selected afterwards
    await click(buttonByText(container, t('new.aiReport.applySelected')))
    openFormSection(container, t('new.section.parse'))

    // Then the fields carry the wording of the note again and the markers swapped
    expect(field(container, t('new.titlePlaceholder'))).toHaveProperty('value', draft.title)
    expect(container.textContent).toContain(t('new.aiReport.applied'))
    expect(container.textContent).not.toContain(t('new.aiReport.appliedEnglish'))
  })

  it('operator parsing a note sends the language of the interface as a fallback', async () => {
    // Given a browser whose interface is in Russian
    document.documentElement.lang = 'ru-RU'
    try {
      const { container, parseTaskDraft } = renderModal()

      // When the operator parses a note
      await runParseOf(container, 'some note')

      // Then the request carries the language of the interface
      expect(parseTaskDraft.mock.calls[0]![0]).toMatchObject({ language: 'ru' })
    } finally {
      document.documentElement.lang = ''
    }
  })
})
