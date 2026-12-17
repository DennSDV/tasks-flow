/**
 * The extended knowledge-graph guidance reaches the conversations the board
 * opened, and no others.
 *
 * The graphify plugin adds its own decision policy to every session of every
 * workspace — that is the plugin's own wording and it stays where the plugin
 * put it. The extended guidance (the graph comes before the first file read,
 * and what the graph costs to keep fresh) was a local patch of the installed
 * copy of that plugin, so it reached every session on the machine. The board
 * now owns the wording and hands it to its own runs.
 *
 * These tests pin the audience of the guidance and the wording of it: the
 * wording is a checksum, because a run that navigates by the graph must be
 * told exactly what the runs that used to receive the guidance everywhere were
 * told.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BoardSessionRegistry,
  GRAPHIFY_BOARD_GUIDANCE,
  GRAPHIFY_GUIDANCE_SECTION_NAME,
  GRAPHIFY_GUIDANCE_SECTION_ORDER,
  graphifyGuidanceProvider,
} from '../src/core/graphify-guidance.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { startExecution, type TaskRecord } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

/** The checksum of the wording the local plugin patch used to inject everywhere. */
const GUIDANCE_SHA256 = '26627859b364aac23917bfa188a25b8045a065defc56f4b39b385a54742d26a0'

/** The plugin's own policy, the wording that stays with the plugin. */
const PLUGIN_POLICY_MARKERS = [
  '## Graphify Knowledge Graph & Decision Policy',
  '### Decision Policy: When to use Graphify',
  '### Authoritative Source Principle',
  '### Session Reports & Diagnostics',
]

/** A tool registry that serves the graph tools. */
function graphTools() {
  return { get: (name: string) => name === 'query_graph' ? { name } : undefined }
}

/** A task record with no executions. */
function card(): TaskRecord {
  return {
    id: 'card-1',
    number: 1,
    type: 'task',
    title: 'A card',
    description: 'd',
    prompt: 'p',
    createdAt: NOW,
    updatedAt: NOW,
    executions: [],
  } as unknown as TaskRecord
}

describe('the board knowledge-graph guidance', () => {
  it('carries the wording of the patch that used to reach every session', () => {
    // The wording is not ours to change: a run must be told what every other
    // run was told.
    expect(createHash('sha256').update(GRAPHIFY_BOARD_GUIDANCE, 'utf8').digest('hex')).toBe(GUIDANCE_SHA256)
    expect(GRAPHIFY_BOARD_GUIDANCE).toContain('### Mandatory: Query the Graph Before Reading Files')
    expect(GRAPHIFY_BOARD_GUIDANCE).toContain('### Freshness and Cost')
  })

  it('does not carry the graphify plugin\'s own policy', () => {
    // The plugin's own instruction stays with the plugin: the board's section
    // must not duplicate it and must not replace it.
    for (const marker of PLUGIN_POLICY_MARKERS) {
      expect(GRAPHIFY_BOARD_GUIDANCE).not.toContain(marker)
    }
  })

  it('reaches a session the board opened', () => {
    // Given a board that opened one session
    const sessions = new BoardSessionRegistry()
    sessions.mark('session-board')

    // When the prompt of that session is assembled
    const text = graphifyGuidanceProvider(id => sessions.has(id), graphTools)({ session: { id: 'session-board' } })

    // Then the session reads the detailed guidance
    expect(text).toBe(GRAPHIFY_BOARD_GUIDANCE)
  })

  it('reaches no session outside the board', () => {
    // Given a board that opened one session
    const sessions = new BoardSessionRegistry()
    sessions.mark('session-board')

    // When the prompt of another conversation is assembled
    const text = graphifyGuidanceProvider(id => sessions.has(id), graphTools)({ session: { id: 'session-elsewhere' } })

    // Then it reads nothing of the board's: the plugin's own policy is all it has
    expect(text).toBe('')
  })

  it('reaches no assembly without a session', () => {
    const sessions = new BoardSessionRegistry()
    const text = graphifyGuidanceProvider(id => sessions.has(id), graphTools)({})
    expect(text).toBe('')
  })

  it('is withdrawn from a board session whose graph tools are gone', () => {
    // Given a deployment that serves no graph tool
    const sessions = new BoardSessionRegistry()
    sessions.mark('session-board')
    const empty = { get: () => undefined }

    // When the prompt of that session is assembled
    const text = graphifyGuidanceProvider(id => sessions.has(id), () => empty)({ session: { id: 'session-board' } })

    // Then it reads no guidance for tools it cannot call
    expect(text).toBe('')
  })

  it('keeps the guidance when the tool registry cannot be read', () => {
    // Given a deployment that serves no tool registry at all
    const sessions = new BoardSessionRegistry()
    sessions.mark('session-board')

    // When the prompt of that session is assembled
    const text = graphifyGuidanceProvider(id => sessions.has(id), () => undefined)({ session: { id: 'session-board' } })

    // Then the guidance stays: an unreadable registry is not proof the tools are gone
    expect(text).toBe(GRAPHIFY_BOARD_GUIDANCE)
  })

  it('is admitted under a name and an order of its own', () => {
    expect(GRAPHIFY_GUIDANCE_SECTION_NAME).toBe('plugin:tasks-flow:graphify-guidance')
    // Directly after the graphify plugin's own policy section (order 250).
    expect(GRAPHIFY_GUIDANCE_SECTION_ORDER).toBe(251)
  })
})

describe('the board sessions the ledger knows', () => {
  it('owns the session a card run used and no other', () => {
    // Given a ledger with one card whose run used one session
    const ledger = new HostTaskLedger(mkdtempSync(join(tmpdir(), 'dsh-graphify-guidance-')), () => NOW)
    ledger.saveTaskRecord(startExecution(card(), NOW, 'exec-1').task)
    ledger.attachSession('card-1', 'exec-1', 'session-board')

    // Then the ledger knows that session as the board's own
    expect(ledger.ownsSession('session-board')).toBe(true)
    // And a conversation the operator opened is not the board's
    expect(ledger.ownsSession('session-elsewhere')).toBe(false)
    expect(ledger.ownsSession('')).toBe(false)
  })
})
