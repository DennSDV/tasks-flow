/**
 * The cleanup of the legacy managed block, and why it must leave the caller's frame (issues #1751 / #1754).
 *
 * The original plan was "a settings save drives a sync that writes cordis.patch.yml, and a configuration watcher re-enters the host's exclusive HMR
 * transaction". This package has no write-back path (the LAN edge is a runtime forwarder) and no settings-save-driven
 * sync; the only file operation left is deleting the block the old version wrote. The three properties pinned below are its
 * structural nature, all of them asserted by behavior.
 */
import { describe, expect, it } from 'vitest'
import { bridgeWiringPlanOf, createLegacyBlockCleaner, resolveBridgeConfig } from '../src/index.ts'

/** An empty process environment. */
const NO_ENV: NodeJS.ProcessEnv = {}

describe('the cleanup of the legacy managed block: once per process, delete only and never write', () => {
  it('operator: the cleanup is queued as deferred and a repeated call after it ran is a no-op', () => {
    // Given a cleaner that records where its work actually runs
    const deferred: (() => void)[] = []
    const removed: string[] = []
    const cleaner = createLegacyBlockCleaner({
      profile: () => 'web',
      remove: (profile) => {
        removed.push(profile)
        return { removed: true, host: '192.168.1.5', port: 3080 }
      },
      defer: (fn) => { deferred.push(fn) },
    })
    // When it is asked twice in the same process
    cleaner.run()
    cleaner.run()
    // Then exactly one deferred task exists and no file has been touched yet:
    // the work never runs inside the caller's frame
    expect(deferred).toHaveLength(1)
    expect(removed).toEqual([])
    expect(cleaner.cleanup).toBeUndefined()
    // When the deferred task runs
    deferred[0]?.()
    // Then the removal happened once, with its verdict kept for the status frame
    expect(removed).toEqual(['web'])
    expect(cleaner.cleanup).toEqual({ removed: true, host: '192.168.1.5', port: 3080 })
  })

  it('operator: a failing cleanup writes one line and never throws back to the caller', () => {
    // Given a profile file that cannot be rewritten
    const logs: string[] = []
    const cleaner = createLegacyBlockCleaner({
      profile: () => 'web',
      remove: () => { throw new Error('EACCES: permission denied') },
      defer: (fn) => { fn() },
      log: (message) => { logs.push(message) },
    })
    // When the cleaner runs
    // Then the save path (and the caller) is never handed an exception
    expect(() => cleaner.run()).not.toThrow()
    // And the failure is stated instead of being swallowed into a live block
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('EACCES')
    expect(cleaner.cleanup).toBeUndefined()
  })

  it('operator: the cleanup ignores the LAN switch and runs once even when the switch is unset', () => {
    // Given a profile whose lanBind toggle was never flipped
    const removed: string[] = []
    const cleaner = createLegacyBlockCleaner({
      profile: () => 'web',
      remove: (profile) => {
        removed.push(profile)
        return { removed: false, host: undefined, port: undefined }
      },
      defer: (fn) => { fn() },
    })
    // When the plugin mounts
    cleaner.run()
    // Then the legacy block is still cleaned (a surviving block keeps replacing
    // the profile row's own bind), while the LAN edge stays off
    expect(removed).toEqual(['web'])
    expect(bridgeWiringPlanOf({ config: resolveBridgeConfig({}, NO_ENV), gatePort: 41000 }).forward)
      .toEqual({ host: undefined, reason: 'off' })
  })
})
