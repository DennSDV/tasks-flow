/**
 * The staged tunnel binary is a console program, and the readiness probe
 * starts it on a GUI-launched host. A probe that opens a console window lands
 * on top of whatever the user is doing — and a user who closes that window by
 * accident kills the probe.
 *
 * The case below reads the options the probe started the binary with through
 * the documented spawn seam: no module graph is patched, and no binary runs.
 */
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { binaryRuns, type SpawnImpl } from '../src/host/tunnel.ts'
import type { ChildProcess, SpawnOptions } from 'node:child_process'

/** One recorded spawn: what was started, and with which options. */
interface RecordedSpawn {
  command: string
  args: readonly string[]
  options: SpawnOptions
}

/** A child that exits successfully right away: the probe reads options, not output. */
function exitingChild(): ChildProcess {
  const emitter = Object.assign(new EventEmitter(), {
    pid: 4242,
    kill: () => true,
    unref: () => emitter,
  })
  setImmediate(() => { emitter.emit('exit', 0, null) })
  return emitter as unknown as ChildProcess
}

/** A spawn seam that records the call and returns a child that exits cleanly. */
function recordingSpawn(recorded: RecordedSpawn[]): SpawnImpl {
  return (command: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    recorded.push({ command, args, options })
    return exitingChild()
  }
}

describe('hidden console windows', () => {
  it('operator gets a tunnel binary probe without a console window over the desktop', async () => {
    // Given a staged tunnel binary the probe has to start
    const recorded: RecordedSpawn[] = []

    // When the probe runs it
    const ran = await binaryRuns('/opt/cloudflared/cloudflared', recordingSpawn(recorded))

    // Then the probe succeeded and the binary was started with the window hidden
    expect(ran).toBe(true)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]?.options.windowsHide).toBe(true)
  })
})
