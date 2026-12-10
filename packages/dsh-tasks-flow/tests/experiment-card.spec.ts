/**
 * The `experiment` card: a CLAIM about what happens, tried out in a checkout
 * of its own and thrown away afterwards.
 *
 * The cases drive the real create path, the real rules of the kind and the
 * real tool surface, so what they observe is the card the board stores and the
 * wording the model reads — not a re-implementation of the rule.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { expectedResultRequired, isolationRequired, mergeForbidden } from '../src/core/card-kind.ts'
import { phaseColumn } from '../src/core/card-phase.ts'
import { ALL_TASK_TYPES, type NewTaskInput, type TaskRecord } from '../src/core/tasks.ts'
import { en, zh } from '../src/client/locales.ts'
import { buildTasksFlowTools } from '../src/host/agent-tools.ts'
import { BoardHarness } from './harness/board.ts'
import { cleanupAllSandboxes } from './harness/sandbox.ts'

const NOW = 1_700_000_000_000
const boards: BoardHarness[] = []

afterEach(() => {
  for (const instance of boards.splice(0)) instance.dispose()
  cleanupAllSandboxes()
})

/**
 * Create one card through the create path, exactly as the Host does.
 *
 * @param input - what the caller says about the card.
 * @param id - the id of the new card.
 * @returns the created card, or undefined when the create was refused.
 */
function createCard(input: Partial<NewTaskInput>, id = 'experiment-card'): TaskRecord | undefined {
  const result = applyCreateTask(
    [],
    { title: 'Try the idea out', description: 'What happens if the cache is dropped', prompt: 'try it', ...input },
    NOW,
    id,
  )
  return result.task
}

/** The reason a create was refused, or undefined when it was accepted. */
function refusalOf(input: Partial<NewTaskInput>): string | undefined {
  const result = applyCreateTask(
    [],
    { title: 'Try the idea out', description: 'What happens if the cache is dropped', prompt: 'try it', ...input },
    NOW,
    'experiment-card',
  )
  return result.error
}

describe('the experiment card in the create path', () => {
  it('operator creating an experiment card without an expected result is refused', () => {
    // Given a card of the kind `experiment` that states no expected result
    // When the card is created
    const refusal = refusalOf({ type: 'experiment' })

    // Then the create is refused by name: without the expectation the card
    // has no claim to check its finding against
    expect(refusal).toContain('expected result')
    expect(refusal).toContain('experiment')
  })

  it('operator creating an experiment card with an expected result gets a card of that kind', () => {
    // Given a card of the kind `experiment` with an expected result
    // When the card is created
    const card = createCard({ type: 'experiment', expectedResult: 'the answer names the file and the line' })

    // Then the card is an experiment card that carries its own run prompt
    expect(card?.type).toBe('experiment')
    expect(card?.prompt).toBe('try it')
    expect(card?.expectedResult).toBe('the answer names the file and the line')
  })

  it('operator creating an experiment card finds it working in a checkout of its own', () => {
    // Given a card of the kind `experiment`
    // When the card is created
    const card = createCard({ type: 'experiment', expectedResult: 'the answer names the file and the line' })

    // Then the card may write, works isolated, owes the board an account and
    // asks for no gate: there is no diff to review and no merged project to
    // test
    expect({
      permission: card?.permission,
      reportResults: card?.reportResults,
      isolationMode: card?.isolationMode,
      needTest: card?.needTest,
      needReview: card?.needReview,
    }).toEqual({
      permission: 'workspace-write',
      reportResults: true,
      isolationMode: 'worktree',
      needTest: undefined,
      needReview: undefined,
    })
  })

  it('operator creating a card of another kind without an expected result is not refused', () => {
    // Given a card of an ordinary kind that states no expected result
    // When the card is created
    const card = createCard({ type: 'bug' })

    // Then the card is created as it always was: the expectation is a help,
    // not a condition, for every kind but the research card and the
    // experiment card
    expect(card?.type).toBe('bug')
    expect(card?.expectedResult).toBeUndefined()
  })

  it('operator learns that the experiment card must state an expected result', () => {
    // Given the kinds this build knows
    // When the board asks which of them must state an expected result
    // Then the research card and the experiment card do: one is a question,
    // the other a claim
    expect(expectedResultRequired('experiment')).toBe(true)
    expect(expectedResultRequired('research')).toBe(true)
    expect(expectedResultRequired('feature')).toBe(false)
    expect(expectedResultRequired('task')).toBe(false)
    expect(expectedResultRequired('bug')).toBe(false)
  })
})

describe('the rules the kind of an experiment card decides', () => {
  it('operator with an experiment card learns that its work is never merged', () => {
    // Given a card of the kind `experiment`
    // When the board asks whether the work of such a card may be merged back
    // Then the answer is no: the code an experiment writes is the means, not
    // the result
    expect(mergeForbidden('experiment')).toBe(true)
  })

  it('operator with an experiment card learns that it always works in a checkout of its own', () => {
    // Given a card of the kind `experiment`
    // When the board asks whether the card runs isolated
    // Then the answer is yes: the code it writes must not touch the project
    expect(isolationRequired('experiment')).toBe(true)
  })

  it('operator with an experiment card that owes no stage finds the card done', () => {
    // Given an experiment card
    const card = createCard({ type: 'experiment', expectedResult: 'the answer names the file and the line' }) as TaskRecord

    // When the column of the card is derived
    const column = phaseColumn(card, card.isolation?.merge.status)

    // Then the card waits nowhere: there is no merge phase, no review and no
    // project test for a card whose work is thrown away
    expect(column).toBe('done')
  })

  it('operator with an experiment card whose run failed finds the card at work', () => {
    // Given an experiment card whose merge was never attempted
    const card = createCard({ type: 'experiment', expectedResult: 'the answer names the file and the line' }) as TaskRecord
    const failed: TaskRecord = {
      ...card,
      isolation: {
        branch: 'tasks-flow/try-the-idea-out-experiment-card',
        worktreePath: '/tmp/dsh-tasks-flow/experiment-card',
        repositoryRoot: '/tmp/dsh-tasks-flow/repo',
        baseBranch: 'main',
        baseCommit: '0123456789abcdef',
        merge: { status: 'skipped' },
      },
    }

    // When the column of the card is derived
    const column = phaseColumn(failed, failed.isolation?.merge.status)

    // Then the card is still at work: the work is unfinished and it still
    // sits on the branch of the card
    expect(column).toBe('running')
  })
})

describe('the experiment card in the tool surface of the model', () => {
  it('user reading the create tool is offered the experiment kind', () => {
    // Given a board under test
    const instance = new BoardHarness()
    boards.push(instance)

    // When the model reads the parameters of the create tool
    const create = buildTasksFlowTools(instance.service).find(candidate => candidate.name === 'tasks_flow_create')
    const parameters = create?.parameters as unknown as { properties?: { type?: { enum?: string[] } } } | undefined

    // Then the experiment kind is one of the kinds the model may create
    expect(parameters?.properties?.type?.enum).toContain('experiment')
  })

  it('user creating an experiment card through the tool finds it on the board', async () => {
    // Given a board with no cards
    const instance = new BoardHarness()
    boards.push(instance)
    const create = buildTasksFlowTools(instance.service).find(candidate => candidate.name === 'tasks_flow_create')
    if (create === undefined) throw new Error('the board does not register tasks_flow_create')

    // When the model creates an experiment card with an expected result
    const answer = await create.execute({
      title: 'Try the idea out',
      description: 'What happens if the cache is dropped',
      prompt: 'Try it in a checkout of your own',
      type: 'experiment',
      expectedResult: 'the answer names the file and the line',
    }, { agent: { session: { id: 'session-under-test' } } } as never) as Record<string, unknown>

    // Then the answer names the card and the board really holds an experiment
    // card that works in a checkout of its own and asks for its report
    const task = answer.task as { id: string }
    expect(answer.ok).toBe(true)
    expect(instance.card(task.id)?.type).toBe('experiment')
    expect(instance.card(task.id)?.isolationMode).toBe('worktree')
    expect(instance.card(task.id)?.reportResults).toBe(true)
  })

  it('user cannot create an experiment card without an expected result', async () => {
    // Given a board with no cards
    const instance = new BoardHarness()
    boards.push(instance)
    const create = buildTasksFlowTools(instance.service).find(candidate => candidate.name === 'tasks_flow_create')
    if (create === undefined) throw new Error('the board does not register tasks_flow_create')

    // When the model creates an experiment card that states no expected result
    const answer = await create.execute({
      title: 'Try the idea out',
      description: 'What happens if the cache is dropped',
      prompt: 'Try it in a checkout of your own',
      type: 'experiment',
    }, { agent: { session: { id: 'session-under-test' } } } as never) as Record<string, unknown>

    // Then the create is refused: an experiment card is a claim, and without
    // the claim there is nothing to check
    expect(answer.ok).toBe(false)
    expect(String(answer.message)).toContain('expected result')
  })
})

describe('the label of every kind this build knows', () => {
  it('operator sees a label for every kind, in both dictionaries', () => {
    // Given the kinds this build knows
    // When the board asks for the label of each of them
    // Then every kind has a label of its own in the source dictionary and in
    // its mirror: a kind without one would be painted with an empty label,
    // and no type check would ever say so
    for (const kind of ALL_TASK_TYPES) {
      expect(typeof zh[`type.${kind}` as keyof typeof zh], `zh type.${kind}`).toBe('string')
      expect(typeof en[`type.${kind}` as keyof typeof en], `en type.${kind}`).toBe('string')
      expect((zh[`type.${kind}` as keyof typeof zh] as string).trim().length, `zh type.${kind}`).toBeGreaterThan(0)
      expect((en[`type.${kind}` as keyof typeof en] as string).trim().length, `en type.${kind}`).toBeGreaterThan(0)
    }
  })

  it('operator sees what the experiment kind means, in both dictionaries', () => {
    // Given the two dictionaries of the package
    // When the board asks for the sentence of the experiment kind
    // Then both carry it: the picker shows that sentence under the choice
    expect((zh['new.typeExperimentHint'] as string).trim().length).toBeGreaterThan(0)
    expect((en['new.typeExperimentHint'] as string).trim().length).toBeGreaterThan(0)
    expect(zh['new.typeExperimentHint']).not.toBe(zh['new.typeResearchHint'])
  })
})
