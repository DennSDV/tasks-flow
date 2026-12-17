/**
 * The knowledge-graph guidance a card run carries, and the sessions it reaches.
 *
 * The `dsh-graphify` plugin adds its own decision policy to EVERY session of
 * every workspace: that section is registered globally, so the plugin's wording
 * belongs to no run in particular. The extended guidance — the two blocks that
 * make the graph mandatory before the first file is read and that price the
 * graph's own upkeep — is not the plugin's wording: it was a local patch of the
 * installed copy of the plugin, and a local patch of a global section reaches
 * every session on the machine, including the conversations that have nothing
 * to do with the board.
 *
 * The board therefore owns the extended guidance itself and hands it to the
 * sessions it opened. The wording is byte-for-byte the wording that was
 * injected everywhere before; only its audience changed.
 *
 * @module core/graphify-guidance
 */

import type { ScopedToolLookup } from '../tool-surface.ts'

/**
 * Order of the board's guidance section.
 *
 * It sits directly after the graphify plugin's own policy section (order 250),
 * so the two read as one policy: the plugin's section says WHICH graph tool
 * answers which question, and the board's section says that the graph comes
 * FIRST and what the graph costs to keep fresh.
 */
export const GRAPHIFY_GUIDANCE_SECTION_ORDER = 251

/**
 * Name of the board's guidance section.
 *
 * A name of its own, so the section is admitted, withdrawn and superseded under
 * its own identity and never under the plugin's.
 */
export const GRAPHIFY_GUIDANCE_SECTION_NAME = 'plugin:tasks-flow:graphify-guidance'

/**
 * The graph tools the guidance names.
 *
 * The board renders the guidance only while a deployment still serves them: a
 * deployment without the graph plugin has no graph to navigate, and guidance
 * for tools that are gone is not recoverable.
 */
export const GRAPHIFY_GRAPH_TOOL_NAMES = ['query_graph', 'get_node', 'get_neighbors', 'shortest_path'] as const

/**
 * The extended knowledge-graph guidance, wording unchanged.
 *
 * The wording is the wording of the local plugin patch that used to reach every
 * session on the machine. It is reproduced here byte-for-byte, because a run
 * that navigates by the graph must be told the same thing the run that used to
 * receive it everywhere was told.
 *
 * The tool names are the plugin's own names without a prefix, which is how the
 * plugin renders them unless a deployment configures a prefix of its own.
 */
export const GRAPHIFY_BOARD_GUIDANCE = [
  '### Mandatory: Query the Graph Before Reading Files',
  '- You MUST use `query_graph` (or `get_node`, `get_neighbors`, `shortest_path`) before reading files to locate code, trace a call path, or learn how a module works.',
  '- Skipping the graph and grepping or listing files first is a failure of this instruction, not a shortcut.',
  '- Ask the graph first, then read only the files the graph points to.',
  '- A broad `query_graph` answer is the start of navigation, not navigation itself: it is cut off at the token budget, so descend to the concrete symbols with `get_node`, `get_neighbors` and `shortest_path`, and only then open the files the graph points to. When the graph can name a symbol, do not search for it again.',
  '',
  '### Freshness and Cost',
  '- A reply carrying a "Graph may be stale" notice means the graph is behind: read the source files, do not trust its edges, and do not restate the graph as fact.',
  '- After your own code changes run `graphify update .` once at the end of the change batch (no LLM cost, about 100 seconds).',
  '- Never run `graphify label` or `graphify extract --mode deep`: they call an LLM and spend tokens with no gain.',
].join('\n')

/**
 * The assembly context the guidance reads, reduced to what it needs.
 *
 * The host assembles the system prompt per step and hands the section provider
 * the session the prompt is assembled for. The board needs the session's id and
 * the scope whose tools decide whether the guidance may be rendered at all, so
 * the module depends on those two facts and not on the SDK's session type.
 */
export interface GuidanceAssemblyContext {
  /** The session the prompt is assembled for, when the assembly names one. */
  readonly session?: { readonly id?: string | undefined } | undefined
  /** The scope whose registrations decide whether the graph tools are reachable. */
  readonly scope?: unknown
}

/**
 * The sessions the board opened.
 *
 * The board knows every session it launched: the runner creates it or reuses
 * it, and the board is told the id in both cases. An id is kept for the life
 * of the service, because a session that is assembled again later — a card that
 * was sent back for rework, a session the operator went on with — must still
 * be recognized as the board's own, or the guidance would be withdrawn from a
 * run that is already following it.
 */
export class BoardSessionRegistry {
  private readonly sessions = new Set<string>()

  /**
   * Record a session the board opened.
   * @param sessionId - the id of the session the board launched.
   */
  mark(sessionId: string): void {
    if (sessionId === '') return
    this.sessions.add(sessionId)
  }

  /**
   * Answer whether a session belongs to the board.
   * @param sessionId - the id of the session in question.
   * @returns whether the board opened this session.
   */
  has(sessionId: string | undefined): boolean {
    return sessionId !== undefined && this.sessions.has(sessionId)
  }

  /** @returns how many sessions the board opened. */
  get size(): number {
    return this.sessions.size
  }
}

/**
 * Build the provider that renders the guidance for the board's own sessions.
 *
 * A session the board did not open gets nothing: the section renders empty,
 * and an empty section is not admitted into the system prompt at all, so a
 * conversation outside the board reads the graphify plugin's own policy and
 * nothing more.
 *
 * The guidance is rendered only while the graph tools are reachable, the same
 * convention the board's own announcement follows: a deployment that serves no
 * graph has no graph to navigate, and a refused lookup is not proof that the
 * tools are gone.
 * @param owns - the answer to "is this session the board's own?".
 * @param tools - the scoped tool registry, read when the guidance renders.
 * @returns the section provider.
 */
export function graphifyGuidanceProvider(
  owns: (sessionId: string | undefined) => boolean,
  tools: () => ScopedToolLookup | undefined,
): (context: GuidanceAssemblyContext) => string {
  return (context: GuidanceAssemblyContext): string => {
    if (!owns(context.session?.id)) return ''
    const lookup = tools()
    if (lookup !== undefined && !graphToolsVisible(lookup, context.scope)) return ''
    return GRAPHIFY_BOARD_GUIDANCE
  }
}

/**
 * Answer whether the viewing scope still reaches the graph tools.
 * @param lookup - the scoped tool registry.
 * @param scope - the scope the prompt is assembled for.
 * @returns whether at least one graph tool is reachable.
 */
function graphToolsVisible(lookup: ScopedToolLookup, scope: unknown): boolean {
  for (const name of GRAPHIFY_GRAPH_TOOL_NAMES) {
    try {
      if (lookup.get(name, scope) !== undefined) return true
    } catch {
      // A refused lookup is not proof the tool is gone; keep the guidance.
      return true
    }
  }
  return false
}
