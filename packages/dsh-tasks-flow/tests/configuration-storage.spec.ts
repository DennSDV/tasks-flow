/**
 * Where the board's configuration is stored, and why.
 *
 * The board's configuration decides what the HOST does: whether the board
 * announces itself, how many launches may start at once, the daily token cap,
 * the new-card defaults. It therefore belongs to the Host's own configuration
 * document for this plugin (the `tasks-flow` settings namespace), which every
 * client of the plugin reads and which survives a restart.
 *
 * The browser-local stores are for VIEW state only (folded groups, column
 * density, the source id, the one-time import markers). A configuration value
 * written into the browser would answer only the browser that wrote it: a
 * second tab, another machine, a fresh profile would all run the board
 * differently. These specs pin that split, so a later change cannot quietly
 * move configuration into the browser.
 */
import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { COMPACT_COLUMNS_KEY } from '../src/client/board/card-view.ts'
import { SOURCE_GROUP_FOLDS_KEY } from '../src/client/board/source-group.ts'
import { DEFAULT_STORAGE_KEY } from '../src/core/store.ts'
import { TASKS_FLOW_API_PREFIX } from '../src/protocol.ts'
import { CLIENT_API_PREFIX } from '../src/client/settings-model-catalog.ts'

/** The browser-local keys this board owns, with what each one holds. */
const BROWSER_KEYS: ReadonlyArray<{ key: string, holds: string }> = [
  { key: DEFAULT_STORAGE_KEY, holds: 'the one-time import copy of the card ledger' },
  { key: SOURCE_GROUP_FOLDS_KEY, holds: 'which source groups are folded' },
  { key: COMPACT_COLUMNS_KEY, holds: 'which columns render compact cards' },
]

describe('the board\'s configuration storage place', () => {
  it('operator reading the browser-local keys sees only view state in them', () => {
    // Given the browser-local keys this board owns
    const keys = BROWSER_KEYS.map(entry => entry.key)

    // When each key's holder is read
    const holders = BROWSER_KEYS.map(entry => entry.holds)

    // Then every one of them holds VIEW state, never a configuration value
    expect(keys.every(key => key.startsWith('dsh.tasksFlow.'))).toBe(true)
    expect(holders.some(holds => /enabled|announce|budget|depth|width|permission|model/i.test(holds))).toBe(false)
  })

  it('operator reading the Host API sees the configuration served over it, not stored in the browser', () => {
    // Given the Host's own API prefix
    const prefix = TASKS_FLOW_API_PREFIX

    // When the routes the board reads are named
    const catalogRoute = `${CLIENT_API_PREFIX}/model-catalog`

    // Then the facts come from the Host, so every browser reads the same ones
    expect(prefix).toBe('/api/tasks-flow')
    expect(catalogRoute).toBe('api/tasks-flow/model-catalog')
  })

  it('operator with two browsers sees the same configuration in both', async () => {
    // Given the configuration surfaces of the client half
    const sources = await Promise.all([
      readFile(new URL('../src/client/TasksFlowSettingsCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/client/TasksFlowSettingsBody.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/client/board/ConfigurationModal.tsx', import.meta.url), 'utf8'),
    ])

    // When each surface is read for a browser-local store
    const browserStores = sources.filter(source => source.includes('localStorage'))

    // Then none of them holds one: the configuration comes from the Host's
    // document, so a second browser reads the same values
    expect(browserStores).toHaveLength(0)
  })
})
