/**
 * Project partition rules: how the board reads, stores and resolves the
 * projects it shows, and which cards a partition may hide.
 */
import { describe, expect, it } from 'vitest'
import {
  matchesProjectSelection,
  readSelectedProjects,
  resolveSelectedProjects,
  SELECTED_PROJECTS_KEY,
  toggleProject,
  writeSelectedProjects,
} from '../src/client/board/project-selection.ts'

/** A browser-storage stand-in that keeps the written value in memory. */
function fakeStorage(initial?: string): { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void } {
  let value = initial ?? null
  return {
    getItem: () => value,
    setItem: (_key, next) => { value = next },
  }
}

describe('the stored project choice', () => {
  it('operator meets no choice on a browser that never chose', () => {
    // Given a browser that never made a choice
    // When the board reads the stored choice
    const stored = readSelectedProjects(fakeStorage())

    // Then the board reads it as "nothing was chosen"
    expect(stored).toBeUndefined()
  })

  it('operator meets no choice when the stored value cannot be read', () => {
    // Given a browser whose stored choice is not readable
    // When the board reads it
    const broken = readSelectedProjects(fakeStorage('not json'))
    const notAList = readSelectedProjects(fakeStorage('{"a":1}'))

    // Then both readings fall back to "nothing was chosen"
    expect(broken).toBeUndefined()
    expect(notAList).toBeUndefined()
  })

  it('operator meets the projects that are not names', () => {
    // Given a stored choice that is a list of things that are not project ids
    // When the board reads it
    const stored = readSelectedProjects(fakeStorage('[1,2]'))

    // Then no project id survives the reading
    expect(stored).toEqual([])
  })

  it('operator finds the same choice again after a reload', () => {
    // Given a choice of two projects
    const storage = fakeStorage()
    writeSelectedProjects(storage, ['w2', 'w1'])

    // When the browser is read again
    const stored = readSelectedProjects(storage)

    // Then it holds exactly those projects, in the order they were written
    expect(storage.getItem(SELECTED_PROJECTS_KEY)).toBe('["w2","w1"]')
    expect(stored).toEqual(['w2', 'w1'])
  })

  it('operator loses only the choice when the browser refuses to store it', () => {
    // Given a browser that refuses to store anything
    const storage = {
      getItem: () => null,
      setItem: () => { throw new Error('quota exceeded') },
    }

    // When the board tries to write the choice
    // Then nothing breaks: the board keeps working with the choice in memory
    expect(() => { writeSelectedProjects(storage, ['w1']) }).not.toThrow()
  })
})

describe('the projects the board shows', () => {
  it('operator sees every known project when nothing was chosen', () => {
    // Given no stored choice and two known projects
    // When the board resolves the choice
    const shown = resolveSelectedProjects(undefined, ['w1', 'w2'])

    // Then both projects are on screen
    expect(shown).toEqual(['w1', 'w2'])
  })

  it('operator sees the chosen projects in the order the Host published them', () => {
    // Given a choice of two projects in the reverse order
    // When the board resolves the choice
    const shown = resolveSelectedProjects(['w2', 'w1'], ['w1', 'w2'])

    // Then the Host's own order wins
    expect(shown).toEqual(['w1', 'w2'])
  })

  it('operator loses the project that the Host does not publish any more', () => {
    // Given a choice that names a project the Host no longer publishes
    // When the board resolves the choice
    const shown = resolveSelectedProjects(['w1', 'gone'], ['w1', 'w2'])

    // Then only the published project stays on screen
    expect(shown).toEqual(['w1'])
  })

  it('operator sees every project when the choice names nothing known', () => {
    // Given a choice that names no project the Host publishes
    // When the board resolves the choice
    const shown = resolveSelectedProjects(['gone'], ['w1', 'w2'])

    // Then the board shows every project instead of nothing
    expect(shown).toEqual(['w1', 'w2'])
  })

  it('operator meets no project to partition while the Host publishes none', () => {
    // Given a Host that published no project at all
    // When the board resolves the choice
    const shown = resolveSelectedProjects(undefined, [])

    // Then there is nothing to partition yet
    expect(shown).toEqual([])
  })
})

describe('the ticked projects', () => {
  it('operator ticks a project and unticks it again', () => {
    // Given a board that shows one project
    // When the operator ticks a second one and unticks the first one
    const ticked = toggleProject(['w1'], 'w2')
    const unticked = toggleProject(ticked, 'w1')

    // Then the second one is on screen and the first one is off it
    expect(ticked).toEqual(['w1', 'w2'])
    expect(unticked).toEqual(['w2'])
  })

  it('operator cannot untick the last ticked project', () => {
    // Given a board that shows exactly one project
    // When the operator unticks it
    const next = toggleProject(['w1'], 'w1')

    // Then it stays ticked: a board without a project would show no cards
    expect(next).toEqual(['w1'])
  })
})

describe('a card against the ticked projects', () => {
  const known = new Set(['w1', 'w2'])

  it('operator sees the card of a project on the board', () => {
    // Given a board that shows the first project
    // When the card of that project is looked at
    const shown = matchesProjectSelection('w1', new Set(['w1']), known)

    // Then the card is on the board
    expect(shown).toBe(true)
  })

  it('operator does not see the card of another project', () => {
    // Given a board that shows the first project
    // When the card of the second project is looked at
    const shown = matchesProjectSelection('w2', new Set(['w1']), known)

    // Then the card is off the board
    expect(shown).toBe(false)
  })

  it('operator sees every card while no project is partitioned', () => {
    // Given a board that partitions no project at all
    // When a card of any project is looked at
    const shown = matchesProjectSelection('w2', new Set(), known)

    // Then the card is on the board
    expect(shown).toBe(true)
  })

  it('operator sees the card of a project the Host never published', () => {
    // Given a board that shows the first project
    // When the card of a workspace the Host never published is looked at
    const shown = matchesProjectSelection('unknown', new Set(['w1']), known)

    // Then the card is on the board: the partition never loses a card
    expect(shown).toBe(true)
  })

  it('operator sees the card that belongs to no project at all', () => {
    // Given a board that shows the first project
    // When a card without a workspace is looked at
    const shown = matchesProjectSelection(undefined, new Set(['w1']), known)

    // Then the card is on the board: the partition never loses a card
    expect(shown).toBe(true)
  })
})
