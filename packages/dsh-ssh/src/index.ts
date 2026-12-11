/**
 * dsh-ssh — host half. Mounts the SSH engine (persistent ssh2 connection
 * pool, exec / PTY shell / SFTP / tunnels / cluster), the /api/dsh-ssh route
 * family plus the terminal WebSocket upgrade, the agent tools (ssh_list,
 * ssh_exec, ssh_upload, ssh_download, ssh_tunnel, ssh_cluster), a
 * system-prompt announcement, and the `dshSsh` cordis service a sibling plugin
 * injects to reuse the host inventory and the connection pool. The browser half
 * (./client) renders the host manager and web terminal. Everything rides
 * official NPM SDK packages — no dsh source changes.
 */

import type { Context, Fiber } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { SshEngine } from './engine.ts'
import { DEFAULT_CONNECT_TIMEOUT_MS } from './engine/connection-pool.ts'
import { makeRoutes } from './routes.ts'
import type { SshHostSummary } from './protocol.ts'
import { DSH_SSH_API_VERSION, DSH_SSH_SERVICE, type DshSshHost, type DshSshService } from './service.ts'
import { HostStore } from './store.ts'
import { sshClusterTool, sshDownloadTool, sshExecTool, sshListTool, sshTunnelTool, sshUploadTool } from './tools.ts'
import { mountOnce } from './mount-once.ts'
import { captureConnection } from './connection-trust.ts'
import { PLUGIN_TOOL_SECTION_ORDERS, visibleToolText } from './tool-surface.ts'

/** Stable cordis plugin name. */
export const name = 'ssh'

/** Services required before the SSH surfaces can mount. */
export const inject = ['webServer', 'tools', 'systemPrompt']

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Volatile config values were committed into the running instance without a
     * remount (cordis-plugin-loader); dispatched to the owning fiber only.
     * @param paths - the changed config paths, as key arrays.
     * @mode emit
     */
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
}

/** Plugin config as a profile patch declares it, before schema resolution. */
export interface Config {
  /**
   * When true, a system-prompt section announces the SSH plugin to every agent
   * (tools + host store). Off by default to keep prompts clean.
   */
  announceToAgent?: boolean
  /** Master switch for the plugin (routes, tools, prompt section). */
  enabled?: boolean
  /**
   * xterm `fontFamily` for the web terminal (issue #577). Empty (default)
   * defers to the CSS chain: `--dsh-ssh-terminal-font`, then the official
   * `--ds-font-family-code` token, then the built-in monospace stack. Set a
   * Nerd Font stack here to render powerline/Nerd glyphs.
   */
  terminalFontFamily?: string
  /**
   * Ceiling for the whole pre-ready SSH sequence in milliseconds: TCP
   * connect, key exchange and user authentication (default 30000). Raise it
   * for hosts whose password authentication is slow (for example PAM / LDAP
   * behind a distant directory service).
   */
  connectTimeoutMs?: number
}

/** The stable reference a `volatile()` config field resolves to; its owner updates it in place. */
interface ConfigRef<T> {
  /** @returns the field's current value. */
  get(): T
}

/** One resolved config field: a live reference, or a plain value from a hand-built context. */
type ConfigField<T> = ConfigRef<T> | T

/** The config the Host hands to {@link apply} — the runtime face of {@link Config}. */
export interface ResolvedConfig {
  announceToAgent?: ConfigField<boolean>
  enabled?: ConfigField<boolean>
  terminalFontFamily?: ConfigField<string>
  connectTimeoutMs?: ConfigField<number>
}

/**
 * Plugin config schema. Under the 0.1.7 settings model this schema IS the
 * entry's settings page: the Host derives one form per profile entry from it
 * and serves it through the shared configuration forms. Every field is
 * `volatile()`, which is what puts it on that page and what lets an edit reach
 * a running instance without a remount: the loader commits the new value into
 * the field's reference and announces `loader/volatile-update` on this fiber.
 */
export const Config = z.object({
  announceToAgent: z.boolean().default(false).volatile(),
  enabled: z.boolean().default(true).volatile(),
  terminalFontFamily: z.string().default('').volatile(),
  connectTimeoutMs: z.number().step(1).min(1_000).max(600_000).default(DEFAULT_CONNECT_TIMEOUT_MS).volatile()
    .description('TCP connect, SSH key exchange and user authentication timeout in milliseconds; raise it for hosts whose authentication is slow.'),
})

/** Schema defaults, re-read for hand-built test contexts (the loader applies them normally). */
const DEFAULT_ANNOUNCE = false
const DEFAULT_ENABLED = true

/** Read one resolved config field, following the live reference the schema produces. */
function readConfigField<T>(field: ConfigField<T> | undefined, fallback: T): T {
  if (field === undefined) return fallback
  if (typeof field === 'object' && field !== null && typeof (field as ConfigRef<T>).get === 'function') {
    const value = (field as ConfigRef<T>).get()
    return value === undefined ? fallback : value
  }
  return field as T
}

/**
 * The loader's own record of the profile entry this instance was activated
 * from, which carries the row's raw config — the user's own declaration, as
 * opposed to the schema defaults and the inherited bundle layers. Absent on a
 * host without the loader, which reads as "the profile declares nothing".
 */
interface LoaderEntry {
  options?: { config?: unknown }
}

/** Raw config the profile declares for this entry, when the loader exposes it. */
function profileConfig(ctx: Context): Record<string, unknown> | undefined {
  const entry = (ctx.fiber as Fiber & { entry?: LoaderEntry }).entry
  const config = entry?.options?.config
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return undefined
  return config as Record<string, unknown>
}

/** Order of the announcement section within the shared tool-guidance band. */
const SECTION_ORDER = PLUGIN_TOOL_SECTION_ORDERS.ssh

/** The six agent-tool names this plugin's announcement describes. */
const SSH_TOOL_NAMES = ['ssh_list', 'ssh_exec', 'ssh_upload', 'ssh_download', 'ssh_tunnel', 'ssh_cluster'] as const

/** Model-facing announcement: plugin presence, capabilities, and limits. */
export const SSH_GUIDANCE = 'The dsh-ssh plugin (DSH remote SSH operations) is installed on this machine: the sidebar entry is "SSH"; it is maintained in the dsh-web plugin family repository (packages/dsh-ssh). Capabilities: the host configuration lives in $DSH_HOME/dsh-ssh.json (default ~/.dsh) and can be imported from ~/.ssh/config; the persistent connection pool reuses long-lived connections (an idle one is dropped after 30 minutes); ssh_list lists the hosts, ssh_exec runs a remote command, ssh_upload/ssh_download transfer files, ssh_tunnel forwards a local port (to reach a remote database or an internal service), and ssh_cluster filters the hosts by at least one non-empty selector among aliases/environment/tags and then runs them concurrently; key/password/ssh-agent authentication, passphrase-protected keys, ProxyJump jump hosts (an alias or a [user@]host[:port] address) and OpenSSH-semantics ProxyCommand are supported (the bastion-client scenario is skipped: only the user can configure it in the GUI, the agent cannot write it); the Web terminal runs over WebSocket. Limits: the agent may use a host only after the user configured it in the GUI; passwords sit in plaintext in a private file under the user home directory (mode 0600); command output is returned verbatim and may carry sensitive information; a reconnect after a drop may replay a non-idempotent command; transfers and executions consume real remote resources, so confirm before acting. Path separation: files and commands on this machine (the dsh host) always go through the local tools (read / write / edit / bash), the ssh_* tools only ever address paths on remote hosts. When the user mentions "SSH / remote server / server operation / jump host / tunnel / deployment / upload-download" they mean this plugin - work with it on that basis.'

/**
 * Project one stored-host summary onto the service face.
 *
 * Everything the summary publishes is forwarded except the ProxyCommand text:
 * the command is a shell line the host process executes with its own
 * privileges, and a sibling plugin drives the host without ever needing it.
 * @param summary - the plugin's own secret-free projection.
 * @returns the same host as the service face reports it.
 */
function toServiceHost(summary: SshHostSummary): DshSshHost {
  const { proxyCommand: _proxyCommand, ...host } = summary
  return host
}

/**
 * Build the face a sibling plugin receives.
 *
 * Every member forwards to the engine instance this plugin already serves its
 * routes, tools and panel from, so a consumer shares one host store and one
 * connection pool with them instead of opening its own.
 * @param engine - the plugin's engine for this apply.
 * @returns the published service face.
 */
function createService(engine: SshEngine): DshSshService {
  return {
    apiVersion: DSH_SSH_API_VERSION,
    hosts: {
      list: () => engine.list().map(toServiceHost),
      find: (alias) => {
        const summary = engine.find(alias)
        return summary === undefined ? undefined : toServiceHost(summary)
      },
    },
    exec: (alias, command, options) => engine.exec(alias, command, options?.timeoutMs, options?.signal),
    // A single file: the face carries no recursive/streaming transfer, so a
    // directory upload is refused by the engine rather than walked silently.
    upload: (alias, localPath, remotePath) => engine.upload(alias, localPath, remotePath, false),
    download: (alias, remotePath, localPath) => engine.download(alias, remotePath, localPath),
  }
}

/**
 * Mount the SSH engine, routes, tools, the sibling-plugin service, and announcement.
 * @param ctx - host plugin context carrying webServer/tools/systemPrompt.
 * @param config - resolved plugin config (schema defaults applied by the loader).
 */
export const apply = mountOnce('@linxin666/dsh-ssh', applyImpl)

function applyImpl(ctx: Context, config?: ResolvedConfig): void {
  const store = new HostStore()
  const engine = new SshEngine(store, { connectTimeoutMs: readConfigField(config?.connectTimeoutMs, DEFAULT_CONNECT_TIMEOUT_MS) })
  ctx.effect(() => () => { engine.dispose() }, 'dsh-ssh: engine')

  const resolve = (): { announceToAgent: boolean; enabled: boolean } => {
    let enabled = readConfigField(config?.enabled, DEFAULT_ENABLED)
    // When dsh-ssh was seeded with enabled: false (e.g. from an aggregate profile
    // line), but the profile's own entry config never set the switch AND the user
    // already has active host records in dsh-ssh.json, keep the plugin enabled so
    // existing users are not broken upon upgrade (#1250).
    if (enabled === false && profileConfig(ctx)?.enabled === undefined && store.list().length > 0) {
      enabled = true
    }
    return {
      announceToAgent: readConfigField(config?.announceToAgent, DEFAULT_ANNOUNCE),
      enabled,
    }
  }

  // The connection bridge resolves authentication through its calling fiber;
  // capture it in a scope that injects both halves before routes use it.
  const connection = captureConnection(ctx, 'dsh-ssh: connection trust')

  // The /api/dsh-ssh route family + terminal upgrade.
  const { routes, upgrade, terminalSessions } = makeRoutes({ store, engine, connection })
  let disposeRoutes: (() => void) | undefined

  // Agent tools + their prompt sections.
  const tools = [
    sshListTool(engine),
    sshExecTool(engine),
    sshUploadTool(engine),
    sshDownloadTool(engine),
    sshTunnelTool(engine),
    sshClusterTool(engine),
  ]
  let disposeTools: (() => void) | undefined

  // System-prompt announcement.
  let disposeSection: (() => void) | undefined

  // The sibling-plugin service (`dshSsh`): published while the master switch
  // is on, withdrawn with it. A hand-built context without a cordis registry
  // provides no service store, and the plugin still serves its own surfaces.
  let disposeService: (() => void) | undefined

  // Register (or drop) every surface to match the resolved config. Each group
  // stays mounted while its own condition holds, so unrelated volatile edits
  // (such as terminalFontFamily or connectTimeoutMs) never tear down routes
  // and kill live terminal sessions.
  const sync = (): void => {
    // A settings edit reaches this instance without a remount; apply the
    // connection ceiling before re-deriving the surfaces so connections opened
    // by the request that follows use the new value.
    engine.setConnectTimeout(readConfigField(config?.connectTimeoutMs, DEFAULT_CONNECT_TIMEOUT_MS))
    const value = resolve()
    const wantSection = value.enabled && value.announceToAgent
    if (!wantSection && disposeSection !== undefined) {
      disposeSection()
      disposeSection = undefined
    }
    if (!value.enabled) {
      if (disposeRoutes !== undefined) {
        disposeRoutes()
        disposeRoutes = undefined
      }
      if (disposeTools !== undefined) {
        disposeTools()
        disposeTools = undefined
      }
      // The service follows the master switch only: a settings edit that keeps
      // the plugin on leaves the provision — and every dependent's inject scope —
      // alone, so an unrelated field does not reboot consumers.
      if (disposeService !== undefined) {
        // Unproviding releases every dependent fiber that injected the service;
        // each of those scopes unloads with it.
        disposeService()
        disposeService = undefined
      }
      return
    }
    if (wantSection && disposeSection === undefined) {
      disposeSection = ctx.systemPrompt.section({
        name: 'plugin:dsh-ssh',
        order: SECTION_ORDER,
        // The announcement names the ssh_* tools, so it renders only while at
        // least one of them is reachable: a restriction that removes the tool
        // surface must take the guidance with it, instead of telling the model
        // to call tools this session cannot see.
        text: visibleToolText(ctx.tools, SSH_TOOL_NAMES, SSH_GUIDANCE),
      })
    }
    if (disposeRoutes === undefined) {
      disposeRoutes = ctx.effect(
        () => {
          const disposers = routes.map(route => ctx.webServer.register(route))
          const upgradeDisposer = ctx.webServer.registerUpgrade(upgrade)
          return () => {
            for (const dispose of disposers) dispose()
            upgradeDisposer()
            // Dropping the routes also ends the terminal sessions they served:
            // a live shell must not outlive the surface that can reach it.
            terminalSessions.dispose()
          }
        },
        'dsh-ssh: routes',
      )
    }
    if (disposeTools === undefined) {
      disposeTools = ctx.effect(
        () => {
          const disposers = tools.map(tool => ctx.tools.register(tool))
          return () => { for (const dispose of disposers) dispose() }
        },
        'dsh-ssh: tools',
      )
    }
    if (disposeService === undefined && typeof (ctx as { provide?: unknown }).provide === 'function') {
      disposeService = ctx.provide(DSH_SSH_SERVICE, createService(engine))
    }
  }

  // A settings edit is committed into this instance's config references and
  // announced on the owning fiber (the entry is not remounted), so the
  // surfaces are re-derived from the new values here.
  ctx.on('loader/volatile-update', () => { sync() })

  // Initial registration from the config the Host activated this row with.
  sync()
}
