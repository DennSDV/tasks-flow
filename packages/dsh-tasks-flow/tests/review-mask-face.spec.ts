/**
 * The mask of a light review, read through the services cordis resolves.
 *
 * A light reviewer may call the review tool alone: the mask that makes it so
 * belongs to the agent of the review session and to nothing else. The board
 * does not declare the tool service among its injections — a deployment that
 * serves none must still mount the whole board and lose only the mask — so
 * the mask finds that service by name, through the context.
 *
 * These cases run on a REAL cordis context: the services are the ones cordis
 * resolves, the scopes are the contexts cordis binds, and the failure of an
 * earlier revision (a healthy deployment whose every light review ended as
 * `unisolated`, because the mask read the tool service as a property of a
 * context that never declared it) cannot come back unnoticed.
 */
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import { createReviewToolMask } from '../src/index.ts'
import { ReviewMaskError } from '../src/core/review-mask.ts'

/** The mark of the scope of a review agent: a context that carries it IS that scope. */
const AGENT_SCOPE = Symbol('review-agent-scope')

/** One restriction a tool service was asked for. */
interface Restriction {
  /** The tools the caller kept. */
  allow: readonly string[]
  /** Whether the restriction was asked in the scope of the review agent. */
  inAgentScope: boolean
}

/**
 * How the fake tool service of a deployment answers the mask.
 *
 * `rooted` is a deployment that serves the entries of the installed root — the
 * mechanism that masks a reviewer by what its model step declares; `restricted`
 * is one that refuses a second root and applies the scope restriction; `ignored`
 * accepts both calls and serves the project all the same — the live failure the
 * read-back exists to catch; `absent` cannot be read at all; `short` drops a
 * tool the mask keeps.
 */
type Serving = 'rooted' | 'restricted' | 'ignored' | 'absent' | 'short'

/** The tools a project serves an agent before any mask. */
const PROJECT_TOOLS = ['pwsh', 'read', 'grep', 'tasks_flow_list', 'tasks_flow_get', 'tasks_flow_review']

/** One root registry a tool service was asked to install. */
interface Root {
  getAll: () => readonly unknown[]
  get: (name: string) => unknown
  register: (tool: unknown) => () => void
  include: (registry: unknown) => () => void
}

/**
 * A tool service that records every restriction it is asked for.
 * @param log - the restrictions the service records.
 * @param serving - how the service answers the read-back of the mask.
 * @param roots - the root registries the service is asked to install.
 * @returns the cordis plugin class of that service.
 */
function recordingTools(log: Restriction[], serving: Serving = 'restricted', roots: Root[] = []): new (ctx: Context) => Service {
  return class extends Service {
    /** The entries this scope serves now: the installed root, or the project. */
    private served: readonly unknown[] = PROJECT_TOOLS.map(name => ({ name }))

    constructor(ctx: Context) {
      super(ctx, 'tools')
    }

    /**
     * Record the restriction, with the scope it was asked in.
     * @param filter - the tools the caller keeps.
     * @returns the disposer that lifts the restriction.
     */
    restrict(filter: { allow: readonly string[] }): () => void {
      log.push({ allow: filter.allow, inAgentScope: AGENT_SCOPE in this.ctx })
      if (serving === 'restricted') this.served = filter.allow.map(name => ({ name }))
      return () => {}
    }

    /**
     * Install a root registry for this scope, as a provider does.
     * @param registry - the root whose entries this scope declares.
     * @returns the disposer that lifts the selection.
     */
    setRoot(registry: Root): () => void {
      roots.push(registry)
      if (serving === 'rooted') this.served = registry.getAll()
      if (serving === 'restricted') throw new Error('Only one root tool registry may be installed in each scope')
      return () => {
        if (serving === 'rooted') this.served = PROJECT_TOOLS.map(name => ({ name }))
      }
    }

    /**
     * The entries this scope serves, which is what the mask reads back.
     * @returns the served tool entries, or nothing when the view cannot be read.
     */
    getAll(): readonly unknown[] | undefined {
      if (serving === 'absent') return undefined
      if (serving === 'short') return PROJECT_TOOLS.filter(name => name !== 'tasks_flow_review').map(name => ({ name }))
      return this.served
    }
  }
}

/** A deployment of the board, with the contexts its mask works through. */
interface Deployment {
  /** The context of the board: a plugin that declares no tool service. */
  boardCtx: Context
  /** The context of the live agent of a review session, when the deployment has one. */
  agentCtx?: Context
  /** The restrictions the tool service of the deployment recorded. */
  restrictions: Restriction[]
  /** The root registries the tool service of the deployment was asked to install. */
  roots: Root[]
}

/**
 * A deployment of the board, served by the services it needs.
 * @param options - which of the two services the deployment serves.
 * @returns the contexts of the deployment.
 */
async function deployment(options: { tools?: boolean; agents?: boolean; serving?: Serving } = {}): Promise<Deployment> {
  const root = new Context()
  const restrictions: Restriction[] = []
  const roots: Root[] = []
  if (options.tools !== false) {
    await root.plugin(recordingTools(restrictions, options.serving ?? 'restricted', roots))
  }
  const agentCtx = options.tools === false ? undefined : await new Promise<Context>((resolve) => {
    void root.plugin({ inject: ['tools'], apply: (ctx) => { resolve(ctx) } })
  })
  if (agentCtx !== undefined) {
    Object.defineProperty(agentCtx, AGENT_SCOPE, { value: true })
  }
  if (options.agents !== false) {
    const agent = agentCtx === undefined ? undefined : { id: 'session-review', ctx: agentCtx }
    root.provide('agents', {
      get: (id: string) => (id === 'session-review' ? agent : undefined),
    } as unknown as Context['agents'])
  }
  const boardCtx = await new Promise<Context>((resolve) => {
    void root.plugin({ apply: (ctx) => { resolve(ctx) } })
  })
  return { boardCtx, agentCtx, restrictions, roots }
}

/**
 * Run an action that is expected to fail and read the failure it raised.
 * @param action - the action that fails.
 * @returns the failure.
 */
function failureOf(action: () => void): Error {
  try {
    action()
  } catch (error) {
    return error as Error
  }
  throw new Error('the action was expected to fail, and it did not')
}

describe('the mask of a light review', () => {
  it('operator gets a light reviewer in a deployment whose tool service the board does not declare', async () => {
    // Given a deployment that serves the tool service and the agent registry, and a board that declares neither
    const deployed = await deployment()

    // Then the board cannot read that service as a property of its own context
    expect(() => deployed.boardCtx.tools).toThrow(/without inject/)

    // When the board asks whether it can isolate a reviewer at all
    const mask = createReviewToolMask(deployed.boardCtx)

    // Then the deployment is accepted as one that can
    expect(() => mask.probe?.()).not.toThrow()
  })

  it('operator finds the light reviewer masked in the scope of its own agent', async () => {
    // Given a deployment with a live agent of a review session
    const deployed = await deployment()

    // When the board masks that review session down to the review tool
    const mask = createReviewToolMask(deployed.boardCtx)
    mask.apply('session-review', ['tasks_flow_review'])

    // Then the restriction is asked of the tool service in the scope of that agent
    expect(deployed.restrictions).toHaveLength(1)
    expect(deployed.restrictions[0]?.allow).toEqual(['tasks_flow_review'])
    expect(deployed.restrictions[0]?.inAgentScope).toBe(true)
  })

  it('operator finds no light reviewer masked outside the scope of the review agent', async () => {
    // Given a deployment whose board asks the tool service for a restriction itself
    const deployed = await deployment()

    // When the board reads the service by name and restricts through that view
    const view = deployed.boardCtx.get('tools') as { restrict: (filter: { allow: readonly string[] }) => void }
    view.restrict({ allow: ['tasks_flow_review'] })

    // Then that view is no scope at all, which is why the mask goes through the agent
    expect(deployed.restrictions).toHaveLength(1)
    expect(deployed.restrictions[0]?.inAgentScope).toBe(false)
  })

  it('operator finds no light reviewer in a deployment that serves no tool service', async () => {
    // Given a deployment that serves no tool service
    const deployed = await deployment({ tools: false })

    // When the board asks whether it can isolate a reviewer at all
    const mask = createReviewToolMask(deployed.boardCtx)

    // Then the deployment is refused, with the reason a person reads on the card
    expect(failureOf(() => mask.probe?.())).toBeInstanceOf(ReviewMaskError)
    expect(failureOf(() => mask.probe?.()).message).toContain('serves no tool service')
  })

  it('operator finds no light reviewer in a deployment that serves no agent registry', async () => {
    // Given a deployment that serves no agent registry
    const deployed = await deployment({ agents: false })

    // When the board asks whether it can isolate a reviewer at all
    const mask = createReviewToolMask(deployed.boardCtx)

    // Then the deployment is refused, with the reason a person reads on the card
    expect(failureOf(() => mask.probe?.())).toBeInstanceOf(ReviewMaskError)
    expect(failureOf(() => mask.probe?.()).message).toContain('serves no agent registry')
  })

  it('operator finds no light reviewer for a review session that has no live agent', async () => {
    // Given a deployment whose review session has no live agent
    const deployed = await deployment()

    // When the board masks that review session
    const mask = createReviewToolMask(deployed.boardCtx)

    // Then the mask fails closed, with the reason a person reads on the card
    expect(failureOf(() => { mask.apply('session-gone', ['tasks_flow_review']) })).toBeInstanceOf(ReviewMaskError)
    expect(failureOf(() => { mask.apply('session-gone', ['tasks_flow_review']) }).message).toContain('no live agent')
  })

  it('operator finds no light reviewer when the deployment accepts the mask and serves the project anyway', async () => {
    // Given a deployment whose tool service takes the restriction and ignores it
    const deployed = await deployment({ serving: 'ignored' })
    const mask = createReviewToolMask(deployed.boardCtx)

    // When the board masks a review session
    const failure = failureOf(() => { mask.apply('session-review', ['tasks_flow_review']) })

    // Then the mask fails closed and names what the session still serves
    expect(failure).toBeInstanceOf(ReviewMaskError)
    expect(failure.message).toContain('still serves')
    expect(failure.message).toContain('pwsh')
    // And the restriction really was asked before the read-back
    expect(deployed.restrictions).toHaveLength(1)
  })

  it('operator finds no light reviewer in a deployment whose tool list cannot be read back', async () => {
    // Given a deployment that offers no way to read the tools of a session
    const deployed = await deployment({ serving: 'absent' })
    const mask = createReviewToolMask(deployed.boardCtx)

    // When the board masks a review session
    const failure = failureOf(() => { mask.apply('session-review', ['tasks_flow_review']) })

    // Then the mask fails closed rather than claiming an isolation it cannot see
    expect(failure).toBeInstanceOf(ReviewMaskError)
    expect(failure.message).toContain('read back')
  })

  it('operator finds no light reviewer when the masked session loses a tool the mask keeps', async () => {
    // Given a deployment whose session does not serve one of the board tools
    const deployed = await deployment({ serving: 'short' })
    const mask = createReviewToolMask(deployed.boardCtx)

    // When the board masks a review session to the read tools and the verdict
    const failure = failureOf(() => {
      mask.apply('session-review', ['tasks_flow_list', 'tasks_flow_get', 'tasks_flow_review'])
    })

    // Then the mask fails closed: a reviewer that cannot deliver a verdict is no reviewer
    expect(failure).toBeInstanceOf(ReviewMaskError)
    expect(failure.message).toContain('does not serve')
  })

  it('operator masks the reviewer by the root its session declares, before any restriction', async () => {
    // Given a deployment that serves the entries of the root an agent selects
    const deployed = await deployment({ serving: 'rooted' })
    const mask = createReviewToolMask(deployed.boardCtx)

    // When the board masks a review session
    mask.apply('session-review', ['tasks_flow_get', 'tasks_flow_review'])

    // Then the mask is a root of exactly those tools, and the project is not reachable through it
    expect(deployed.roots).toHaveLength(1)
    const root = deployed.roots[0]
    expect(root?.getAll().map(entry => (entry as { name: string }).name)).toEqual(['tasks_flow_get', 'tasks_flow_review'])
    expect(root?.get('pwsh')).toBeUndefined()
    // And the root is a registry the service may install: it is asked to include
    // the scope registrations and must refuse, or the mask serves them all again
    expect(typeof root?.include).toBe('function')
    expect(typeof root?.register).toBe('function')
    expect(() => root?.include({ get: () => undefined, getAll: () => [] })).not.toThrow()
    // And the restriction was never needed, because the root is proven by the read-back
    expect(deployed.restrictions).toHaveLength(0)
  })

  it('operator lifts the mask of a review session the board abandons', async () => {
    // Given a masked review session in a deployment that serves root entries
    const deployed = await deployment({ serving: 'rooted' })
    const mask = createReviewToolMask(deployed.boardCtx)
    mask.apply('session-review', ['tasks_flow_get', 'tasks_flow_review'])
    // The read-back goes through `unknown`, exactly as the board's own lookup
    // does (`resolveToolService` in `src/index.ts`): the tool service is found
    // by name, so the shape this deployment serves is what the case asserts
    // on, not what the SDK cohort of the checkout happens to declare.
    const view = deployed.boardCtx.get('tools') as unknown as { getAll: () => readonly unknown[] }
    const served = () => (view.getAll() as { name: string }[]).map(entry => entry.name)
    expect(served()).toEqual(['tasks_flow_get', 'tasks_flow_review'])

    // When the board releases that session
    mask.release?.('session-review')

    // Then the session serves the project again, and a second release says nothing
    expect(served()).toEqual([...PROJECT_TOOLS])
    expect(() => { mask.release?.('session-review') }).not.toThrow()
  })

  it('operator reads both refusals when a deployment honours neither mechanism', async () => {
    // Given a deployment that accepts the root and the restriction and applies neither
    const deployed = await deployment({ serving: 'ignored' })
    const mask = createReviewToolMask(deployed.boardCtx)

    // When the board masks a review session
    const failure = failureOf(() => { mask.apply('session-review', ['tasks_flow_get', 'tasks_flow_review']) })

    // Then the reason names both mechanisms it tried, and what leaked
    expect(failure).toBeInstanceOf(ReviewMaskError)
    expect(failure.message).toContain('masked root')
    expect(failure.message).toContain('scoped restriction')
    expect(failure.message).toContain('pwsh')
    expect(deployed.roots).toHaveLength(1)
    expect(deployed.restrictions).toHaveLength(1)
  })
})
