/**
 * Client settings-form binding on the 0.1.7 cohort.
 *
 * A settings form is addressed by profile entry id there, while this card
 * knows only its family namespace: the family binder (dsh-web-settings) is
 * what resolves one onto the other, and the shared configuration forms
 * service bound at this package's own profile row ids is the fallback for a
 * page that serves no binder.
 */
import { describe, expect, it, vi } from 'vitest'
import { bindSettingsForm } from '../src/client/index.ts'
import { TasksFlowSettingsCardController } from '../src/client/TasksFlowSettingsCard.tsx'

/**
 * A settings form double that applies the batched writes so the card's
 * read-back judgment can settle.
 */
function depthForm(initial: Record<string, unknown>) {
  const user: Record<string, unknown> = { ...initial }
  const ops: Array<{ op: 'set' | 'unset'; path: string[]; value?: unknown }> = []
  const form = {
    entryId: 'tasks-flow',
    getSnapshot: () => ({
      status: 'ready' as const,
      value: { ...user },
      base: undefined,
      user: { ...user },
      revision: 1,
      writable: true as const,
    }),
    subscribe: () => () => {},
    set: async () => true,
    unset: async () => true,
    mutate: async (batch: Array<{ op: 'set' | 'unset'; path: string[]; value?: unknown }>) => {
      ops.push(...batch)
      for (const op of batch) {
        if (op.op === 'set') user[op.path[0]] = op.value
        else delete user[op.path[0]]
      }
      return true
    },
  }
  return { form, ops }
}

/** A form double: the card only reads the settled snapshot and subscribes to it. */
function fakeForm(entryId = 'unbound') {
  return {
    entryId,
    getSnapshot: () => ({
      status: 'ready' as const,
      value: { enabled: true },
      base: undefined,
      user: undefined,
      revision: 1,
      writable: true as const,
    }),
    subscribe: () => () => {},
    set: async () => true,
    unset: async () => true,
    mutate: async () => true,
  }
}

/**
 * Context double over the two service lookups the binding resolves through.
 * @param services - the family binder (absent when the group is not loaded) and
 *   the entry ids the shared describe mirror reports.
 */
function context(services: { binder?: unknown; servedNamespaces?: string[] }) {
  const get = vi.fn(() => services.binder)
  const forms = fakeForm()
  const boundEntryIds = vi.fn((entryId: string) => ({ ...forms, entryId }))
  const ctx = {
    get,
    configForms: {
      get: boundEntryIds,
      describe: () => ({
        getSnapshot: () => ({
          view: services.servedNamespaces === undefined
            ? undefined
            : { namespaces: services.servedNamespaces.map(ns => ({ ns })) },
        }),
      }),
    },
  }
  return { ctx, boundEntryIds }
}

describe('tasks-flow settings card fields', () => {
  it('operator opening the card sees it publish a renderer hook key of its own', () => {
    // Given a card bound to any form
    const { form } = depthForm({ maxSubtaskDepth: 1 })
    const controller = new TasksFlowSettingsCardController(form as never, async () => false)

    // When the card injects its face
    const face = controller.inject()

    // Then the hook key is namespaced: a renderer standard-source hook is a
    // global name and the renderer rejects a duplicate root hook, so the
    // upstream card and this one must not publish the same key
    expect(Object.keys(face.hooks)).toEqual(['tasksFlowSettingsCard'])
    controller.dispose()
  })

  it('user choosing a deeper subtask limit stages the numeric value the Host schema expects', async () => {
    // Given a card bound to a form whose depth already is the default
    const { form, ops } = depthForm({ maxSubtaskDepth: 1 })
    const controller = new TasksFlowSettingsCardController(form as never, async () => false)
    const face = controller.inject()

    // When the user picks three levels and saves
    face.edit('maxSubtaskDepth', '3')
    await (controller as unknown as { form: { save(): Promise<void> } }).form.save()

    // Then the Host receives a number and the field settles as overridden
    expect(ops).toEqual([{ op: 'set', path: ['maxSubtaskDepth'], value: 3 }])
    expect(face.hooks.tasksFlowSettingsCard.getSnapshot().maxSubtaskDepth).toEqual({ text: '3', overridden: true, invalid: false })
    controller.dispose()
  })

  it('user clearing the subtask limit lets the deployment default apply again', async () => {
    // Given a card whose stored depth was overridden to two levels
    const { form, ops } = depthForm({ maxSubtaskDepth: 2 })
    const controller = new TasksFlowSettingsCardController(form as never, async () => false)
    const face = controller.inject()

    // When the user resets the field to the inherited value and saves
    face.resetField('maxSubtaskDepth')
    await (controller as unknown as { form: { save(): Promise<void> } }).form.save()

    // Then the user layer entry is dropped instead of writing a value
    expect(ops).toEqual([{ op: 'unset', path: ['maxSubtaskDepth'] }])
    expect(face.hooks.tasksFlowSettingsCard.getSnapshot().maxSubtaskDepth.overridden).toBe(false)
    controller.dispose()
  })
})

describe('tasks-flow settings card text-length fields', () => {
  it('user typing the "no limit" reading stages the number the Host schema expects', async () => {
    // Given a card bound to a form
    const { form, ops } = depthForm({ runResultSummaryMaxLength: 4000 })
    const controller = new TasksFlowSettingsCardController(form as never, async () => false)
    const face = controller.inject()

    // When the user types the reading that means "no limit" and saves
    face.edit('runResultSummaryMaxLength', '-1')
    await (controller as unknown as { form: { save(): Promise<void> } }).form.save()

    // Then the Host receives the number, and the field settles as overridden
    expect(ops).toEqual([{ op: 'set', path: ['runResultSummaryMaxLength'], value: -1 }])
    expect(face.hooks.tasksFlowSettingsCard.getSnapshot().runResultSummaryMaxLength).toEqual({ text: '-1', overridden: true, invalid: false })
    controller.dispose()
  })

  it('user typing the "not stored" reading stages a zero', async () => {
    // Given a card bound to a form
    const { form, ops } = depthForm({ executionSummaryMaxLength: 4000 })
    const controller = new TasksFlowSettingsCardController(form as never, async () => false)
    const face = controller.inject()

    // When the user types the reading that means "not stored" and saves
    face.edit('executionSummaryMaxLength', '0')
    await (controller as unknown as { form: { save(): Promise<void> } }).form.save()

    // Then the Host receives the zero
    expect(ops).toEqual([{ op: 'set', path: ['executionSummaryMaxLength'], value: 0 }])
    controller.dispose()
  })

  it('user typing a length below the floor sees the draft refused', async () => {
    // Given a card bound to a form
    const { form, ops } = depthForm({ runResultSummaryMaxLength: 4000 })
    const controller = new TasksFlowSettingsCardController(form as never, async () => false)
    const face = controller.inject()

    // When the user types a length the Host could never store
    face.edit('runResultSummaryMaxLength', '-2')

    // Then the draft is marked invalid and nothing is written
    expect(face.hooks.tasksFlowSettingsCard.getSnapshot().runResultSummaryMaxLength.invalid).toBe(true)
    await (controller as unknown as { form: { save(): Promise<void> } }).form.save()
    expect(ops).toEqual([])
    controller.dispose()
  })

  it('user typing a fractional length sees the draft refused', async () => {
    // Given a card bound to a form
    const { form, ops } = depthForm({ runResultStepMaxLength: 1000 })
    const controller = new TasksFlowSettingsCardController(form as never, async () => false)
    const face = controller.inject()

    // When the user types a fraction of a character
    face.edit('runResultStepMaxLength', '12.5')

    // Then the draft is marked invalid and nothing is written
    expect(face.hooks.tasksFlowSettingsCard.getSnapshot().runResultStepMaxLength.invalid).toBe(true)
    await (controller as unknown as { form: { save(): Promise<void> } }).form.save()
    expect(ops).toEqual([])
    controller.dispose()
  })
})

describe('tasks-flow settings binding', () => {
  it('user with the family group loaded sees the card bound through the family namespace', () => {
    // Given a page that serves the family binder and this package's aggregate row
    const form = fakeForm('resolved')
    const bind = vi.fn(() => form)
    const { ctx, boundEntryIds } = context({ binder: { bind }, servedNamespaces: ['ui-tasks-flow'] })

    // When the card binds its settings form
    const bound = bindSettingsForm(ctx as never)

    // Then the family binder answered, resolving the namespace itself, and no entry id was guessed
    expect(bound).toBe(form)
    expect(bind).toHaveBeenCalledWith({ namespace: 'tasks-flow' })
    expect(boundEntryIds).not.toHaveBeenCalled()
  })

  it('user without the family group sees the card bound at this package own row', () => {
    // Given a page with no family binder whose mirror serves this package's row
    const { ctx, boundEntryIds } = context({ servedNamespaces: ['ui-tasks-flow', 'web-ui-pet'] })

    // When the card binds its settings form
    bindSettingsForm(ctx as never)

    // Then it binds this package's own row, not a sibling's
    expect(boundEntryIds).toHaveBeenCalledWith('ui-tasks-flow')
  })

  it('user beside another board never binds that board row', () => {
    // Given a page whose mirror serves another board's aggregate row
    const { ctx, boundEntryIds } = context({ servedNamespaces: ['web-ui-task-flow', 'ui-task-flow'] })

    // When the card binds its settings form
    bindSettingsForm(ctx as never)

    // Then the other board's rows are left alone: this package writes its own namespace
    expect(boundEntryIds).not.toHaveBeenCalledWith('web-ui-task-flow')
    expect(boundEntryIds).not.toHaveBeenCalledWith('ui-task-flow')
    expect(boundEntryIds).toHaveBeenCalledWith('tasks-flow')
  })

  it('user on a standalone install sees the card bound at the standalone row id', () => {
    // Given a page whose profile carries this package's standalone bundle row
    const { ctx, boundEntryIds } = context({ servedNamespaces: ['ui-tasks-flow'] })

    // When the card binds its settings form
    bindSettingsForm(ctx as never)

    // Then that row id is the one bound
    expect(boundEntryIds).toHaveBeenCalledWith('ui-tasks-flow')
  })

  it('user on a Host with no answer yet sees the card bind this package own row', () => {
    // Given a page whose describe mirror holds no answer, as at plugin activation
    const { ctx, boundEntryIds } = context({})

    // When the card binds its settings form
    bindSettingsForm(ctx as never)

    // Then it binds this package's own row, so the form settles with the mirror
    expect(boundEntryIds).toHaveBeenCalledWith('ui-tasks-flow')
  })

  it('user of a profile serving none of this package rows sees the card bind its bare namespace', () => {
    // Given a page whose mirror answers with rows that belong to other plugins
    const { ctx, boundEntryIds } = context({ servedNamespaces: ['web-ui-pet', 'web-ui-ssh'] })

    // When the card binds its settings form
    bindSettingsForm(ctx as never)

    // Then the namespace itself is addressed, which is the pre-0.1.7 keying shape
    expect(boundEntryIds).toHaveBeenCalledWith('tasks-flow')
  })
})
