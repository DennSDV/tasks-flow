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

describe('project selection storage', () => {
  it('reports "no choice" for a browser that never chose', () => {
    expect(readSelectedProjects(fakeStorage())).toBeUndefined()
  })

  it('falls back to "no choice" for a malformed value', () => {
    expect(readSelectedProjects(fakeStorage('not json'))).toBeUndefined()
    expect(readSelectedProjects(fakeStorage('{"a":1}'))).toBeUndefined()
    expect(readSelectedProjects(fakeStorage('[1,2]'))).toEqual([])
  })

  it('reads back the written choice', () => {
    const storage = fakeStorage()
    writeSelectedProjects(storage, ['w2', 'w1'])
    expect(storage.getItem(SELECTED_PROJECTS_KEY)).toBe('["w2","w1"]')
    expect(readSelectedProjects(storage)).toEqual(['w2', 'w1'])
  })

  it('loses only the choice when the browser refuses to store it', () => {
    const storage = {
      getItem: () => null,
      setItem: () => { throw new Error('quota exceeded') },
    }
    expect(() => { writeSelectedProjects(storage, ['w1']) }).not.toThrow()
  })
})

describe('project selection resolution', () => {
  it('shows every known project when nothing was chosen', () => {
    expect(resolveSelectedProjects(undefined, ['w1', 'w2'])).toEqual(['w1', 'w2'])
  })

  it('keeps the chosen projects in the order the Host published them', () => {
    expect(resolveSelectedProjects(['w2', 'w1'], ['w1', 'w2'])).toEqual(['w1', 'w2'])
  })

  it('drops a project the Host does not publish any more', () => {
    expect(resolveSelectedProjects(['w1', 'gone'], ['w1', 'w2'])).toEqual(['w1'])
  })

  it('falls back to every project when the choice names nothing known', () => {
    expect(resolveSelectedProjects(['gone'], ['w1', 'w2'])).toEqual(['w1', 'w2'])
  })

  it('shows nothing to partition while the Host publishes no project', () => {
    expect(resolveSelectedProjects(undefined, [])).toEqual([])
  })
})

describe('project selection toggling', () => {
  it('ticks and unticks a project', () => {
    expect(toggleProject(['w1'], 'w2')).toEqual(['w1', 'w2'])
    expect(toggleProject(['w1', 'w2'], 'w1')).toEqual(['w2'])
  })

  it('keeps the last ticked project ticked', () => {
    expect(toggleProject(['w1'], 'w1')).toEqual(['w1'])
  })
})

describe('project selection against a card', () => {
  const known = new Set(['w1', 'w2'])

  it('shows the card of a shown project', () => {
    expect(matchesProjectSelection('w1', new Set(['w1']), known)).toBe(true)
    expect(matchesProjectSelection('w2', new Set(['w1']), known)).toBe(false)
  })

  it('shows every card while no project is partitioned', () => {
    expect(matchesProjectSelection('w2', new Set(), known)).toBe(true)
  })

  it('keeps a card of a project the Host never published', () => {
    expect(matchesProjectSelection('unknown', new Set(['w1']), known)).toBe(true)
  })

  it('keeps a card that belongs to no project at all', () => {
    expect(matchesProjectSelection(undefined, new Set(['w1']), known)).toBe(true)
  })
})
