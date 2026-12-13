/**
 * The skills a card names for its runs: the naming rules, the wire gate, the
 * ledger repair, the update path, and the injection into the run prompt.
 *
 * The feature is additive by construction — a card that names no skill gets a
 * byte-identical prompt — so most of these cases assert either "the malformed
 * thing is rejected/dropped" or "the no-skill path is untouched".
 */
import { describe, expect, it } from 'vitest'
import { parseActionEnvelope } from '../src/protocol.ts'
import { parseLedger } from '../src/core/store.ts'
import { applyUpdateTask } from '../src/core/use-cases/task-update.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import {
  isSkillSelectionList,
  isSkillSelectionName,
  normalizeSkillCatalog,
  normalizeSkillSelection,
  SKILL_NAME_MAX_LENGTH,
  TASK_SKILL_LIMIT,
} from '../src/core/skill-selection.ts'
import { promptText } from '../src/host-runner.ts'
import { readSkillCatalog } from '../src/host/skill-catalog.ts'

const NOW = 1_700_000_000_000

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: 'T', description: '', prompt: 'do it' }, NOW, 'id-1'), ...overrides }
}

describe('the skill name grammar', () => {
  it('operator naming a skill gets kebab-case names accepted and the rest refused', () => {
    // Given a handful of candidate names
    const candidates = ['dsh-doc', 'skill', 'my-skill-2', 'My-Skill', 'my skill', '-skill', 'skill-', '', 7]

    // When the board checks each of them
    const accepted = candidates.filter(isSkillSelectionName)

    // Then only the kebab-case names survive
    expect(accepted).toEqual(['dsh-doc', 'skill', 'my-skill-2'])
  })

  it('operator naming a very long skill gets the name refused', () => {
    // Given a name at the cap and a name past it
    const atCap = 'a'.repeat(SKILL_NAME_MAX_LENGTH)
    const pastCap = 'a'.repeat(SKILL_NAME_MAX_LENGTH + 1)

    // When the board checks both of them
    const accepted = [atCap, pastCap].filter(isSkillSelectionName)

    // Then only the name at the cap is a skill name
    expect(accepted).toEqual([atCap])
  })
})

describe('the repair of a named skill set', () => {
  it('operator saving a skill set gets blanks, repeats and non-strings dropped', () => {
    // Given a set with blanks, a repeat and a non-string
    const chosen = ['  dsh-doc  ', 'dsh-doc', '   ', 7, null, 'brainstorming']

    // When the board repairs it
    const repaired = normalizeSkillSelection(chosen)

    // Then only the two distinct well-formed names remain
    expect(repaired).toEqual(['dsh-doc', 'brainstorming'])
  })

  it('operator saving only a malformed name gets no skill set at all', () => {
    // Given a set whose only name is malformed
    const chosen = ['Not A Skill']

    // When the board repairs it
    const repaired = normalizeSkillSelection(chosen)

    // Then the field is cleared rather than filled with a wrong name
    expect(repaired).toBeUndefined()
  })

  it('operator saving more skills than the card allows gets the list capped', () => {
    // Given more names than one card may carry
    const many = Array.from({ length: TASK_SKILL_LIMIT + 5 }, (_, index) => `skill-${String(index)}`)

    // When the board repairs the list
    const repaired = normalizeSkillSelection(many)

    // Then the list keeps exactly the card-wide cap
    expect(repaired).toHaveLength(TASK_SKILL_LIMIT)
  })
})

describe('the wire gate', () => {
  it('operator creating a card with a malformed skill list gets the card refused', () => {
    // Given a create action whose skill list is malformed
    const envelope = parseActionEnvelope({
      requestId: 'r1',
      action: {
        kind: 'create',
        id: 'new-1',
        input: { title: 'T', description: '', prompt: 'p', skills: ['Not A Skill'] },
      },
    })

    // When the gate reads it
    const action = envelope?.action

    // Then the action never reaches the board
    expect(action).toBeUndefined()
  })

  it('operator creating a card with a well-formed skill list gets the card accepted', () => {
    // Given a create action whose skill list is well-formed
    const envelope = parseActionEnvelope({
      requestId: 'r1',
      action: {
        kind: 'create',
        id: 'new-1',
        input: { title: 'T', description: '', prompt: 'p', skills: ['dsh-doc'] },
      },
    })

    // When the gate reads it
    const action = envelope?.action

    // Then the action reaches the board
    expect(action?.kind).toBe('create')
  })

  it('operator clearing the skills of a card gets the update accepted', () => {
    // Given an update action that clears the skill list
    const envelope = parseActionEnvelope({
      requestId: 'r1',
      action: { kind: 'update', taskId: 'id-1', patch: { skills: null } },
    })

    // When the gate reads it
    const action = envelope?.action

    // Then the action reaches the board
    expect(action?.kind).toBe('update')
  })
})

describe('the ledger', () => {
  it('operator reloading a ledger with a malformed skill list gets the list repaired', () => {
    // Given a persisted card whose skill list holds a malformed name and a repeat
    const rows = parseLedger(JSON.stringify([{
      id: 'id-1',
      title: 'T',
      description: '',
      prompt: 'p',
      status: 'todo',
      createdAt: NOW,
      updatedAt: NOW,
      executions: [],
      skills: ['dsh-doc', 'Not A Skill', 'dsh-doc'],
    }]))

    // When the board reads the ledger
    const skills = rows[0]?.skills

    // Then only the well-formed name survives
    expect(skills).toEqual(['dsh-doc'])
  })

  it('operator reloading a ledger whose only skill name is malformed gets the field cleared', () => {
    // Given a persisted card whose only skill name is malformed
    const rows = parseLedger(JSON.stringify([{
      id: 'id-1',
      title: 'T',
      description: '',
      prompt: 'p',
      status: 'todo',
      createdAt: NOW,
      updatedAt: NOW,
      executions: [],
      skills: ['Not A Skill'],
    }]))

    // When the board reads the ledger
    const skills = rows[0]?.skills

    // Then the field is absent rather than empty
    expect(skills).toBeUndefined()
  })
})

describe('the create and update paths', () => {
  it('operator creating a card with a skill gets the skill stored on the card', () => {
    // Given a new card that names one skill
    const input = { title: 'T', description: '', prompt: 'p', skills: ['dsh-doc'] }

    // When the board creates the card
    const created = createTask(input, NOW, 'id-1')

    // Then the card carries the skill
    expect(created.skills).toEqual(['dsh-doc'])
  })

  it('operator creating a card without a skill gets no skill field on the card', () => {
    // Given a new card that names no skill
    const input = { title: 'T', description: '', prompt: 'p' }

    // When the board creates the card
    const created = createTask(input, NOW, 'id-1')

    // Then the card carries no skill field
    expect(created.skills).toBeUndefined()
  })

  it('operator changing the skills of a card gets the whole set replaced', () => {
    // Given a card that names one skill
    const tasks = [task({ skills: ['dsh-doc'] })]

    // When the board applies another set
    const replaced = applyUpdateTask(tasks, 'id-1', { skills: ['brainstorming'] }, NOW)

    // Then the card carries only the new set
    expect(replaced[0]?.skills).toEqual(['brainstorming'])
  })

  it('operator clearing the skills of a card gets the field cleared', () => {
    // Given a card that names one skill
    const tasks = [task({ skills: ['dsh-doc'] })]

    // When the board applies an explicit null
    const cleared = applyUpdateTask(tasks, 'id-1', { skills: null }, NOW)

    // Then the card carries no skill field
    expect(cleared[0]?.skills).toBeUndefined()
  })

  it('operator saving a malformed skill name gets it dropped instead of stored', () => {
    // Given a card that names one skill
    const tasks = [task({ skills: ['dsh-doc'] })]

    // When the board applies a malformed name
    const patched = applyUpdateTask(tasks, 'id-1', { skills: ['Not A Skill'] as string[] }, NOW)

    // Then the card carries no skill field
    expect(patched[0]?.skills).toBeUndefined()
  })
})

describe('the run prompt', () => {
  it('operator running a card that names no skill gets a prompt without any skill', () => {
    // Given a card that names no skill
    const card = task()

    // When the board builds the run prompt
    const prompt = promptText(card)

    // Then the prompt is the card's own text and nothing else
    expect(prompt).toBe('do it')
  })

  it('operator running a card with skills gets every skill named with the tool to load it', () => {
    // Given a card that names two skills
    const card = task({ skills: ['dsh-doc', 'brainstorming'] })

    // When the board builds the run prompt
    const prompt = promptText(card)

    // Then both skills are named and the run is told to load them before it acts
    expect(prompt).toContain('dsh-doc')
    expect(prompt).toContain('brainstorming')
    expect(prompt).toContain('skill` tool')
    expect(prompt).toContain('BEFORE you act')
  })

  it('operator running a card with a skill gets the instruction in the board block after the card body', () => {
    // Given a card that names one skill
    const card = task({ skills: ['dsh-doc'] })

    // When the board builds the run prompt
    const prompt = promptText(card)

    // Then the card's own text opens the prompt and the skill instruction
    // stands after it, under the board block header
    expect(prompt.indexOf('do it')).toBe(0)
    expect(prompt.indexOf('dsh-doc')).toBeGreaterThan(prompt.indexOf('Task board instructions for this run'))
  })
})

describe('the roster the dropdown offers', () => {
  it('operator opening the dropdown gets the well-formed entries sorted by name', () => {
    // Given a roster read that holds a repeat and a malformed name
    const raw = [
      { name: 'brainstorming', description: 'b', modelInvocable: true },
      { name: 'dsh-doc', description: 'd', modelInvocable: false },
      { name: 'brainstorming', description: 'again' },
      { name: 'Not A Skill' },
    ]

    // When the board repairs the roster
    const roster = normalizeSkillCatalog(raw)

    // Then the roster holds the two well-formed names
    expect(roster).toEqual([
      { name: 'brainstorming', description: 'b', modelInvocable: true },
      { name: 'dsh-doc', description: 'd', modelInvocable: false },
    ])
  })

  it('operator reading a roster that is not a list gets an empty dropdown', () => {
    // Given a roster answer that is not a list
    const raw = undefined

    // When the board repairs the roster
    const roster = normalizeSkillCatalog(raw)

    // Then the dropdown is empty
    expect(roster).toEqual([])
  })

  it('operator sending a skill list to the board gets only a well-formed list accepted', () => {
    // Given three candidate lists
    const candidates = [['dsh-doc'], [], ['Not A Skill'], undefined]

    // When the gate reads each of them
    const accepted = candidates.filter(isSkillSelectionList)

    // Then only the well-formed list is accepted
    expect(accepted).toEqual([['dsh-doc']])
  })
})

describe('the roster read on the Host', () => {
  it('operator on a deployment without a skill registry gets no roster at all', async () => {
    // Given a deployment that serves no skill registry
    const registry = undefined

    // When the board reads the roster
    const roster = await readSkillCatalog(registry, undefined)

    // Then there is no roster to offer
    expect(roster).toBeUndefined()
  })

  it('operator on a deployment with a preset gets the roster read in the scope of that preset', async () => {
    // Given a registry that answers a roster and a preset whose scope is borrowed
    const disposed: string[] = []
    const seen: Array<{ cwd?: string; scope?: unknown }> = []
    const registry = {
      list: async (options?: { cwd?: string; scope?: unknown }) => {
        seen.push(options ?? {})
        return [{ name: 'dsh-doc', description: 'Facts about DSH', invocation: { modelInvocable: true } }]
      },
    }
    const presets = {
      acquireScope: async (id?: string) => ({
        key: `scope:${id ?? 'default'}`,
        [Symbol.asyncDispose]: async () => { disposed.push(id ?? 'default') },
      }),
    }

    // When the board reads the roster for a project and a preset
    const roster = await readSkillCatalog(registry, presets, { cwd: '/repo', mode: 'standard' })

    // Then the roster holds the skill, read in the scope of the preset
    expect(roster).toEqual([{ name: 'dsh-doc', description: 'Facts about DSH', modelInvocable: true }])
    expect(seen[0]?.cwd).toBe('/repo')
    expect(seen[0]?.scope).toBe('scope:standard')
    // And the borrowed scope is given back
    expect(disposed).toEqual(['standard'])
  })

  it('operator on a deployment whose preset is gone gets the global roster instead of an error', async () => {
    // Given a registry and a preset registry that cannot hand out the scope
    const seen: Array<{ cwd?: string; scope?: unknown }> = []
    const registry = {
      list: async (options?: { cwd?: string; scope?: unknown }) => {
        seen.push(options ?? {})
        return [{ name: 'dsh-doc', description: '', invocation: { modelInvocable: true } }]
      },
    }
    const presets = {
      acquireScope: async () => { throw new Error('no such preset') },
    }

    // When the board reads the roster
    const roster = await readSkillCatalog(registry, presets, { mode: 'gone' })

    // Then the roster holds the global layer and the read did not fail
    expect(roster).toHaveLength(1)
    expect(seen[0]?.scope).toBeUndefined()
  })

  it('operator on a deployment with a skill the model may not load gets that skill out of the dropdown', async () => {
    // Given a registry that serves one loadable and one model-forbidden skill
    const registry = {
      list: async () => [
        { name: 'dsh-doc', description: '', invocation: { modelInvocable: true } },
        { name: 'manual-only', description: '', invocation: { modelInvocable: false } },
      ],
    }

    // When the board reads the roster
    const roster = await readSkillCatalog(registry, undefined)

    // Then only the loadable skill is offered
    expect(roster?.map(entry => entry.name)).toEqual(['dsh-doc'])
  })
})
