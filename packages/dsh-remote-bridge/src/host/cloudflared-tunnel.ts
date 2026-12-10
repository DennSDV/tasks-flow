/**
 * The cloudflared connector spawn, with its console window kept off the
 * desktop.
 *
 * The `cloudflared` npm package spawns the connector binary itself (`Tunnel`
 * -> `createProcess`), and that spawn carries no `windowsHide`: cloudflared is
 * a console program, so a host that owns no console (the Web GUI) gets a
 * console window for the connector — a window that lands on top of the user's
 * work and that the user can close by accident, which kills the tunnel and
 * with it the phone's access to this machine. This module spawns the same
 * binary with the same argv and the same log parsing, and differs only in the
 * spawn options: `windowsHide` keeps the window away on Windows and is a
 * no-op on POSIX, where no console window exists in the first place.
 *
 * The package's own output handlers parse the connector's log lines (the
 * minted hostname, the edge registrations), so they are reused here instead
 * of being reimplemented.
 */

import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { build_options, ConnectionHandler, TryCloudflareHandler, type Tunnel } from 'cloudflared'

/** The spawn seam the connector uses (tests inject a recorder). */
export type CloudflaredSpawnImpl = (executable: string, args: readonly string[], options: SpawnOptions) => ChildProcess

/** The package's output handler shape (the parsed line plus the tunnel). */
type OutputHandler = (output: string, tunnel: Tunnel) => void

/**
 * The argv of one quick tunnel: the connector's own `tunnel --url <target>`
 * shape, followed by the shared lifecycle flags.
 * @param targetUrl - the local origin the connector forwards to.
 * @param flags - the lifecycle flags (see the tunnel manager).
 * @returns the connector's argv.
 */
export function quickTunnelArgs(targetUrl: string, flags: Record<string, string | number | boolean>): string[] {
  return ['tunnel', '--url', targetUrl, ...build_options(flags)]
}

/**
 * One running cloudflared connector.
 *
 * The class reproduces the face the tunnel manager drives (`url`,
 * `connected`, `exit`, `error`, `stop`, and the OS process for crash
 * recovery); `windowsHide` is the only difference to the package's own spawn.
 */
export class CloudflaredConnector extends EventEmitter {
  private readonly handlers: OutputHandler[] = []
  private readonly child: ChildProcess

  /**
   * @param executable - the cloudflared binary.
   * @param args - the connector's argv.
   * @param spawnImpl - the spawn seam; defaults to node's `spawn`.
   */
  constructor(executable: string, args: readonly string[], spawnImpl: CloudflaredSpawnImpl = spawn) {
    super()
    this.child = spawnImpl(executable, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    // The package's handlers parse the connector's log lines; they expect the
    // package's Tunnel shape, which this class reproduces.
    const tunnel = this as unknown as Tunnel
    new ConnectionHandler(tunnel)
    new TryCloudflareHandler(tunnel)
    this.child.on('error', (error: Error) => { this.reportError(error) })
    this.child.on('exit', (code, signal) => { this.emit('exit', code, signal) })
    this.child.stdout?.on('data', (data: Buffer) => {
      const line = data.toString()
      this.emit('stdout', line)
      this.processOutput(line)
    })
    this.child.stderr?.on('data', (data: Buffer) => { this.emit('stderr', data.toString()) })
  }

  /** The spawned OS process, so crash recovery can record it. */
  get process(): ChildProcess {
    return this.child
  }

  /**
   * Register one log-line handler (the package's handler shape).
   * @param handler - the handler to run over every output line.
   */
  addHandler(handler: OutputHandler): void {
    this.handlers.push(handler)
  }

  /**
   * Run every registered handler over one output line.
   * @param output - the line the connector printed.
   */
  processOutput(output: string): void {
    for (const handler of this.handlers) {
      try {
        handler(output, this as unknown as Tunnel)
      } catch (error) {
        this.reportError(error instanceof Error ? error : new Error(String(error)))
      }
    }
  }

  /**
   * Ask the connector to stop: SIGINT, exactly what the package's own stop
   * sends, so the connector shuts its edge connections down cleanly.
   * @returns whether the signal was delivered.
   */
  stop(): boolean {
    return this.child.kill('SIGINT')
  }

  /**
   * Report one error. An unhandled `error` event would take the whole host
   * down (node's EventEmitter throws on it), so an error nobody listens for is
   * logged instead.
   * @param error - the error to report.
   */
  private reportError(error: Error): void {
    if (this.listenerCount('error') > 0) {
      this.emit('error', error)
      return
    }
    console.warn(`remote-bridge: the cloudflared connector failed (${error.message})`)
  }
}
