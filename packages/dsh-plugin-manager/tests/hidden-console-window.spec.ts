/**
 * Every console process this package starts must start without a window.
 *
 * The CLI, the relaunch helper and the replaced host are all console programs.
 * A GUI-launched DSH host spawning one without a hidden window raises a console
 * window that lands on top of whatever the user is doing, and that the user can
 * close by accident — which kills the run (the CLI job, the pending restart).
 *
 * The cases below read the options a child was started with through the
 * documented spawn seams: no module graph is patched, and no child is started.
 */
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { spawnDsh, type SpawnImpl } from '../src/host/gateway.ts'
import { startRelaunchHelper } from '../src/host/restart.ts'
import type { ChildProcess, SpawnOptions } from 'node:child_process'

/** One recorded spawn: what was started, and with which options. */
interface RecordedSpawn {
  command: string
  args: readonly string[]
  options: SpawnOptions
}

/** A child that never runs: the cases below read options, not behaviour. */
function fakeChild(): ChildProcess {
  const emitter = Object.assign(new EventEmitter(), {
    pid: 4242,
    kill: () => true,
    unref: () => emitter,
  })
  return emitter as unknown as ChildProcess
}

/** A spawn seam that records the call and returns a child that never exits. */
function recordingSpawn(recorded: RecordedSpawn[]): SpawnImpl {
  return (command: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    recorded.push({ command, args, options })
    return fakeChild()
  }
}

describe('hidden console windows', () => {
  it('operator gets a CLI run without a console window over the desktop', () => {
    // Given a CLI path the gateway has to spawn
    const recorded: RecordedSpawn[] = []

    // When the gateway starts it
    spawnDsh('/opt/dsh/bin/dsh', ['--version'], {}, recordingSpawn(recorded))

    // Then the child was started with the window hidden
    expect(recorded).toHaveLength(1)
    expect(recorded[0]?.options.windowsHide).toBe(true)
  })

  it.skipIf(process.platform !== 'win32')('operator gets a Windows shim run without a console window over the desktop', () => {
    // Given a Windows npm shim, whose execution goes through cmd.exe
    const recorded: RecordedSpawn[] = []

    // When the gateway starts it
    spawnDsh('C:\\npm\\dsh.cmd', ['--version'], { ComSpec: 'C:\\Windows\\System32\\cmd.exe' }, recordingSpawn(recorded))

    // Then the cmd.exe child was started with the window hidden
    expect(recorded).toHaveLength(1)
    expect(recorded[0]?.command).toContain('cmd.exe')
    expect(recorded[0]?.options.windowsHide).toBe(true)
  })

  it('operator gets a restart helper without a console window over the desktop', () => {
    // Given a pending restart whose helper has to start detached
    const dir = mkdtempSync(join(tmpdir(), 'plugin-manager-hidden-window-'))
    const recorded: RecordedSpawn[] = []

    try {
      // When the helper starts
      const started = startRelaunchHelper(
        { execPath: '/usr/local/bin/node', argv: ['web'], cwd: dir, env: process.env },
        join(dir, 'restart.log'),
        { spawn: recordingSpawn(recorded) },
      )

      // Then it was started with the window hidden, and it did start
      expect(started).toBe(true)
      expect(recorded).toHaveLength(1)
      expect(recorded[0]?.options.windowsHide).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
