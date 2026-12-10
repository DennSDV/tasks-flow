/**
 * The cloudflared connector is a console program. On a GUI-launched host a
 * connector that owns a console window puts that window on top of whatever
 * the user is doing, and a user who closes it by accident kills the tunnel —
 * and with it the phone's access to this machine.
 *
 * The cases below read the options the connector was started with through the
 * documented spawn seam and drive the connector's own log parsing with a fake
 * child: no module graph is patched, and no binary runs.
 */
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { CloudflaredConnector, quickTunnelArgs, type CloudflaredSpawnImpl } from '../src/host/cloudflared-tunnel.ts'

/** One recorded spawn: what was started, and with which options. */
interface RecordedSpawn {
  command: string
  args: readonly string[]
  options: SpawnOptions
}

/** The fake child's readable ends and the signals it received. */
interface FakeChild {
  child: ChildProcess
  stdout: EventEmitter
  stderr: EventEmitter
  signals: string[]
}

/** A child that never runs: the connector's own parsing is driven by hand. */
function fakeChild(): FakeChild {
  const stdout = new EventEmitter()
  const stderr = new EventEmitter()
  const signals: string[] = []
  const emitter = Object.assign(new EventEmitter(), {
    pid: 5150,
    spawnargs: ['/opt/cloudflared/cloudflared', 'tunnel'],
    stdout: stdout as unknown as ChildProcess['stdout'],
    stderr: stderr as unknown as ChildProcess['stderr'],
    kill: (signal?: NodeJS.Signals | number): boolean => {
      signals.push(String(signal))
      return true
    },
  })
  return { child: emitter as unknown as ChildProcess, stdout, stderr, signals }
}

/** A spawn seam that records the call and returns the given child. */
function recordingSpawn(recorded: RecordedSpawn[], child: ChildProcess): CloudflaredSpawnImpl {
  return (command: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    recorded.push({ command, args, options })
    return child
  }
}

describe('hidden console windows', () => {
  it('operator gets the tunnel connector without a console window over the desktop', () => {
    // Given a staged cloudflared binary the connector has to start
    const { child } = fakeChild()
    const recorded: RecordedSpawn[] = []

    // When the connector starts it
    new CloudflaredConnector('/opt/cloudflared/cloudflared', ['tunnel', '--url', 'http://127.0.0.1:3080'], recordingSpawn(recorded, child))

    // Then the binary was started with the console window hidden
    expect(recorded).toHaveLength(1)
    expect(recorded[0]?.options.windowsHide).toBe(true)
  })

  it('operator still sees the hostname the connector mints', () => {
    // Given a started connector
    const { child, stdout } = fakeChild()
    const connector = new CloudflaredConnector('/opt/cloudflared/cloudflared', ['tunnel', '--url', 'http://127.0.0.1:3080'], () => child)
    const urls: string[] = []
    connector.on('url', (value: string) => { urls.push(value) })

    // When the connector prints the hostname it minted
    stdout.emit('data', Buffer.from('INF Starting tunnel, connection: https://minted-name.trycloudflare.com'))

    // Then that hostname reaches the caller
    expect(urls).toEqual(['https://minted-name.trycloudflare.com'])
  })

  it('operator still sees the edge connection the connector registers', () => {
    // Given a started connector
    const { child, stdout } = fakeChild()
    const connector = new CloudflaredConnector('/opt/cloudflared/cloudflared', ['tunnel', 'run'], () => child)
    const connections: unknown[] = []
    connector.on('connected', (value: unknown) => { connections.push(value) })

    // When the connector reports a registered edge connection
    stdout.emit('data', Buffer.from('INF connection registered connIndex=0 connection=12345678-1234-4f2a-9c3d-123456789abc ip=1.2.3.4 location=HKG'))

    // Then that connection reaches the caller
    expect(connections).toEqual([{ id: '12345678-1234-4f2a-9c3d-123456789abc', ip: '1.2.3.4', location: 'HKG' }])
  })

  it('operator stops the connector with the interrupt signal it expects', () => {
    // Given a started connector
    const { child, signals } = fakeChild()
    const connector = new CloudflaredConnector('/opt/cloudflared/cloudflared', ['tunnel'], () => child)

    // When the operator stops it
    connector.stop()

    // Then the connector was interrupted, so it can shut its edges down
    expect(signals).toEqual(['SIGINT'])
  })

  it('operator gets the quick connector started with the target URL and the lifecycle flags', () => {
    // Given the shared lifecycle flags
    const flags = { '--no-autoupdate': true, '--protocol': 'http2' }

    // When the quick connector's argv is built
    const args = quickTunnelArgs('http://127.0.0.1:3080', flags)

    // Then it points at the local target and carries the flags
    expect(args).toEqual(['tunnel', '--url', 'http://127.0.0.1:3080', '--no-autoupdate', '--protocol', 'http2'])
  })
})
