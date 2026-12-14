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
 * How the fake tool service answers what a scope serves after a restriction.
 *
 * `restricted` is a deployment that applies the mask; `ignored` is one that
 * accepts the call and serves the project all the same — the live failure the
 * read-back exists to catch; `absent` is one that cannot be read at all;
 * `short` is one that drops a tool the mask keeps.
 */
type Serving = 'restricted' | 'ignored' | 'absent' | 'short'

/** The tools a project serves an agent before any mask. */
const PROJECT_TOOLS = ['pwsh', 'read', 'grep', 'tasks_flow_list', 'tasks_flow_get', 'tasks_flow_review']

/**
 * A tool service that records every restriction it is asked for.
 * @param log - the restrictions the service records.
 * @param serving - how the service answers the read-back of the mask.
 * @returns the cordis plugin class of that service.
 */
function recordingTools(log: Restriction[], serving: Serving = 'restricted'): new (ctx: Context) => Service {
  return class extends Service {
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
      return () => {}
    }

    /**
     * The entries this scope serves, which is what the mask reads back.
     * @returns the served tool entries, or nothing when the view cannot be read.
     */
    getAll(): readonly unknown[] | undefined {
      const last = log[log.length - 1]
      if (serving === 'absent') return undefined
      if (last === undefined) return []
      if (serving === 'ignored') return PROJECT_TOOLS.map(name => ({ name }))
      if (serving === 'short') return last.allow.slice(1).map(name => ({ name }))
      return last.allow.map(name => ({ name }))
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
}

/**
 * A deployment of the board, served by the services it needs.
 * @param options - which of the two services the deployment serves.
 * @returns the contexts of the deployment.
 */
async function deployment(options: { tools?: boolean; agents?: boolean; serving?: Serving } = {}): Promise<Deployment> {
  const root = new Context()
  const restrictions: Restriction[] = []
  if (options.tools !== false) {
    await root.plugin(recordingTools(restrictions, options.serving ?? 'restricted'))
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
  return { boardCtx, agentCtx, restrictions }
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
})
