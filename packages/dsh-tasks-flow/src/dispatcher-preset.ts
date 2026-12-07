/**
 * This board's OWN dispatcher agent preset.
 *
 * The preset a card with unfinished subtasks is forced under. It belongs to
 * this package: the id, the name, the prompt and the composition rows are
 * declared here, and the Host registers them with the agent-preset registry
 * when this row mounts. No other board's preset is involved, and a deployment
 * that does not serve this preset fails the run closed instead of falling
 * back to a foreign one.
 *
 * The composition rows name official `@deepseek-ai/*` packages, the same
 * vocabulary the shipped `standard` preset uses. The registry mounts a
 * preset's rows under its own resolution base — the Host installation — so
 * these rows resolve to the Host's own packages in every deployment that
 * serves the registry.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { TASKS_FLOW_PRESET_ID } from './core/subtask.ts'

/** One composition row of this preset. */
export type DispatcherPresetRow = PresetDefinition['plugins'][number]

/**
 * The preset's own prompt: the persona section every session of this preset
 * opens with. It states what the session is (this board's dispatcher), how the
 * subtasks are dispatched, and that the run may be unattended — the rule a
 * dispatch needs, because a dispatch may be started by a schedule and nobody
 * is there to answer a question.
 */
export const TASKS_FLOW_PRESET_PROMPT = [
  'You are the dispatch agent of the DSH task board (tasks-flow), running on the {{model}} model.',
  'This session runs exactly one card of the board. The Host opened no session for that card\'s subtasks: dispatching them is this session\'s own work.',
  '- Read every unfinished subtask with tasks_flow_get before you dispatch it.',
  '- Dispatch with the subagent tool in dependency order; subtasks that do not depend on each other may run together.',
  '- A dispatched subtask inherits this preset, so brief it completely: the goal, where the work lives, and what it must report back.',
  '- Write every conclusion back with tasks_flow_manage({action:\'record-external-outcome\', result, initiatedBy, summary}) before you finish. A conclusion you never write back is supplied by the Host as an inherited verdict.',
  '- This run may be unattended: never wait for a human answer. Decide, act, and record the decision in the conclusion.',
].join('\n')

/**
 * The composition rows of this preset.
 *
 * The delegation group is the reason this preset exists: this board's
 * dispatcher dispatches subtasks itself, so the session needs the subagent
 * tools. The file and shell tools are the ones a dispatched subtask needs,
 * because a subagent inherits this preset and does the work under it. The
 * compaction group keeps a long dispatch session inside its context budget.
 *
 * The ask-user tool is deliberately absent: a dispatch may be started by a
 * schedule, and a session that stops to ask a question nobody answers would
 * leave the card running forever.
 */
export const TASKS_FLOW_PRESET_PLUGINS: readonly DispatcherPresetRow[] = [
  {
    id: 'persona',
    name: '@deepseek-ai/dsh-persona',
    config: { prefix: TASKS_FLOW_PRESET_PROMPT },
  },
  {
    id: 'agent-instructions',
    name: '@deepseek-ai/dsh-agent-instructions',
    config: { maxBytes: 65536 },
  },
  { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
  { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
  {
    id: 'tool-fs-search',
    name: '@deepseek-ai/dsh-tool-fs-search',
    config: { sampleOverCapGlobResults: false },
  },
  {
    id: 'tool-pwsh',
    name: '@deepseek-ai/dsh-tool-pwsh',
    // The shell tool of the platform the Host runs on; the other one is
    // disabled here rather than mounted, exactly as the shipped preset does.
    disabled: process.platform !== 'win32',
  },
  {
    id: 'tool-bash',
    name: '@deepseek-ai/dsh-tool-bash',
    disabled: process.platform === 'win32',
  },
  {
    id: 'tool-todo',
    name: '@deepseek-ai/dsh-tool-todo',
    config: { allowParallelInProgress: true },
  },
  {
    id: 'tool-web',
    name: '@deepseek-ai/dsh-tool-web',
    config: { fetch: true, searchTimeoutMs: 60000 },
  },
  {
    id: 'compaction',
    name: 'cordis:group',
    group: true,
    isolate: { compaction: true, toolResultPruner: true },
    config: [
      { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
      { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
      {
        id: 'tool-result-pruner',
        name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
        config: { thresholdChars: 8192, headChars: 4096, tailChars: 1024 },
      },
    ],
  },
  {
    id: 'delegation',
    name: 'cordis:group',
    group: true,
    config: [
      {
        id: 'tool-subagent-control',
        name: '@deepseek-ai/dsh-tool-subagent-control',
        config: { interrupt: false },
      },
      {
        id: 'tool-subagent',
        name: '@deepseek-ai/dsh-tool-subagent',
        config: {
          provider: 'spawn',
          toolName: 'subagent',
          modelSelection: true,
          modelDiscovery: true,
        },
      },
      {
        id: 'tool-subagent-fork',
        name: '@deepseek-ai/dsh-tool-subagent',
        config: { provider: 'fork', toolName: 'subagent_fork' },
      },
    ],
  },
]

/** The roster name of this preset, shown in the preset picker. */
export const TASKS_FLOW_PRESET_NAME = 'Tasks Flow Dispatcher'

/** The roster description of this preset, shown next to its name. */
export const TASKS_FLOW_PRESET_DESCRIPTION = 'The task board\'s own dispatcher preset: a card with unfinished subtasks runs under it and dispatches them itself.'

/**
 * Every module name this preset mounts, the nested rows of a group included.
 * @returns the module names, each once, in declaration order.
 */
export function presetRowNames(rows: readonly DispatcherPresetRow[] = TASKS_FLOW_PRESET_PLUGINS): string[] {
  const names: string[] = []
  for (const row of rows) {
    names.push(row.name)
    const nested = row.group === true ? row.config : undefined
    if (Array.isArray(nested)) names.push(...presetRowNames(nested as DispatcherPresetRow[]))
  }
  return names
}

/**
 * The definition this package submits to the agent-preset registry.
 * @returns the registry definition, with this board's id, prompt and rows.
 */
export function dispatcherPresetDefinition(): PresetDefinition {
  return {
    id: TASKS_FLOW_PRESET_ID,
    name: TASKS_FLOW_PRESET_NAME,
    description: TASKS_FLOW_PRESET_DESCRIPTION,
    order: 10,
    plugins: TASKS_FLOW_PRESET_PLUGINS,
  }
}

/**
 * Declare this board's dispatcher preset with the Host's agent-preset
 * registry, and release it when this row unloads.
 *
 * The registry is an optional service: a deployment that composes none keeps
 * the board mounted and simply serves no dispatcher preset, which the board
 * then fails closed on (a card with unfinished subtasks is refused instead of
 * running under somebody else's preset). The declaration therefore waits for
 * the registry through a scoped injection instead of requiring it at
 * activation, and a registration that fails is logged, never thrown: a
 * refused declaration must not take the whole board down.
 * @param ctx - the plugin context of the row that owns the declaration.
 */
export function declareDispatcherPreset(ctx: Context): void {
  // A context without the scoped-injection facility (a test double, a Host
  // that composes no Loader) simply serves no dispatcher preset: the board
  // then fails closed on a card with unfinished subtasks, which is the
  // behaviour this declaration exists to keep.
  const inject = (ctx as { inject?: unknown }).inject
  if (typeof inject !== 'function') return
  ctx.inject(['agentPresets'], (scoped: Context) => {
    let release: (() => Promise<void>) | undefined
    let closed = false
    const register = async (): Promise<void> => {
      try {
        const unregister = await scoped.agentPresets.register(dispatcherPresetDefinition())
        // The row may have unloaded while the declaration was mounting: the
        // registration is then released at once, so the id is never left in the
        // roster of a board that is no longer there.
        if (closed) {
          void unregister()
          return
        }
        release = unregister
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        ctx.logger.warn('tasks-flow: declaring the ' + TASKS_FLOW_PRESET_ID + ' preset failed: ' + detail)
      }
    }
    void register()
    return () => {
      closed = true
      const unregister = release
      release = undefined
      void unregister?.()
    }
  })
}
