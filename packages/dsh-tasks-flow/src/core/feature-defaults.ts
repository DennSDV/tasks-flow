/**
 * The execution settings a task of a feature starts from.
 *
 * A feature is a container: it is not run on its own, it runs the tasks inside
 * it, and its own settings ARE the defaults those tasks start from. This
 * module is the ONE place that rule lives, so the Host (which writes the card)
 * and the browser (which opens the dialog on it) cannot drift apart.
 *
 * Only what the feature STATES is read here. A setting the feature says
 * nothing about keeps the ordinary way of a new card, and a setting the caller
 * states explicitly wins over the feature's own — that order is applied by the
 * Host (core/use-cases/task-create.ts), this module only reads.
 *
 * The PERMISSION is the one setting that never travels: it is not copied onto
 * a card at creation, because doing so would also have to copy the parent's
 * human confirmation to keep the card runnable, and a detached child would
 * keep both — one confirmed parent would mint unbounded confirmed elevated
 * roots. It is resolved along the ancestor chain at launch instead
 * (core/subtask.ts), which is what makes detaching remove the inheritance by
 * construction. A feature that states a binding therefore leaves its tasks
 * unbound, and the launch hands them the feature's own binding.
 *
 * The SCHEDULE is not part of it either: a plan says WHEN a card runs, not how
 * it runs, and a feature is not run at all — its plan belongs to the card it
 * was armed on. The providers' own block (the card's `integrations`) is the
 * provider's own per-card configuration and is filled by the provider when it
 * composes the new card.
 */
import type { CardIsolationMode } from './branch-isolation.ts'
import { reviewLevelOf, type GateMode, type ReviewLevel } from './review-level.ts'
import type { TaskRecord } from './tasks.ts'
import { testModeFromLegacy, type TestMode } from './test-gate.ts'

/** The settings a task of a feature starts from; an absent one is not stated. */
export interface FeatureTaskSettings {
  /** The project the tasks of this feature run in. */
  workspaceId?: string
  /** The agent preset the tasks of this feature are composed from. */
  mode?: string
  /** The model the tasks of this feature run on. */
  model?: string
  /** The reasoning level bound to that model. */
  reasoningEffort?: string
  /** Whether the tasks of this feature are asked to write down what they produced. */
  reportResults?: boolean
  /** Whether the tasks of this feature are tested before they count as finished. */
  needTest?: boolean
  /** Who takes the Test stage of those tasks. */
  needTestMode?: GateMode
  /** How the board takes the test stage of those tasks. */
  testMode?: TestMode
  /** How many automatic fixes those tasks may spend on a red test. */
  testAutoFix?: number
  /** Whether the tasks of this feature are reviewed before they count as finished. */
  needReview?: boolean
  /** The level of the Review stage of those tasks. */
  reviewLevel?: ReviewLevel
  /** Whether later runs of those tasks continue in the previous run's session. */
  reuseSession?: boolean
  /** How those tasks ask for their run to be isolated. */
  isolationMode?: CardIsolationMode
}

/**
 * The execution settings of a feature, read as the defaults of its tasks.
 *
 * @param feature - the feature the task belongs to.
 * @returns the settings the feature states; a setting it says nothing about is absent.
 */
export function featureTaskSettings(feature: TaskRecord): FeatureTaskSettings {
  // The test gate of the feature is read from the mode it names, and from the
  // OLD pair of fields when it names none: a feature written before the gate
  // was one field still states what it states.
  const testMode = feature.testMode
    ?? (feature.needTest === undefined && feature.needTestMode === undefined
      ? undefined
      : testModeFromLegacy({ needTest: feature.needTest, needTestMode: feature.needTestMode }))
  return {
    ...(feature.workspaceId === undefined ? {} : { workspaceId: feature.workspaceId }),
    ...(feature.mode === undefined ? {} : { mode: feature.mode }),
    ...(feature.model === undefined ? {} : { model: feature.model }),
    ...(feature.reasoningEffort === undefined ? {} : { reasoningEffort: feature.reasoningEffort }),
    ...(feature.reportResults === undefined ? {} : { reportResults: feature.reportResults }),
    ...(feature.needTest === undefined ? {} : { needTest: feature.needTest }),
    ...(feature.needTestMode === undefined ? {} : { needTestMode: feature.needTestMode }),
    ...(testMode === undefined ? {} : { testMode }),
    ...(feature.testAutoFix === undefined ? {} : { testAutoFix: feature.testAutoFix }),
    ...(feature.needReview === undefined ? {} : { needReview: feature.needReview }),
    // The level of the feature's review: a feature written before the level
    // existed states it through the old gate mode, and the migration rules
    // speak for it, exactly as they do at load.
    ...(feature.reviewLevel === undefined && feature.needReviewMode === undefined
      ? {}
      : { reviewLevel: reviewLevelOf(feature) }),
    ...(feature.reuseSession === undefined ? {} : { reuseSession: feature.reuseSession }),
    ...(feature.isolationMode === undefined ? {} : { isolationMode: feature.isolationMode }),
  }
}
