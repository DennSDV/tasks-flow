/**
 * Tasks Flow settings for availability, agent announcement, and optional Host
 * idle-sleep protection. Registers into the `web-ui.plugin.item` child slot
 * the Web UI plugin group renders, bound to the `tasks-flow` namespace.
 */

import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TestInfraMode } from '../core/test-infra.ts'
import { useEffect, useState } from 'react'
import type { TasksFlowPowerSnapshot } from '../protocol.ts'
import type { TasksFlowExtensionDispatch } from '../core/extension.ts'
import type { ExecutionPresetOption } from '../core/controller.ts'
import { TASK_PERMISSIONS } from '../core/tasks.ts'
import { parseModelRoute } from '../core/model-catalog.ts'
import { DEFAULT_WORK_REPORT_INSTRUCTION } from '../core/work-report.ts'
import { DEFAULT_CARD_LAUNCH_INSTRUCTION } from '../core/launch-context.ts'
import { isSubtaskDepthChoice } from '../core/subtask.ts'
import {
  REVIEW_DETAIL_LEVELS,
  REVIEW_EXPRESSION_LEVELS,
  REVIEW_OUTPUT_LANGUAGES,
  type ReviewDetailLevel,
  type ReviewExpressionLevel,
  type ReviewOutputLanguage,
} from '../core/review-settings.ts'
import { TEXT_LENGTH_MIN } from '../core/text-limits.ts'
import { SESSION_POLL_MAX_SECONDS, SESSION_POLL_MIN_SECONDS } from '../core/poll-cadence.ts'
import { RUN_LAUNCH_WIDTH_MAX, RUN_LAUNCH_WIDTH_MIN } from '../core/launch-width.ts'
import { TEST_TIMEOUT_MAX_MINUTES, TEST_TIMEOUT_MIN_MINUTES } from '../core/test-gate.ts'
import { PluginSettingsCard } from './PluginSettingsCard.tsx'
import { TasksFlowSettingsBody } from './TasksFlowSettingsBody.tsx'
import { CLIENT_API_PREFIX, useTasksFlowModelCatalog } from './settings-model-catalog.ts'
import {
  CardForm,
  booleanField,
  choiceField,
  numberField,
  textField,
  type CardActions,
  type CardShell,
  type FieldSpec,
  type FieldState as CardFieldState,
} from './settings-form.ts'
import settingsCss from './board-settings.module.css'

/**
 * The roster-poll cadence field: a whole number of seconds inside the
 * supported range, because the Host schema (`sessionPollSeconds`) is numeric.
 * A draft outside the range blocks the save instead of staging a value the
 * Host would clamp behind the user's back.
 */
function sessionPollField(): FieldSpec {
  return {
    field: 'sessionPollSeconds',
    entry: 'type',
    format: value => typeof value === 'number' && Number.isInteger(value) ? String(value) : '',
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      if (!/^\d+$/.test(trimmed)) return undefined
      const seconds = Number(trimmed)
      return seconds >= SESSION_POLL_MIN_SECONDS && seconds <= SESSION_POLL_MAX_SECONDS
        ? { kind: 'set', value: seconds }
        : undefined
    },
  }
}

/**
 * The depth field: a choice among the supported levels whose draft text is a
 * number, because the Host schema (`maxSubtaskDepth`) is numeric. A draft
 * outside the range blocks the save instead of staging a value the Host
 * refuses.
 */
function subtaskDepthField(): FieldSpec {
  return {
    field: 'maxSubtaskDepth',
    entry: 'pick',
    format: value => typeof value === 'number' && Number.isInteger(value) ? String(value) : '',
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      return isSubtaskDepthChoice(trimmed) ? { kind: 'set', value: Number(trimmed) } : undefined
    },
  }
}

/**
 * The run-launch width field: a whole number of concurrent launches inside the
 * supported range, because the Host schema (`runLaunchWidth`) is numeric. A
 * draft outside the range blocks the save instead of staging a value the Host
 * would clamp behind the user's back.
 */
function runLaunchWidthField(): FieldSpec {
  return {
    field: 'runLaunchWidth',
    entry: 'type',
    format: value => typeof value === 'number' && Number.isInteger(value) ? String(value) : '',
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      if (!/^\d+$/.test(trimmed)) return undefined
      const width = Number(trimmed)
      return width >= RUN_LAUNCH_WIDTH_MIN && width <= RUN_LAUNCH_WIDTH_MAX
        ? { kind: 'set', value: width }
        : undefined
    },
  }
}

/**
 * The daily token cap field: whole tokens, 0 for "no gate". Every non-negative
 * whole number is a legal cap, so the draft only has to be one; a blank draft
 * clears the entry back to the schema default (0).
 */
function spendBudgetField(): FieldSpec {
  return {
    field: 'spendBudgetTokens',
    entry: 'type',
    format: value => typeof value === 'number' && Number.isInteger(value) ? String(value) : '',
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      if (!/^\d+$/.test(trimmed)) return undefined
      return { kind: 'set', value: Number(trimmed) }
    },
  }
}

/**
 * One text-length limit field: how long a text the board stores may be.
 *
 * The meaning of the value belongs to `core/text-limits.ts` (the one home both
 * halves of the board read it from): a negative value means no length limit, 0
 * means the text is not stored at all, and a positive value is the number of
 * characters the text is cut to. This field therefore accepts every whole
 * number from the "no limit" reading upwards, and refuses anything else —
 * a draft below the floor or a fraction would be a length the Host cannot
 * store, so it blocks the save instead of staging a value the Host refuses.
 * @param field - the configuration key this field edits.
 * @returns the field spec.
 */
function textLengthField(field: string): FieldSpec {
  return numberField(field, { integer: true, min: TEXT_LENGTH_MIN })
}

/**
 * The work-report instruction field: the text every card run ends with, as the
 * operator wrote it.
 *
 * The field is prefilled with the board's own wording when the configuration
 * document carries none, so the operator edits the instruction that is in use
 * rather than a blank box: the stored value wins when there is one, and the
 * built-in wording stands in for a document that has none.
 * @returns the field spec.
 */
function workReportInstructionField(): FieldSpec {
  return {
    field: 'workReportInstruction',
    entry: 'type',
    format: value => typeof value === 'string' && value.trim() !== '' ? value : DEFAULT_WORK_REPORT_INSTRUCTION,
    parse: (text) => {
      const trimmed = text.trim()
      return trimmed === '' ? { kind: 'clear' } : { kind: 'set', value: trimmed }
    },
  }
}

/**
 * The launch-context instruction field: the text every card-pressed run ends
 * with, as the operator wrote it.
 *
 * The field is prefilled with the board's own wording when the configuration
 * document carries none, so the operator edits the instruction that is in use
 * rather than a blank box: the stored value wins when there is one, and the
 * built-in wording stands in for a document that has none.
 * @returns the field spec.
 */
function cardLaunchInstructionField(): FieldSpec {
  return {
    field: 'cardLaunchInstruction',
    entry: 'type',
    format: value => typeof value === 'string' && value.trim() !== '' ? value : DEFAULT_CARD_LAUNCH_INSTRUCTION,
    parse: (text) => {
      const trimmed = text.trim()
      return trimmed === '' ? { kind: 'clear' } : { kind: 'set', value: trimmed }
    },
  }
}

/**
 * The model-route field: blank inherits the host model catalog default, and a
 * non-blank draft must be a qualified provider/model route. An unparseable
 * draft blocks the save instead of storing a route nothing can resolve.
 * The new-card default model uses this gate so it accepts exactly the routes
 * an execution can pin.
 */
function modelRouteField(field: string): FieldSpec {
  return {
    field,
    entry: 'pick',
    format: value => typeof value === 'string' ? value : '',
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      return parseModelRoute(trimmed) === undefined ? undefined : { kind: 'set', value: trimmed }
    },
  }
}

/**
 * The merge-back branch field: the branch an isolated card run merges back
 * into when it ends, as free text. A blank draft clears the entry, which
 * leaves the merge back on the repository's current branch.
 */
function branchIsolationBaseBranchField(): FieldSpec {
  return {
    field: 'branchIsolationBaseBranch',
    entry: 'type',
    format: value => typeof value === 'string' ? value : '',
    parse: (text) => {
      const trimmed = text.trim()
      return trimmed === '' ? { kind: 'clear' } : { kind: 'set', value: trimmed }
    },
  }
}

/**
 * The test-command field: the command the board runs to test a card, as free
 * text. A blank draft clears the entry, which leaves the board without a test
 * — a state of the card, not a broken configuration.
 */
function testCommandField(): FieldSpec {
  return {
    field: 'testCommand',
    entry: 'type',
    format: value => typeof value === 'string' ? value : '',
    parse: (text) => {
      const trimmed = text.trim()
      return trimmed === '' ? { kind: 'clear' } : { kind: 'set', value: trimmed }
    },
  }
}

/**
 * The report-path field: where the test script writes its report, relative to
 * the root of the checkout the test runs in. A blank draft clears the entry,
 * which leaves the board reading no report at all.
 */
function testReportPathField(): FieldSpec {
  return {
    field: 'testReportPath',
    entry: 'type',
    format: value => typeof value === 'string' ? value : '',
    parse: (text) => {
      const trimmed = text.trim()
      return trimmed === '' ? { kind: 'clear' } : { kind: 'set', value: trimmed }
    },
  }
}

/**
 * The timeout field: how long the board waits for the test script, in whole
 * minutes. A draft outside the supported range blocks the save instead of
 * staging a value the Host would clamp behind the user's back.
 */
function testTimeoutMinutesField(): FieldSpec {
  return numberField('testTimeoutMinutes', { integer: true, min: TEST_TIMEOUT_MIN_MINUTES, max: TEST_TIMEOUT_MAX_MINUTES })
}

/** The tasks-flow fields this card edits (the namespace's full schema). */
export interface TasksFlowSettings {
  /** Master switch for the plugin. */
  enabled?: boolean
  /** Whether the board announces itself in every agent's system prompt. */
  announceToAgent?: boolean
  /** Prevent host idle sleep while sessions run or schedules are armed. */
  preventIdleSleep?: boolean
  /**
   * Whether the operator's own reverse proxy or tunnel may speak for the
   * browser (default off). Volatile, so the board's fence reads it per request.
   */
  trustForwardedProxy?: boolean
  /** Subtask depth limit (1..3); 1 means a single level of subtasks. */
  maxSubtaskDepth?: number
  /** Roster-poll cadence in seconds while the board has work to reconcile. */
  sessionPollSeconds?: number
  /**
   * How many run launches may be in flight at once (1..16, default 3). One run
   * opens its whole subtree, so this bounds the burst of sessions a single run
   * action creates; members enter the running column in batches, none is dropped.
   */
  runLaunchWidth?: number
  /**
   * Daily token ceiling for the work this board dispatches; 0 means no gate.
   * Tokens, not money: only DeepSeek's own routes are priced.
   */
  spendBudgetTokens?: number
  /**
   * Agent preset the create dialog of this board opens with. Blank pins
   * nothing, so a new card follows the deployment default as before.
   */
  cardDefaultMode?: string
  /** Permission the create dialog opens with; blank applies no default. */
  cardDefaultPermission?: string
  /** Execution model route the create dialog opens with; blank applies none. */
  cardDefaultModel?: string
  /**
   * Reasoning level bound to `cardDefaultModel`; it applies only while a
   * card's final model IS that configured route, and is inert without one.
   */
  cardDefaultReasoningEffort?: string
  /**
   * Language the automatic reviewer writes its verdict reason and findings
   * in; `en` (today's behaviour) by default. A board setting: it reaches
   * every future review session, and no card carries one of its own.
   */
  reviewOutputLanguage?: ReviewOutputLanguage
  /**
   * Which remarks the automatic reviewer keeps: `all` (every found remark,
   * today's behaviour), `no-minor` (skip the minor ones), or
   * `critical-only` (serious remarks only).
   */
  reviewDetailLevel?: ReviewDetailLevel
  /**
   * How the automatic reviewer words its remarks: `as-is` (its own wording,
   * today's behaviour), `technical` (precise technical language), or
   * `plain` (everyday language a non-specialist can act on).
   */
  reviewExpressionLevel?: ReviewExpressionLevel
  /**
   * The work-report instruction every card run ends with. Blank means the
   * board's own wording; a value of the operator's replaces it.
   */
  workReportInstruction?: string
  /**
   * The launch-context instruction every card-pressed run ends with. Blank
   * means the board's own wording; a value of the operator's replaces it.
   */
  cardLaunchInstruction?: string
  /**
   * The branch every isolated card run merges back into. Blank merges back
   * into the repository's current branch.
   */
  branchIsolationBaseBranch?: string
  /**
   * The command the board runs to test a card, in the root of the temporary
   * checkout the test runs in. Blank means the board has no test at all.
   */
  testCommand?: string
  /**
   * Where the test script writes its report, relative to the root of that
   * checkout. Blank means the board reads no report.
   */
  testReportPath?: string
  /**
   * How long the board waits for the test script, in minutes; 60 by default.
   */
  testTimeoutMinutes?: number
  /**
   * Longest summary one run result may carry. -1 means no length limit, 0
   * means the summary is not stored at all, and a positive value is the
   * number of characters the summary is cut to.
   */
  runResultSummaryMaxLength?: number
  /**
   * Longest short outcome one run result may carry; -1 means no limit, 0
   * means the outcome is not stored at all.
   */
  runResultResultMaxLength?: number
  /**
   * Longest open question one run result may carry; -1 means no limit, 0
   * means the questions are not stored at all.
   */
  runResultQuestionMaxLength?: number
  /**
   * Longest step one run result may carry; -1 means no limit, 0 means the
   * steps are not stored at all.
   */
  runResultStepMaxLength?: number
  /**
   * Longest file path one run result may carry; -1 means no limit, 0 means
   * the files are not stored at all.
   */
  runResultFileMaxLength?: number
  /**
   * Longest comment one result file may carry; -1 means no limit, 0 means the
   * comments are not stored at all.
   */
  runResultFileCommentMaxLength?: number
  /**
   * Longest commit reference one run result may carry; -1 means no limit, 0
   * means the commits are not stored at all.
   */
  runResultCommitMaxLength?: number
  /**
   * Longest prompt snapshot one run result may carry; -1 means no limit, 0
   * means the prompt snapshot is not stored at all.
   */
  runResultPromptMaxLength?: number
  /**
   * Longest prompt snapshot the Host writes into a run result; -1 means no
   * limit, 0 means no snapshot is written.
   */
  runResultPromptSnapshotMaxLength?: number
  /**
   * Longest closing summary one execution may carry; -1 means no limit, 0
   * means no closing summary is recorded at all.
   */
  executionSummaryMaxLength?: number
}

/** What the tasks-flow card renders. */
export interface TasksFlowSettingsCardState extends CardShell {
  /** Master switch. */
  enabled: CardFieldState
  /** System-prompt announcement flag. */
  announceToAgent: CardFieldState
  /** Idle-system-sleep protection flag. */
  preventIdleSleep: CardFieldState
  /** Forwarded-request trust flag. */
  trustForwardedProxy: CardFieldState
  /** Subtask depth limit field. */
  maxSubtaskDepth: CardFieldState
  /** Roster-poll cadence field. */
  sessionPollSeconds: CardFieldState
  /** Run-launch admission width field. */
  runLaunchWidth: CardFieldState
  /** Daily token cap field. */
  spendBudgetTokens: CardFieldState
  /** New-card default agent preset. */
  cardDefaultMode: CardFieldState
  /** New-card default permission. */
  cardDefaultPermission: CardFieldState
  /** New-card default model route. */
  cardDefaultModel: CardFieldState
  /** New-card default reasoning level. */
  cardDefaultReasoningEffort: CardFieldState
  /** Auto-review output language field. */
  reviewOutputLanguage: CardFieldState
  /** Auto-review detail level field. */
  reviewDetailLevel: CardFieldState
  /** Auto-review expression level field. */
  reviewExpressionLevel: CardFieldState
  /** The work-report instruction every card run ends with. */
  workReportInstruction: CardFieldState
  /** The launch-context instruction every card-pressed run ends with. */
  cardLaunchInstruction: CardFieldState
  /** The merge-back branch field. */
  branchIsolationBaseBranch: CardFieldState
  /** The test command field. */
  testCommand: CardFieldState
  /** The test report path field. */
  testReportPath: CardFieldState
  /** The test timeout field. */
  testTimeoutMinutes: CardFieldState
  /** The run-result summary length limit field. */
  runResultSummaryMaxLength: CardFieldState
  /** The run-result short outcome length limit field. */
  runResultResultMaxLength: CardFieldState
  /** The open-question length limit field. */
  runResultQuestionMaxLength: CardFieldState
  /** The run-result step length limit field. */
  runResultStepMaxLength: CardFieldState
  /** The run-result file path length limit field. */
  runResultFileMaxLength: CardFieldState
  /** The result-file comment length limit field. */
  runResultFileCommentMaxLength: CardFieldState
  /** The run-result commit reference length limit field. */
  runResultCommitMaxLength: CardFieldState
  /** The run-result prompt snapshot length limit field. */
  runResultPromptMaxLength: CardFieldState
  /** The Host-written prompt snapshot length limit field. */
  runResultPromptSnapshotMaxLength: CardFieldState
  /** The closing execution summary length limit field. */
  executionSummaryMaxLength: CardFieldState
  /**
   * The deployment's agent-preset roster, published by the runtime read the
   * plugin wires; undefined until it answers, which leaves the default-preset
   * field offering the inherit choice alone.
   */
  presets?: readonly ExecutionPresetOption[]
}

/** The registration-side face the card's slot entry injects. */
export interface TasksFlowSettingsCardFace extends CardActions {
  hooks: {
    /**
     * Card snapshot bound by the renderer as `useTasksFlowSettingsCard`.
     *
     * The key is namespaced: a renderer standard-source hook is a GLOBAL
     * name, and the renderer rejects a duplicate root hook (`duplicate root
     * standard hook`). Another board publishes its own hook key, so two cards
     * would collide the moment both boards render in the same page.
     */
    tasksFlowSettingsCard: SnapshotStore<TasksFlowSettingsCardState>
  }
  /** Deliver one provider action over the board's same-origin channel. */
  dispatch: TasksFlowExtensionDispatch
  /** Write one workspace's test-infrastructure settings (mode, cron, doctor flag). */
  setTestInfraConfig(workspaceId: string, patch: {
    mode?: TestInfraMode
    doctorCron?: string
    doctorEnabled?: boolean
  }): Promise<boolean>
}

/**
 * The board's configuration surface: the live state of the `tasks-flow`
 * settings document and the actions that write it.
 *
 * The document is the Host's own configuration document for this plugin
 * (the profile entry's settings namespace), so the configuration window and
 * the settings page's plugin card read and write ONE document. A value
 * changed in one surface is the value the other one shows.
 */
export interface TasksFlowConfigurationFace {
  /** Read the live state of the configuration document. */
  getSnapshot(): TasksFlowSettingsCardState
  /** Subscribe to state changes. */
  subscribe(listener: () => void): () => void
  /** The write actions of the configuration document. */
  actions: CardActions
  /** Write one workspace's test-infrastructure settings (mode, cron, doctor flag). */
  setTestInfraConfig(workspaceId: string, patch: {
    mode?: TestInfraMode
    doctorCron?: string
    doctorEnabled?: boolean
  }): Promise<boolean>
}

/** Bridges the `tasks-flow` settings form onto the card's staged form. */
export class TasksFlowSettingsCardController {
  private readonly form: CardForm<TasksFlowSettings>
  private readonly store: SnapshotStore<TasksFlowSettingsCardState>
  /** The bound configuration document, kept for the nested per-workspace writes. */
  private readonly scope: ConfigForm<TasksFlowSettings>
  /** The deployment's agent-preset roster, once its runtime read has answered. */
  private presets: readonly ExecutionPresetOption[] | undefined

  /** @param scope - the bound configuration form for the `tasks-flow` namespace. */
  constructor(scope: ConfigForm<TasksFlowSettings>, private readonly dispatch: TasksFlowExtensionDispatch) {
    this.scope = scope
    this.form = new CardForm(scope, [
      booleanField('enabled'),
      booleanField('announceToAgent'),
      booleanField('preventIdleSleep'),
      booleanField('trustForwardedProxy'),
      subtaskDepthField(),
      sessionPollField(),
      runLaunchWidthField(),
      spendBudgetField(),
      // The new-card defaults: blank is a real value every one of them keeps
      // ("apply no default"), which is why they are applied like any other field
      // and only their parse rules differ.
      textField('cardDefaultMode', 'pick'),
      choiceField('cardDefaultPermission', TASK_PERMISSIONS),
      modelRouteField('cardDefaultModel'),
      textField('cardDefaultReasoningEffort', 'pick'),
      // The auto-review output: language, detail level and expression level
      // of every future reviewer session. These belong to the BOARD, not to
      // a card; each is a closed choice, so a pick applies immediately.
      choiceField('reviewOutputLanguage', REVIEW_OUTPUT_LANGUAGES),
      choiceField('reviewDetailLevel', REVIEW_DETAIL_LEVELS),
      choiceField('reviewExpressionLevel', REVIEW_EXPRESSION_LEVELS),
      // The work-report instruction: the operator edits the text every card run
      // ends with. The field shows the instruction in use — the operator's own
      // wording, or the board's when the document carries none.
      workReportInstructionField(),
      // The launch-context instruction: the operator edits the text every
      // card-pressed run ends with. The field shows the instruction in use —
      // the operator's own wording, or the board's when the document carries
      // none.
      cardLaunchInstructionField(),
      // The branch isolation: the branch an isolated card run's result
      // merges back into. The MODE is a card setting, not a deployment one.
      branchIsolationBaseBranchField(),
      // The board's own test: the command that runs the project's test script,
      // where the script writes its report, and how long the board waits for
      // it. These belong to the board, not to a card.
      testCommandField(),
      testReportPathField(),
      testTimeoutMinutesField(),
      // The text-length limits: how long each text the board stores may be.
      // The values themselves carry the two special readings (a negative
      // value is no limit, 0 is not stored at all), so the fields accept every
      // whole number from the floor upwards.
      textLengthField('runResultSummaryMaxLength'),
      textLengthField('runResultResultMaxLength'),
      textLengthField('runResultQuestionMaxLength'),
      textLengthField('runResultStepMaxLength'),
      textLengthField('runResultFileMaxLength'),
      textLengthField('runResultFileCommentMaxLength'),
      textLengthField('runResultCommitMaxLength'),
      textLengthField('runResultPromptMaxLength'),
      textLengthField('runResultPromptSnapshotMaxLength'),
      textLengthField('executionSummaryMaxLength'),
    ])
    this.store = this.form.bind(() => this.projection())
  }

  private projection(): TasksFlowSettingsCardState {
    return {
      ...this.form.shell(),
      enabled: this.form.field('enabled'),
      announceToAgent: this.form.field('announceToAgent'),
      preventIdleSleep: this.form.field('preventIdleSleep'),
      trustForwardedProxy: this.form.field('trustForwardedProxy'),
      maxSubtaskDepth: this.form.field('maxSubtaskDepth'),
      sessionPollSeconds: this.form.field('sessionPollSeconds'),
      runLaunchWidth: this.form.field('runLaunchWidth'),
      spendBudgetTokens: this.form.field('spendBudgetTokens'),
      cardDefaultMode: this.form.field('cardDefaultMode'),
      cardDefaultPermission: this.form.field('cardDefaultPermission'),
      cardDefaultModel: this.form.field('cardDefaultModel'),
      cardDefaultReasoningEffort: this.form.field('cardDefaultReasoningEffort'),
      reviewOutputLanguage: this.form.field('reviewOutputLanguage'),
      reviewDetailLevel: this.form.field('reviewDetailLevel'),
      reviewExpressionLevel: this.form.field('reviewExpressionLevel'),
      workReportInstruction: this.form.field('workReportInstruction'),
      cardLaunchInstruction: this.form.field('cardLaunchInstruction'),
      branchIsolationBaseBranch: this.form.field('branchIsolationBaseBranch'),
      testCommand: this.form.field('testCommand'),
      testReportPath: this.form.field('testReportPath'),
      testTimeoutMinutes: this.form.field('testTimeoutMinutes'),
      runResultSummaryMaxLength: this.form.field('runResultSummaryMaxLength'),
      runResultResultMaxLength: this.form.field('runResultResultMaxLength'),
      runResultQuestionMaxLength: this.form.field('runResultQuestionMaxLength'),
      runResultStepMaxLength: this.form.field('runResultStepMaxLength'),
      runResultFileMaxLength: this.form.field('runResultFileMaxLength'),
      runResultFileCommentMaxLength: this.form.field('runResultFileCommentMaxLength'),
      runResultCommitMaxLength: this.form.field('runResultCommitMaxLength'),
      runResultPromptMaxLength: this.form.field('runResultPromptMaxLength'),
      runResultPromptSnapshotMaxLength: this.form.field('runResultPromptSnapshotMaxLength'),
      executionSummaryMaxLength: this.form.field('executionSummaryMaxLength'),
      ...(this.presets === undefined ? {} : { presets: this.presets }),
    }
  }

  /**
   * Publish the deployment's agent-preset roster to the default-preset field.
   * The roster is a runtime fact read outside this card (src/client/index.ts
   * wires it once for both the board's pickers and this topic); it can arrive
   * late or not at all, and until it does the field lists the inherit choice
   * alone. This never blocks a save: a deployment that serves no roster still
   * has a writable settings document.
   * @param presets - the roster rows.
   */
  setPresetRoster(presets: readonly ExecutionPresetOption[]): void {
    this.presets = presets
    this.store.set(this.projection())
  }

  /**
   * Build the face the card's slot registration injects.
   * @returns the card's snapshot and its form actions.
   */
  inject(): TasksFlowSettingsCardFace {
    return {
      hooks: { tasksFlowSettingsCard: this.store },
      ...this.form.actions(),
      dispatch: this.dispatch,
      setTestInfraConfig: (workspaceId, patch) => this.setTestInfraConfig(workspaceId, patch),
    }
  }

  /**
   * The board's configuration surface, shared by the settings page's plugin
   * card and the board's own configuration window.
   *
   * Both surfaces read THIS document, so they cannot drift apart: the
   * configuration window is a second view of the board's configuration, not a
   * second copy of it.
   * @returns the configuration state and its write actions.
   */
  configuration(): TasksFlowConfigurationFace {
    return {
      getSnapshot: () => this.store.getSnapshot(),
      subscribe: (listener: () => void) => this.store.subscribe(listener),
      actions: this.form.actions(),
      setTestInfraConfig: (workspaceId, patch) => this.setTestInfraConfig(workspaceId, patch),
    }
  }

  /**
   * Write one workspace's test-infrastructure settings into the configuration
   * document. The three per-workspace settings (`testInfraMode`, `doctorCron`,
   * `doctorEnabled`) are volatile dictionaries keyed by workspace id, so they
   * ride a nested path mutation the flat staged fields cannot carry. A value
   * that reads as the default clears its entry (`auto` mode, an empty cron, an
   * enabled doctor): the document then holds only what the operator overrode,
   * and one absent entry means the board's own default for that workspace.
   *
   * This is the board's configuration write path (task T4): the two settings
   * surfaces call it, and the Host's config watcher re-arms the doctor from the
   * new maps on the next sync. It never guesses a value the operator did not
   * ask to change: an absent field of the patch writes nothing.
   *
   * @param workspaceId - the workspace whose settings change.
   * @param patch - the fields to set; each absent field is left untouched.
   * @returns whether the write settled on the Host.
   */
  async setTestInfraConfig(workspaceId: string, patch: {
    mode?: TestInfraMode
    doctorCron?: string
    doctorEnabled?: boolean
  }): Promise<boolean> {
    const ops: Array<
      | { op: 'set'; path: string[]; value: string | number | boolean }
      | { op: 'unset'; path: string[] }
    > = []
    if (patch.mode !== undefined) {
      ops.push(patch.mode === 'auto'
        ? { op: 'unset', path: ['testInfraMode', workspaceId] }
        : { op: 'set', path: ['testInfraMode', workspaceId], value: patch.mode })
    }
    if (patch.doctorCron !== undefined) {
      const cron = patch.doctorCron.trim()
      ops.push(cron === ''
        ? { op: 'unset', path: ['doctorCron', workspaceId] }
        : { op: 'set', path: ['doctorCron', workspaceId], value: cron })
    }
    if (patch.doctorEnabled !== undefined) {
      ops.push(patch.doctorEnabled
        ? { op: 'unset', path: ['doctorEnabled', workspaceId] }
        : { op: 'set', path: ['doctorEnabled', workspaceId], value: false })
    }
    if (ops.length === 0) return true
    return await this.scope.mutate(ops)
  }

  /**
   * Release the card's form subscription and bound stores; the slot
   * disposer calls this on teardown.
   */
  dispose(): void {
    this.form.dispose()
  }
}

/** Props the renderer binds for the tasks-flow card. */
export type TasksFlowSettingsCardProps =
  PropsRuntime<'web-ui.plugin.item'>
  & PropsLocale<'tasks-flow'>
  & InjectFace<TasksFlowSettingsCardFace>
  & PropsRenderSlots<'tasks-flow.settings.section'>

/** Kanban mark for the card header: three columns of unequal depth. */
function BoardMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <rect x="2.2" y="2.6" width="3.9" height="12.8" rx="1.95" fill="currentColor" />
      <rect x="7.05" y="2.6" width="3.9" height="7.6" rx="1.95" fill="currentColor" />
      <rect x="11.9" y="2.6" width="3.9" height="10.2" rx="1.95" fill="currentColor" />
    </svg>
  )
}

/**
 * Render the tasks-flow card.
 * @param props - locale copy, the card snapshot, and its form actions.
 * @returns the card.
 */
export function TasksFlowSettingsCard(props: TasksFlowSettingsCardProps) {
  const { t, renderSlot, dispatch } = props
  const state = props.useTasksFlowSettingsCard((snapshot: TasksFlowSettingsCardState) => snapshot)
  const [power, setPower] = useState<TasksFlowPowerSnapshot | undefined>()
  const modelCatalog = useTasksFlowModelCatalog()
  useEffect(() => {
    // The SSE channel already carries power on every real change and pushes
    // one frame on subscribe; polling the full /state snapshot every 5 s
    // re-cloned and re-serialized the whole ledger server-side for one field.
    let live = true
    const events = new EventSource(`${CLIENT_API_PREFIX}/events`)
    events.onmessage = (message: MessageEvent<string>): void => {
      try {
        const frame = JSON.parse(message.data) as { power?: TasksFlowPowerSnapshot }
        if (frame.power !== undefined && live) setPower(frame.power)
      } catch {
        // The settings form remains usable while the host status is reconnecting.
      }
    }
    return () => { live = false; events.close() }
  }, [])
  return (
    <PluginSettingsCard
      t={t}
      titleKey="settings.title"
      descriptionKey="settings.description"
      icon={<BoardMark />}
      defaultOpen={false}
      state={state}
      renderChildrenWhenNotExposed
      hideNotExposedNotice
      onSave={props.save}
      onDiscard={props.discard}
    >
      {/* The board's own options are nested disclosure cards, so an expanded
          card reads as a short topic list: the board and its runtime behavior,
          the new-card defaults, the privacy switch, and whatever a provider
          contributes (a provider extension registers into the seat rendered
          last). Every one of them starts collapsed and shares this card's
          single save. The configuration window renders the SAME body, so the
          two surfaces can never disagree about the board's configuration. */}
      <TasksFlowSettingsBody
        t={t}
        state={state}
        actions={{ edit: props.edit, resetField: props.resetField, save: props.save, discard: props.discard }}
        modelCatalog={modelCatalog}
        renderSlot={renderSlot}
        dispatch={dispatch}
        setTestInfraConfig={props.setTestInfraConfig}
      />
      {/* Live power facts as label/value rows, then the battery caveat: quiet
          small print that closes the card instead of a run-on sentence. */}
      <div className={settingsCss.power}>
        <dl className={settingsCss.powerFacts}>
          <dt className={settingsCss.powerTerm}>{t('settings.powerPlatform')}</dt>
          <dd className={settingsCss.powerValue}>{power?.platform ?? t('settings.powerUnknown')}</dd>
          <dt className={settingsCss.powerTerm}>{t('settings.powerPhase')}</dt>
          <dd className={settingsCss.powerValue}>{power?.phase ?? t('settings.powerUnknown')}</dd>
          <dt className={settingsCss.powerTerm}>{t('settings.powerHolder')}</dt>
          <dd className={settingsCss.powerValue}>{power?.holder ?? t('settings.powerUnknown')}</dd>
          <dt className={settingsCss.powerTerm}>{t('settings.powerRunning')}</dt>
          <dd className={settingsCss.powerValue}>{String(power?.runningTasks ?? 0)}</dd>
          <dt className={settingsCss.powerTerm}>{t('settings.powerPending')}</dt>
          <dd className={settingsCss.powerValue}>{String(power?.pendingLaunches ?? 0)}</dd>
          <dt className={settingsCss.powerTerm}>{t('settings.powerSchedules')}</dt>
          <dd className={settingsCss.powerValue}>{String(power?.armedSchedules ?? 0)}</dd>
        </dl>
        <p className={settingsCss.powerLine}>{t('settings.powerBoundary')}</p>
        {power?.lastError !== undefined && (
          <p className={settingsCss.powerError}>{t('settings.powerError', { error: power.lastError })}</p>
        )}
      </div>
    </PluginSettingsCard>
  )
}
