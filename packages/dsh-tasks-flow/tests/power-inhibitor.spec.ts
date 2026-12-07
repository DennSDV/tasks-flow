import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { LINUX_HELPER, PowerInhibitor, WINDOWS_HELPER, type SpawnLike } from '../src/power-inhibitor.ts'

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stdin = { end: vi.fn() }
  exitCode: number | null = null
  kill = vi.fn((_signal?: string) => true)
}

function child(): ChildProcess & FakeChild {
  return new FakeChild() as unknown as ChildProcess & FakeChild
}

describe('PowerInhibitor', () => {
  it('aggregates zero to one to many to zero reasons into one macOS helper', () => {
    const spawned: Array<{ file: string; args: readonly string[]; child: ChildProcess & FakeChild }> = []
    const spawn: SpawnLike = (file, args) => {
      const process = child()
      spawned.push({ file, args, child: process })
      return process
    }
    const power = new PowerInhibitor({ platform: 'darwin', pid: 42, spawn })
    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    power.setEnabled(true)
    expect(power.snapshot().phase).toBe('idle')
    power.updateReasons({ runningTasks: 1, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    spawned[0].child.emit('spawn')
    expect(spawned).toHaveLength(1)
    expect(spawned[0].file).toBe('/usr/bin/caffeinate')
    expect(spawned[0].args).toEqual(['-i', '-w', '42'])
    expect(spawned[0].args).not.toContain('-d')
    expect(power.snapshot().phase).toBe('active')
    power.updateReasons({ runningTasks: 3, pendingLaunches: 0, armedSchedules: 2, sessionStateKnown: true })
    expect(spawned).toHaveLength(1)
    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    expect(spawned[0].child.kill).toHaveBeenCalledWith('SIGTERM')
    expect(power.snapshot().phase).toBe('idle')
  })

  it('protects unknown session state and uses only the Windows system-required flag', () => {
    let invocation: { file: string; args: readonly string[] } | undefined
    const process = child()
    const power = new PowerInhibitor({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      spawn: ((file, args) => { invocation = { file, args }; return process }) as SpawnLike,
    })
    power.setEnabled(true)
    expect(invocation?.file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(invocation?.args.at(-1)).toBe(WINDOWS_HELPER)
    expect(WINDOWS_HELPER).toContain("ToUInt32('80000000', 16)")
    expect(WINDOWS_HELPER).toContain('0x00000001')
    expect(WINDOWS_HELPER).not.toContain('DISPLAY_REQUIRED')
    expect(WINDOWS_HELPER).not.toContain('AWAYMODE')
    process.stdout.emit('data', Buffer.from('READY\n'))
    expect(power.snapshot().phase).toBe('active')
    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    expect(process.stdin.end).toHaveBeenCalledOnce()
  })

  it('backs off after helper failure and never spawns on unsupported platforms', () => {
    const delays: number[] = []
    const callbacks: Array<() => void> = []
    const children: Array<ChildProcess & FakeChild> = []
    const spawn: SpawnLike = () => {
      const process = child()
      children.push(process)
      return process
    }
    const timer = ((fn: () => void, delay?: number) => {
      callbacks.push(fn)
      delays.push(delay ?? 0)
      return callbacks.length as unknown as ReturnType<typeof setTimeout>
    }) as typeof setTimeout
    const power = new PowerInhibitor({ platform: 'darwin', spawn, setTimeout: timer })
    power.setEnabled(true)
    children[0].emit('error', new Error('boom'))
    expect(power.snapshot().phase).toBe('error')
    expect(delays).toEqual([1000])
    callbacks[0]()
    expect(children).toHaveLength(2)

    const unsupportedSpawn = vi.fn()
    const unsupported = new PowerInhibitor({ platform: 'freebsd', spawn: unsupportedSpawn as SpawnLike })
    unsupported.setEnabled(true)
    expect(unsupported.snapshot().phase).toBe('unsupported')
    expect(unsupportedSpawn).not.toHaveBeenCalled()
  })

  it('keeps backing off when a spawned macOS helper exits before it is stable', () => {
    const delays: number[] = []
    const callbacks: Array<() => void> = []
    const children: Array<ChildProcess & FakeChild> = []
    const timer = ((fn: () => void, delay?: number) => {
      callbacks.push(fn)
      delays.push(delay ?? 0)
      return callbacks.length as unknown as ReturnType<typeof setTimeout>
    }) as typeof setTimeout
    const power = new PowerInhibitor({
      platform: 'darwin',
      spawn: (() => {
        const process = child()
        children.push(process)
        return process
      }) as SpawnLike,
      setTimeout: timer,
      clearTimeout: vi.fn(),
    })

    power.setEnabled(true)
    children[0].emit('spawn')
    children[0].emit('exit', 1, null)
    expect(delays).toEqual([30_000, 1_000])

    callbacks[1]()
    children[1].emit('spawn')
    children[1].emit('exit', 1, null)
    expect(delays).toEqual([30_000, 1_000, 30_000, 2_000])
    power.dispose()
  })

  it('clears a stale helper error when protection is no longer requested', () => {
    const process = child()
    const power = new PowerInhibitor({ platform: 'darwin', spawn: (() => process) as SpawnLike })
    power.setEnabled(true)
    process.emit('error', new Error('boom'))
    expect(power.snapshot().lastError).toBe('boom')

    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    expect(power.snapshot().phase).toBe('idle')
    expect(power.snapshot().lastError).toBeUndefined()
    power.dispose()
  })

  it('notifies subscribers when an asynchronous helper becomes ready', () => {
    const process = child()
    const power = new PowerInhibitor({ platform: 'darwin', spawn: (() => process) as SpawnLike })
    const phases: string[] = []
    power.subscribe(() => { phases.push(power.snapshot().phase) })
    power.setEnabled(true)
    process.emit('spawn')
    expect(phases).toContain('acquiring')
    expect(phases.at(-1)).toBe('active')
    power.dispose()
  })

  it('refuses a relative Windows SystemRoot instead of searching from the current directory', () => {
    const spawn = vi.fn()
    const power = new PowerInhibitor({ platform: 'win32', env: { SystemRoot: 'Windows' }, spawn: spawn as SpawnLike })
    power.setEnabled(true)
    expect(power.snapshot().phase).toBe('error')
    expect(power.snapshot().lastError).toContain('absolute')
    expect(spawn).not.toHaveBeenCalled()
    power.dispose()
  })

  it('uses only a fixed systemd idle inhibitor on Linux and releases it through stdin', () => {
    let invocation: { file: string; args: readonly string[] } | undefined
    const process = child()
    const power = new PowerInhibitor({
      platform: 'linux',
      exists: path => path === '/usr/bin/systemd-inhibit',
      spawnSync: () => ({ status: 0, error: undefined }),
      execPath: '/usr/bin/node',
      spawn: ((file, args) => { invocation = { file, args }; return process }) as SpawnLike,
    })
    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 1, sessionStateKnown: true })
    power.setEnabled(true)
    expect(invocation?.file).toBe('/usr/bin/systemd-inhibit')
    expect(invocation?.args).toEqual([
      '--what=idle',
      '--who=DSH tasks-flow board',
      '--why=tasks-flow cards are running or schedules are armed',
      '--mode=block',
      '--',
      '/usr/bin/node',
      '-e',
      LINUX_HELPER,
    ])
    expect(invocation?.args).not.toContain('--what=sleep')
    process.stdout.emit('data', Buffer.from('READY\n'))
    expect(power.snapshot().phase).toBe('active')
    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    expect(process.stdin.end).toHaveBeenCalledOnce()
  })

  it('reports Linux without systemd-inhibit as unsupported without searching PATH', () => {
    const spawn = vi.fn()
    const power = new PowerInhibitor({ platform: 'linux', exists: () => false, spawn: spawn as SpawnLike })
    power.setEnabled(true)
    expect(power.snapshot().phase).toBe('unsupported')
    expect(spawn).not.toHaveBeenCalled()
    power.dispose()
  })

  it('reports Linux without a working logind connection as unsupported', () => {
    const spawn = vi.fn()
    const probe = vi.fn(() => ({ status: 1, error: undefined }))
    const power = new PowerInhibitor({
      platform: 'linux',
      exists: path => path === '/usr/bin/systemd-inhibit',
      spawn: spawn as SpawnLike,
      spawnSync: probe,
    })
    power.setEnabled(true)
    expect(power.snapshot().phase).toBe('unsupported')
    expect(probe).toHaveBeenCalledWith('/usr/bin/systemd-inhibit', ['--list', '--no-pager'], {
      stdio: 'ignore',
      timeout: 2_000,
      windowsHide: true,
    })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('ignores a stale helper READY or error after its protection reason is released', () => {
    const first = child()
    const second = child()
    const spawn = vi.fn()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second)
    const power = new PowerInhibitor({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, spawn })
    power.setEnabled(true)
    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    first.stdout.emit('data', Buffer.from('READY\n'))
    first.emit('error', new Error('late failure'))
    expect(power.snapshot().phase).toBe('idle')

    power.updateReasons({ runningTasks: 1, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    second.stdout.emit('data', Buffer.from('READY\n'))
    expect(power.snapshot().phase).toBe('active')
    first.emit('exit', 1, null)
    expect(power.snapshot().phase).toBe('active')
    power.dispose()
  })

  it('operator whose launch has no session yet sees the machine held awake', () => {
    // Given a board whose own launch has not attached a session yet
    const spawned: Array<ChildProcess & FakeChild> = []
    const power = new PowerInhibitor({
      platform: 'darwin',
      spawn: (() => {
        const process = child()
        spawned.push(process)
        return process
      }) as SpawnLike,
    })
    power.updateReasons({ runningTasks: 0, pendingLaunches: 1, armedSchedules: 0, sessionStateKnown: true })
    power.setEnabled(true)

    // When the operator protects the board from idle sleep
    // Then the helper starts for the pending launch alone and is released when
    // that launch is no longer in flight
    expect(spawned).toHaveLength(1)
    spawned[0].emit('spawn')
    expect(power.snapshot().phase).toBe('active')
    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    expect(spawned[0].kill).toHaveBeenCalledWith('SIGTERM')
    power.dispose()
  })

  it('operator switching one board off sees the other board keep holding the machine', () => {
    // Given two boards, each with a reason of its own
    const firstSpawned: Array<ChildProcess & FakeChild> = []
    const secondSpawned: Array<ChildProcess & FakeChild> = []
    const first = new PowerInhibitor({
      platform: 'darwin',
      holder: 'board-a',
      spawn: (() => {
        const process = child()
        firstSpawned.push(process)
        return process
      }) as SpawnLike,
    })
    const second = new PowerInhibitor({
      platform: 'darwin',
      holder: 'board-b',
      spawn: (() => {
        const process = child()
        secondSpawned.push(process)
        return process
      }) as SpawnLike,
    })

    first.updateReasons({ runningTasks: 1, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    second.updateReasons({ runningTasks: 2, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    first.setEnabled(true)
    second.setEnabled(true)
    firstSpawned[0].emit('spawn')
    secondSpawned[0].emit('spawn')
    expect(first.snapshot().phase).toBe('active')
    expect(second.snapshot().phase).toBe('active')

    // When board A switches its protection off
    first.setEnabled(false)

    // Then only board A's own helper is released, and board B keeps its own
    // reason, its own helper and its own holder name
    expect(firstSpawned[0].kill).toHaveBeenCalledWith('SIGTERM')
    expect(first.snapshot().phase).toBe('disabled')
    expect(second.snapshot().phase).toBe('active')
    expect(secondSpawned[0].kill).not.toHaveBeenCalled()
    expect(second.snapshot().runningTasks).toBe(2)
    expect(second.snapshot().holder).toBe('board-b')
    second.dispose()
  })

  it('operator reading the hold log sees the holder name and the reason on every line', () => {
    // Given a board whose hold lifecycle is written to the log
    const lines: string[] = []
    const process = child()
    const power = new PowerInhibitor({
      platform: 'darwin',
      holder: 'tasks-flow',
      logger: message => { lines.push(message) },
      spawn: (() => process) as SpawnLike,
    })
    power.updateReasons({ runningTasks: 1, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })
    power.setEnabled(true)

    // When the board takes the hold and later gives it back
    process.emit('spawn')
    power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })

    // Then the acquired line and the released line each name the holder and
    // the reason the hold was taken for
    expect(lines.some(line => line.includes('sleep hold acquired')
      && line.includes('holder: tasks-flow')
      && line.includes('running tasks: 1'))).toBe(true)
    expect(lines.some(line => line.includes('sleep hold released')
      && line.includes('holder: tasks-flow')
      && line.includes('running tasks: 1'))).toBe(true)
    power.dispose()
  })
})
