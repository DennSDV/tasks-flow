/**
 * The board's configuration body: the topic list that shows the board's own
 * options.
 *
 * ONE implementation, TWO surfaces: the settings page's plugin card and the
 * board's own configuration window both render this list, so the two can
 * never disagree about what the board's configuration is. Both read the same
 * configuration form (the Host's `tasks-flow` settings namespace), so a value
 * written in one surface is the value the other one shows.
 *
 * The body is a list of collapsed topic cards, the layout the task form
 * already uses. Each topic starts collapsed, so the surface opens as a short
 * topic list.
 */
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { TasksFlowModelCatalog } from '../protocol.ts'
import type { TasksFlowExtensionDispatch } from '../core/extension.ts'
import type { ModelCatalogView } from '../core/model-catalog.ts'
import { TASK_PERMISSIONS } from '../core/tasks.ts'
import {
  REVIEW_DETAIL_LEVELS,
  REVIEW_EXPRESSION_LEVELS,
  REVIEW_OUTPUT_LANGUAGES,
} from '../core/review-settings.ts'
import { SUBTASK_DEPTH_CHOICES } from '../core/subtask.ts'
import { SESSION_POLL_MAX_SECONDS, SESSION_POLL_MIN_SECONDS } from '../core/poll-cadence.ts'
import { RUN_LAUNCH_WIDTH_MAX, RUN_LAUNCH_WIDTH_MIN } from '../core/launch-width.ts'
import { CardDefaultPresetField } from './CardDefaultPresetField.tsx'
import { InstructionTextField } from './InstructionTextField.tsx'
import { PluginSettingsCard, BooleanField, ChoiceField, ValueField } from './PluginSettingsCard.tsx'
import { TasksFlowTelemetryToggle } from './TelemetryToggle.tsx'
import {
  modelChoiceRows,
  modelOptionsFromCatalog,
  reasoningEffortsFor,
  reasoningHintKey,
  reasoningPickerEnabled,
  reconcileReasoningEffort,
} from './board/model-options.ts'
import type { CardActions, CardShell } from './settings-form.ts'
import type { TasksFlowConfigurationFace, TasksFlowSettingsCardState } from './TasksFlowSettingsCard.tsx'
import type { TasksFlowKey } from './locales.ts'
import settingsCss from './board-settings.module.css'
import { TestInfraSettings } from './TestInfraSettings.tsx'

/**
 * Props of the board's configuration body.
 */
export interface TasksFlowSettingsBodyProps {
  /** Locale reader for the board's copy. */
  t: (key: TasksFlowKey, params?: Record<string, string | number>) => string
  /** The configuration form's live state. */
  state: TasksFlowSettingsCardState
  /** The write actions of the configuration form. */
  actions: CardActions
  /** The deployment's model catalog, when the Host answered with one. */
  modelCatalog?: TasksFlowModelCatalog | undefined
  /**
   * Provider settings sections. The seat belongs to this package's card
   * registration, so only the settings page dispatches it; the board's
   * configuration window leaves it unset and shows the board's own topics.
   */
  renderSlot?: PropsRenderSlots<'tasks-flow.settings.section'>['renderSlot'] | undefined
  /**
   * Deliver one provider action over the board's same-origin channel. Only
   * the settings page dispatches provider actions (its card owns the seat),
   * so the board's configuration window leaves it unset.
   */
  dispatch?: TasksFlowExtensionDispatch | undefined
  /**
   * Write one workspace's test-infrastructure settings into the configuration
   * document (mode, doctor cron, doctor flag). Both surfaces carry it: the
   * settings page through its card face, the configuration window through the
   * configuration face — both bound to the same Host configuration document.
   * Absent only on a read-only deployment, where the topic is shown disabled.
   */
  setTestInfraConfig?: TasksFlowConfigurationFace['setTestInfraConfig'] | undefined
}

/**
 * Render the board's configuration as a list of collapsed topic cards.
 *
 * The board's own options are nested disclosure cards, so an expanded surface
 * reads as a short topic list: the board and its runtime behavior, the
 * new-card defaults, the privacy switch, and whatever a provider contributes
 * (a provider extension registers into the seat rendered last). Every one of
 * them starts collapsed and stages into the surface's one form.
 * @param props - the copy reader, the form state and actions, and the model catalog.
 * @returns the topic list.
 */
export function TasksFlowSettingsBody({
  t,
  state,
  actions,
  modelCatalog,
  renderSlot,
  dispatch,
  setTestInfraConfig,
}: TasksFlowSettingsBodyProps) {
  const disabled = !state.writable
  const catalog: ModelCatalogView = modelCatalog?.catalog ?? { groups: [] }
  const fieldProps = {
    overriddenLabel: t('settings.overridden'),
    resetLabel: t('settings.reset'),
    invalidLabel: t('settings.invalidNumber'),
    disabled,
  }
  // The new-card-defaults topic reads the SAME catalog the create dialog reads (session/modelCatalog, served here through the
  // model-catalog payload), normalized once into the roster the reasoning
  // helpers below consume, so the default level can only offer levels the
  // chosen default model really declares.
  const defaultModels = modelOptionsFromCatalog(catalog)
  const defaultModel = state.cardDefaultModel.text
  const defaultEffortChoices = reasoningEffortsFor(defaultModels, defaultModel)
    .map(effort => ({ value: effort, label: effort }))
  /**
   * Drop a staged default level the newly picked default model cannot honour,
   * exactly as the create dialog's own model picker does (one shared rule):
   * the level belongs to the route it was chosen for.
   */
  const dropUnhonouredEffort = (nextModel: string): void => {
    const current = state.cardDefaultReasoningEffort.text
    const kept = reconcileReasoningEffort(defaultModels, nextModel, current)
    if (kept !== current) actions.edit('cardDefaultReasoningEffort', kept)
  }
  // Chrome state of the nested disclosure cards below: they stage into this
  // form and are written by its one save, so they carry no footer and no
  // unsaved pill of their own (the surface's own header owns the pill).
  const nestedShell: CardShell = {
    available: true,
    exposed: true,
    writable: state.writable,
    dirty: false,
    invalid: state.invalid,
    saving: state.saving,
    failed: false,
  }
  return (
    <ul className={settingsCss.nestedCards}>
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.enabledTopic"
        descriptionKey="settings.enabledCardHint"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <BooleanField
          id="settings-tasks-flow-enabled"
          label={t('settings.enabled')}
          hint={t('settings.enabledHintBrief')}
          hintTitle={t('settings.enabledHint')}
          inheritLabel={t('settings.inherit')}
          onLabel={t('settings.on')}
          offLabel={t('settings.off')}
          {...fieldProps}
          {...state.enabled}
          onEdit={(text) => { actions.edit('enabled', text) }}
          onReset={() => { actions.resetField('enabled') }}
        />
        <BooleanField
          id="settings-tasks-flow-announce"
          label={t('settings.announceToAgent')}
          hint={t('settings.announceToAgentHintBrief')}
          hintTitle={t('settings.announceToAgentHint')}
          inheritLabel={t('settings.inherit')}
          onLabel={t('settings.on')}
          offLabel={t('settings.off')}
          {...fieldProps}
          {...state.announceToAgent}
          onEdit={(text) => { actions.edit('announceToAgent', text) }}
          onReset={() => { actions.resetField('announceToAgent') }}
        />
        <BooleanField
          id="settings-tasks-flow-prevent-idle-sleep"
          label={t('settings.preventIdleSleep')}
          hint={t('settings.preventIdleSleepHintBrief')}
          hintTitle={t('settings.preventIdleSleepHint')}
          inheritLabel={t('settings.inherit')}
          onLabel={t('settings.on')}
          offLabel={t('settings.off')}
          {...fieldProps}
          {...state.preventIdleSleep}
          onEdit={(text) => { actions.edit('preventIdleSleep', text) }}
          onReset={() => { actions.resetField('preventIdleSleep') }}
        />
        <BooleanField
          id="settings-tasks-flow-trust-forwarded-proxy"
          label={t('settings.trustForwardedProxy')}
          hint={t('settings.trustForwardedProxyHintBrief')}
          hintTitle={t('settings.trustForwardedProxyHint')}
          inheritLabel={t('settings.inherit')}
          onLabel={t('settings.on')}
          offLabel={t('settings.off')}
          {...fieldProps}
          {...state.trustForwardedProxy}
          onEdit={(text) => { actions.edit('trustForwardedProxy', text) }}
          onReset={() => { actions.resetField('trustForwardedProxy') }}
        />
        <ValueField
          id="settings-tasks-flow-session-poll"
          label={t('settings.sessionPollSeconds')}
          hint={t('settings.sessionPollSecondsHintBrief')}
          hintTitle={t('settings.sessionPollSecondsHint')}
          numeric
          range={{ min: SESSION_POLL_MIN_SECONDS, max: SESSION_POLL_MAX_SECONDS, step: 1 }}
          {...fieldProps}
          {...state.sessionPollSeconds}
          onEdit={(text) => { actions.edit('sessionPollSeconds', text) }}
          onReset={() => { actions.resetField('sessionPollSeconds') }}
        />
        <ChoiceField
          id="settings-tasks-flow-subtask-depth"
          label={t('settings.maxSubtaskDepth')}
          hint={t('settings.maxSubtaskDepthHintBrief')}
          hintTitle={t('settings.maxSubtaskDepthHint')}
          inheritLabel={t('settings.inherit')}
          choices={SUBTASK_DEPTH_CHOICES.map(value => ({
            value,
            label: t('settings.maxSubtaskDepthOption', { depth: value }),
          }))}
          {...fieldProps}
          {...state.maxSubtaskDepth}
          onEdit={(text) => { actions.edit('maxSubtaskDepth', text) }}
          onReset={() => { actions.resetField('maxSubtaskDepth') }}
        />
        <ValueField
          id="settings-tasks-flow-run-launch-width"
          label={t('settings.runLaunchWidth')}
          hint={t('settings.runLaunchWidthHintBrief')}
          hintTitle={t('settings.runLaunchWidthHint')}
          numeric
          range={{ min: RUN_LAUNCH_WIDTH_MIN, max: RUN_LAUNCH_WIDTH_MAX, step: 1 }}
          {...fieldProps}
          {...state.runLaunchWidth}
          onEdit={(text) => { actions.edit('runLaunchWidth', text) }}
          onReset={() => { actions.resetField('runLaunchWidth') }}
        />
        <ValueField
          id="settings-tasks-flow-spend-budget"
          label={t('settings.spendBudgetTokens')}
          hint={t('settings.spendBudgetTokensHintBrief')}
          hintTitle={t('settings.spendBudgetTokensHint')}
          numeric
          {...fieldProps}
          {...state.spendBudgetTokens}
          onEdit={(text) => { actions.edit('spendBudgetTokens', text) }}
          onReset={() => { actions.resetField('spendBudgetTokens') }}
        />
      </PluginSettingsCard>

      {/* New-card defaults: what the create dialog opens with, and what the
          Host create path fills an omitted target from when the caller opts
          in. Every field's blank choice is a real value — "apply no default"
          — so a deployment that configures none of them creates cards
          exactly as it did before this topic existed. */}
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.cardDefaultsTitle"
        descriptionKey="settings.cardDefaultsCardBrief"
        descriptionTitleKey="settings.cardDefaultsCardHint"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <CardDefaultPresetField
          id="settings-tasks-flow-card-default-mode"
          label={t('new.agentPreset')}
          hint={t('settings.cardDefaultModeHintBrief')}
          hintTitle={t('settings.cardDefaultModeHint')}
          presets={state.presets}
          {...fieldProps}
          {...state.cardDefaultMode}
          onEdit={(text) => { actions.edit('cardDefaultMode', text) }}
          onReset={() => { actions.resetField('cardDefaultMode') }}
        />
        <ChoiceField
          id="settings-tasks-flow-card-default-permission"
          label={t('new.permission')}
          hint={t('settings.cardDefaultPermissionHintBrief')}
          hintTitle={t('settings.cardDefaultPermissionHint')}
          inheritLabel={t('exec.permission.default')}
          choices={TASK_PERMISSIONS.map(id => ({ value: id, label: t(`exec.permission.${id}` as TasksFlowKey) }))}
          {...fieldProps}
          {...state.cardDefaultPermission}
          onEdit={(text) => { actions.edit('cardDefaultPermission', text) }}
          onReset={() => { actions.resetField('cardDefaultPermission') }}
        />
        <ChoiceField
          id="settings-tasks-flow-card-default-model"
          label={t('new.model')}
          hint={t('settings.cardDefaultModelHintBrief')}
          hintTitle={t('settings.cardDefaultModelHint')}
          inheritLabel={t('exec.model.default')}
          choices={modelChoiceRows(defaultModels)}
          {...fieldProps}
          {...state.cardDefaultModel}
          onEdit={(text) => {
            actions.edit('cardDefaultModel', text)
            dropUnhonouredEffort(text)
          }}
          onReset={() => {
            actions.resetField('cardDefaultModel')
            // A blank default model carries no route for a level to bind to,
            // so the staged default level goes with it.
            dropUnhonouredEffort('')
          }}
        />
        <ChoiceField
          id="settings-tasks-flow-card-default-effort"
          label={t('exec.reasoning')}
          hint={t(reasoningHintKey(defaultModels, defaultModel))}
          inheritLabel={t('exec.reasoning.inherit')}
          choices={defaultEffortChoices}
          {...fieldProps}
          {...state.cardDefaultReasoningEffort}
          // The levels on offer are the declared ones of the picked default
          // model, so without a model that declares any there is nothing to
          // choose: the selector locks instead of offering a level no model
          // would accept.
          disabled={disabled || !reasoningPickerEnabled(defaultModels, defaultModel)}
          onEdit={(text) => { actions.edit('cardDefaultReasoningEffort', text) }}
          onReset={() => { actions.resetField('cardDefaultReasoningEffort') }}
        />
      </PluginSettingsCard>

      {/* Git branch isolation: where an isolated card run does its work. The
          mode itself is a card setting (the card panel's Run Mode fold), so
          this section only names the branch an isolated run merges back
          into. */}
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.branchIsolationTopic"
        descriptionKey="settings.branchIsolationCardBrief"
        descriptionTitleKey="settings.branchIsolationCardHint"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <ValueField
          id="settings-tasks-flow-branch-isolation-base-branch"
          label={t('settings.branchIsolationBaseBranch')}
          hint={t('settings.branchIsolationBaseBranchHintBrief')}
          hintTitle={t('settings.branchIsolationBaseBranchHint')}
          {...fieldProps}
          {...state.branchIsolationBaseBranch}
          onEdit={(text) => { actions.edit('branchIsolationBaseBranch', text) }}
          onReset={() => { actions.resetField('branchIsolationBaseBranch') }}
        />
      </PluginSettingsCard>

      {/* The board's own test: the command that runs the project's test
          script, where the script writes its report and how long the board
          waits for it. These belong to the board — a card cannot name a
          command, and the agent cannot change one. */}
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.testTopic"
        descriptionKey="settings.testCardBrief"
        descriptionTitleKey="settings.testCardHint"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <ValueField
          id="settings-tasks-flow-test-command"
          label={t('settings.testCommand')}
          hint={t('settings.testCommandHintBrief')}
          hintTitle={t('settings.testCommandHint')}
          {...fieldProps}
          {...state.testCommand}
          onEdit={(text) => { actions.edit('testCommand', text) }}
          onReset={() => { actions.resetField('testCommand') }}
        />
        <ValueField
          id="settings-tasks-flow-test-report-path"
          label={t('settings.testReportPath')}
          hint={t('settings.testReportPathHintBrief')}
          hintTitle={t('settings.testReportPathHint')}
          {...fieldProps}
          {...state.testReportPath}
          onEdit={(text) => { actions.edit('testReportPath', text) }}
          onReset={() => { actions.resetField('testReportPath') }}
        />
        <ValueField
          id="settings-tasks-flow-test-timeout-minutes"
          label={t('settings.testTimeoutMinutes')}
          hint={t('settings.testTimeoutMinutesHintBrief')}
          hintTitle={t('settings.testTimeoutMinutesHint')}
          {...fieldProps}
          {...state.testTimeoutMinutes}
          onEdit={(text) => { actions.edit('testTimeoutMinutes', text) }}
          onReset={() => { actions.resetField('testTimeoutMinutes') }}
        />
      </PluginSettingsCard>

      {/* The project's test infrastructure (task T4, design 2026-12-13 §4.3–
          §4.5): per workspace, the mode that turns the whole board feature on or
          off, the doctor's schedule and switch, a manual verify, and the last
          doctor result. These ride the same Host configuration document as the
          board's test command, so the two surfaces read and write one source. */}
      <TestInfraSettings
        t={t}
        disabled={disabled}
        setConfig={setTestInfraConfig}
        nestedShell={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      />

      {/* Auto-review output: how every future reviewer words its verdict and
          remarks. These belong to the BOARD, not to a card: the three choices
          reach every review session the board opens after the edit, and the
          defaults are the behaviour of a board that never touched them. */}
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.reviewOutputTopic"
        descriptionKey="settings.reviewOutputCardBrief"
        descriptionTitleKey="settings.reviewOutputCardHint"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <ChoiceField
          id="settings-tasks-flow-review-output-language"
          label={t('settings.reviewOutputLanguage')}
          hint={t('settings.reviewOutputLanguageHintBrief')}
          hintTitle={t('settings.reviewOutputLanguageHint')}
          inheritLabel={t('settings.reviewOutputLanguageInherit')}
          choices={REVIEW_OUTPUT_LANGUAGES.map(value => ({
            value,
            label: t(`settings.reviewOutputLanguage.${value}` as TasksFlowKey),
          }))}
          {...fieldProps}
          {...state.reviewOutputLanguage}
          onEdit={(text) => { actions.edit('reviewOutputLanguage', text) }}
          onReset={() => { actions.resetField('reviewOutputLanguage') }}
        />
        <ChoiceField
          id="settings-tasks-flow-review-detail-level"
          label={t('settings.reviewDetailLevel')}
          hint={t('settings.reviewDetailLevelHintBrief')}
          hintTitle={t('settings.reviewDetailLevelHint')}
          inheritLabel={t('settings.reviewDetailLevelInherit')}
          choices={REVIEW_DETAIL_LEVELS.map(value => ({
            value,
            label: t(`settings.reviewDetailLevelOption.${value}` as TasksFlowKey),
          }))}
          {...fieldProps}
          {...state.reviewDetailLevel}
          onEdit={(text) => { actions.edit('reviewDetailLevel', text) }}
          onReset={() => { actions.resetField('reviewDetailLevel') }}
        />
        <ChoiceField
          id="settings-tasks-flow-review-expression-level"
          label={t('settings.reviewExpressionLevel')}
          hint={t('settings.reviewExpressionLevelHintBrief')}
          hintTitle={t('settings.reviewExpressionLevelHint')}
          inheritLabel={t('settings.reviewExpressionLevelInherit')}
          choices={REVIEW_EXPRESSION_LEVELS.map(value => ({
            value,
            label: t(`settings.reviewExpressionLevelOption.${value}` as TasksFlowKey),
          }))}
          {...fieldProps}
          {...state.reviewExpressionLevel}
          onEdit={(text) => { actions.edit('reviewExpressionLevel', text) }}
          onReset={() => { actions.resetField('reviewExpressionLevel') }}
        />
      </PluginSettingsCard>

      {/* The work-report instruction: the text every card run this board
          starts ends its prompt with. The field shows the instruction in use
          — the operator's own wording, or the board's when the configuration
          document carries none — so it is edited where it is read, not
          reconstructed from memory. */}
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.workReportTopic"
        descriptionKey="settings.workReportCardBrief"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <InstructionTextField
          id="settings-tasks-flow-work-report-instruction"
          label={t('settings.workReportInstruction')}
          hint={t('settings.workReportInstructionHintBrief')}
          hintTitle={t('settings.workReportInstructionHint')}
          {...fieldProps}
          invalidLabel={t('settings.invalidInstruction')}
          {...state.workReportInstruction}
          onEdit={(text) => { actions.edit('workReportInstruction', text) }}
          onReset={() => { actions.resetField('workReportInstruction') }}
          onCommit={() => { actions.save() }}
          onRevert={() => { actions.discard() }}
        />
      </PluginSettingsCard>

      {/* The launch-context instruction: the text every run a person started
          from a card ends its prompt with. The field shows the instruction in
          use — the operator's own wording, or the board's when the
          configuration document carries none — so it is edited where it is
          read, not reconstructed from memory. */}
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.cardLaunchTopic"
        descriptionKey="settings.cardLaunchCardBrief"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <InstructionTextField
          id="settings-tasks-flow-card-launch-instruction"
          label={t('settings.cardLaunchInstruction')}
          hint={t('settings.cardLaunchInstructionHintBrief')}
          hintTitle={t('settings.cardLaunchInstructionHint')}
          {...fieldProps}
          invalidLabel={t('settings.invalidInstruction')}
          {...state.cardLaunchInstruction}
          onEdit={(text) => { actions.edit('cardLaunchInstruction', text) }}
          onReset={() => { actions.resetField('cardLaunchInstruction') }}
          onCommit={() => { actions.save() }}
          onRevert={() => { actions.discard() }}
        />
      </PluginSettingsCard>

      {/* The text-length limits: how long each text the board stores may be.
          The values carry two special readings — a negative value is no limit
          at all, 0 means the text is not stored — so the six fields below
          decide how much of a run's own words the ledger keeps. */}
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.textLimitsTopic"
        descriptionKey="settings.textLimitsCardBrief"
        descriptionTitleKey="settings.textLimitsCardHint"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <ValueField
          id="settings-tasks-flow-run-result-summary-max-length"
          label={t('settings.runResultSummaryMaxLength')}
          hint={t('settings.runResultSummaryMaxLengthHintBrief')}
          hintTitle={t('settings.runResultSummaryMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultSummaryMaxLength}
          onEdit={(text) => { actions.edit('runResultSummaryMaxLength', text) }}
          onReset={() => { actions.resetField('runResultSummaryMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-run-result-result-max-length"
          label={t('settings.runResultResultMaxLength')}
          hint={t('settings.runResultResultMaxLengthHintBrief')}
          hintTitle={t('settings.runResultResultMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultResultMaxLength}
          onEdit={(text) => { actions.edit('runResultResultMaxLength', text) }}
          onReset={() => { actions.resetField('runResultResultMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-run-result-question-max-length"
          label={t('settings.runResultQuestionMaxLength')}
          hint={t('settings.runResultQuestionMaxLengthHintBrief')}
          hintTitle={t('settings.runResultQuestionMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultQuestionMaxLength}
          onEdit={(text) => { actions.edit('runResultQuestionMaxLength', text) }}
          onReset={() => { actions.resetField('runResultQuestionMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-run-result-step-max-length"
          label={t('settings.runResultStepMaxLength')}
          hint={t('settings.runResultStepMaxLengthHintBrief')}
          hintTitle={t('settings.runResultStepMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultStepMaxLength}
          onEdit={(text) => { actions.edit('runResultStepMaxLength', text) }}
          onReset={() => { actions.resetField('runResultStepMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-run-result-file-max-length"
          label={t('settings.runResultFileMaxLength')}
          hint={t('settings.runResultFileMaxLengthHintBrief')}
          hintTitle={t('settings.runResultFileMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultFileMaxLength}
          onEdit={(text) => { actions.edit('runResultFileMaxLength', text) }}
          onReset={() => { actions.resetField('runResultFileMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-run-result-file-comment-max-length"
          label={t('settings.runResultFileCommentMaxLength')}
          hint={t('settings.runResultFileCommentMaxLengthHintBrief')}
          hintTitle={t('settings.runResultFileCommentMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultFileCommentMaxLength}
          onEdit={(text) => { actions.edit('runResultFileCommentMaxLength', text) }}
          onReset={() => { actions.resetField('runResultFileCommentMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-run-result-commit-max-length"
          label={t('settings.runResultCommitMaxLength')}
          hint={t('settings.runResultCommitMaxLengthHintBrief')}
          hintTitle={t('settings.runResultCommitMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultCommitMaxLength}
          onEdit={(text) => { actions.edit('runResultCommitMaxLength', text) }}
          onReset={() => { actions.resetField('runResultCommitMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-run-result-prompt-max-length"
          label={t('settings.runResultPromptMaxLength')}
          hint={t('settings.runResultPromptMaxLengthHintBrief')}
          hintTitle={t('settings.runResultPromptMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultPromptMaxLength}
          onEdit={(text) => { actions.edit('runResultPromptMaxLength', text) }}
          onReset={() => { actions.resetField('runResultPromptMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-run-result-prompt-snapshot-max-length"
          label={t('settings.runResultPromptSnapshotMaxLength')}
          hint={t('settings.runResultPromptSnapshotMaxLengthHintBrief')}
          hintTitle={t('settings.runResultPromptSnapshotMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.runResultPromptSnapshotMaxLength}
          onEdit={(text) => { actions.edit('runResultPromptSnapshotMaxLength', text) }}
          onReset={() => { actions.resetField('runResultPromptSnapshotMaxLength') }}
        />
        <ValueField
          id="settings-tasks-flow-execution-summary-max-length"
          label={t('settings.executionSummaryMaxLength')}
          hint={t('settings.executionSummaryMaxLengthHintBrief')}
          hintTitle={t('settings.executionSummaryMaxLengthHint')}
          numeric
          {...fieldProps}
          {...state.executionSummaryMaxLength}
          onEdit={(text) => { actions.edit('executionSummaryMaxLength', text) }}
          onReset={() => { actions.resetField('executionSummaryMaxLength') }}
        />
      </PluginSettingsCard>

      {/* Privacy: this product's own telemetry channel and the switch that
          stops it. The switch writes this product's opt-out key alone, so
          the dsh-web family plugins keep theirs; the family's switch still
          silences this channel as a global kill switch. */}
      <PluginSettingsCard
        t={t}
        density="nested"
        titleKey="settings.privacyTopic"
        descriptionKey="settings.privacyCardHint"
        defaultOpen={false}
        hideFooter
        state={nestedShell}
        onSave={actions.save}
        onDiscard={actions.discard}
      >
        <TasksFlowTelemetryToggle t={t} />
      </PluginSettingsCard>

      {/* Provider sections: a family extension contributes its own nested
          settings card into this list through the seat this card declares —
          the family provider extension is the one that does. Each
          contributed card keeps its own chrome and save row, and an empty
          seat draws nothing. */}
      {renderSlot !== undefined && dispatch !== undefined
        ? renderSlot('tasks-flow.settings.section', { dispatch })
        : null}
    </ul>
  )
}
