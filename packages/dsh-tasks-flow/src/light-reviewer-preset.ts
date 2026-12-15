/**
 * This board's OWN light-reviewer agent preset.
 *
 * A light review judges the ACCOUNT of a card, and the board already masks the
 * reviewer session down to the three board tools. The mask decides what the
 * session may CALL; it says nothing about what the session is TOLD: under the
 * deployment's default preset the reviewer still opened with the full agent
 * system prompt, the workspace instructions, the skills catalog, the session
 * snapshot and the time reminder — some twenty-five thousand characters of
 * prose about tools, mechanisms and files this reviewer neither has nor needs.
 *
 * A preset is the complete agent composition of the session that runs under
 * it, so this one declares a single row: the persona, marked `complete`, which
 * makes that one line the whole system prompt and suppresses every other
 * section, while `includeRuntimeContext: false` drops the runtime snapshot the
 * agent loop would otherwise splice into the conversation. The board's own
 * tools are registered by this plugin at the root scope, so they reach the
 * session without any preset row, exactly as the dispatcher preset's sessions
 * read the board.
 *
 * The launch passes this preset SOFTLY: a deployment that does not serve it
 * (no registry, a broken declaration, the legacy Agent Teams runtime) runs the
 * light review under the default preset with the mask — the preset is the
 * smaller prompt, never the safety property.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'

/** The registry id of this board's light-reviewer preset. */
export const TASKS_FLOW_LIGHT_REVIEW_PRESET_ID = 'tasks-flow-light-reviewer'

/**
 * The whole system prompt of a light reviewer: one line that says what the
 * session is. Everything the review needs — the card, the round, the verdict
 * format — arrives in the user prompt the board assembles for this review.
 */
export const LIGHT_REVIEW_PRESET_PROMPT = 'You are the light reviewer of a task board card.'

/** The single composition row of this preset. */
export const LIGHT_REVIEW_PRESET_PLUGINS: readonly PresetDefinition['plugins'][number][] = [
  {
    id: 'persona',
    name: '@deepseek-ai/dsh-persona',
    config: {
      prefix: LIGHT_REVIEW_PRESET_PROMPT,
      complete: true,
      includeRuntimeContext: false,
    },
  },
]

/** The roster name of this preset, shown in the preset picker. */
export const LIGHT_REVIEW_PRESET_NAME = 'Tasks Flow Light Reviewer'

/** The roster description of this preset, shown next to its name. */
export const LIGHT_REVIEW_PRESET_DESCRIPTION = 'The task board\'s internal shape of a light review: one persona line as the whole system prompt, no tools, no instructions, no skills, no time context.'

/**
 * The definition this package submits to the agent-preset registry.
 * @returns the registry definition, with this board's id and its one row.
 */
export function lightReviewerPresetDefinition(): PresetDefinition {
  return {
    id: TASKS_FLOW_LIGHT_REVIEW_PRESET_ID,
    name: LIGHT_REVIEW_PRESET_NAME,
    description: LIGHT_REVIEW_PRESET_DESCRIPTION,
    order: 11,
    plugins: LIGHT_REVIEW_PRESET_PLUGINS,
  }
}

/**
 * Declare this board's light-reviewer preset with the Host's agent-preset
 * registry, and release it when this row unloads.
 *
 * The declaration follows the dispatcher preset's rule exactly: it waits for
 * the registry through a scoped injection instead of requiring it at
 * activation, and a failed registration is logged, never thrown — the board
 * keeps working, its light reviews just run under the deployment's default
 * preset until a soft pin lets them shrink again.
 * @param ctx - the plugin context of the row that owns the declaration.
 */
export function declareLightReviewerPreset(ctx: Context): void {
  const inject = (ctx as { inject?: unknown }).inject
  if (typeof inject !== 'function') return
  ctx.inject(['agentPresets'], (scoped: Context) => {
    let release: (() => Promise<void>) | undefined
    let closed = false
    const register = async (): Promise<void> => {
      try {
        const unregister = await scoped.agentPresets.register(lightReviewerPresetDefinition())
        if (closed) {
          void unregister()
          return
        }
        release = unregister
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        ctx.logger.warn('tasks-flow: declaring the ' + TASKS_FLOW_LIGHT_REVIEW_PRESET_ID + ' preset failed: ' + detail)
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
