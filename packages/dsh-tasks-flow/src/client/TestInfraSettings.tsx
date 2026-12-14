/**
 * The test-infrastructure topic of the board's configuration body (task T4).
 *
 * It is one collapsed card that lists every workspace the deployment knows and,
 * per workspace, shows what the board does with its test infrastructure: the
 * mode (auto/off), the doctor's schedule and switch, a manual verify, and the
 * last recorded doctor result. The card is a thin renderer on purpose:
 *
 * - the facts come from the board's own read route (`useTasksFlowTestInfra`),
 *   which merges the Host methods the board already runs, so no logic lives here;
 * - a write goes through the surface's one configuration-document writer
 *   (`setTestInfraConfig`), the existing Host config path the board's other
 *   settings use — never a browser-local copy (localStorage holds view only).
 *
 * Both settings surfaces render this card, so they read and write one document
 * and cannot disagree about a workspace's mode, cron, or last doctor result.
 *
 * @module @local/dsh-tasks-flow/client/TestInfraSettings
 */
import { useState } from 'react'
import type { DoctorOutcome } from '../core/test-doctor.ts'
import type { TasksFlowTestInfraWorkspace } from '../protocol.ts'
import { checkWorkspaceTestInfra, useTasksFlowTestInfra } from './settings-test-infra.ts'
import type { TasksFlowConfigurationFace } from './TasksFlowSettingsCard.tsx'
import { PluginSettingsCard, ToggleSwitch, SegmentField } from './PluginSettingsCard.tsx'
import type { CardShell } from './settings-form.ts'
import type { TasksFlowKey } from './locales.ts'
import css from './board-settings.module.css'

/** Props of the test-infrastructure topic card. */
export interface TestInfraSettingsProps {
  /** Locale reader for the board's copy. */
  t: (key: TasksFlowKey, params?: Record<string, string | number>) => string
  /** Whether the configuration document refuses writes (a read-only deployment). */
  disabled: boolean
  /** The one configuration-document writer; absent leaves the controls disabled. */
  setConfig: TasksFlowConfigurationFace['setTestInfraConfig'] | undefined
  /** The nested disclosure-card chrome, shared with the body's other topics. */
  nestedShell: CardShell
  /** Write every pending draft now (a text field's Enter or blur). */
  onSave: () => void
  /** Drop every pending draft (a text field's Escape). */
  onDiscard: () => void
}

/** The state colour a doctor outcome paints with. */
function outcomeClass(outcome: DoctorOutcome): string {
  if (outcome === 'passed') return css.testInfraOutcomePassed
  if (outcome === 'failed' || outcome === 'timeout' || outcome === 'error') return css.testInfraOutcomeFailed
  return css.testInfraOutcomeOther
}

/** One workspace's settings block: mode, doctor, verify, last result. */
function WorkspaceRow(props: {
  t: TestInfraSettingsProps['t']
  disabled: boolean
  workspace: TasksFlowTestInfraWorkspace
  /** The configuration writer; absent (a read-only deployment) disables the controls. */
  setConfig: TasksFlowConfigurationFace['setTestInfraConfig'] | undefined
  onChecked: () => void
}) {
  const { t, disabled, workspace, setConfig, onChecked } = props
  const [checking, setChecking] = useState(false)
  const writable = !disabled && setConfig !== undefined
  const last = workspace.last
  const lastTime = last === undefined ? undefined : new Date(last.ranAt).toLocaleString()
  /** Ask the doctor to check this workspace now, then re-read the snapshot. */
  const runCheck = async (): Promise<void> => {
    setChecking(true)
    try {
      await checkWorkspaceTestInfra(workspace.workspaceId)
    } finally {
      setChecking(false)
      onChecked()
    }
  }
  return (
    <li className={css.testInfraItem} data-dsh-part="test-infra-workspace">
      <span className={css.testInfraName}>{workspace.title}</span>
      <SegmentField
        id={`settings-tasks-flow-test-infra-mode-${workspace.workspaceId}`}
        label={t('settings.testInfraMode')}
        value={workspace.mode}
        disabled={!writable}
        invalid={false}
        options={[
          { value: 'auto', label: t('settings.testInfraMode.auto') },
          { value: 'off', label: t('settings.testInfraMode.off') },
        ]}
        onEdit={(mode) => { void setConfig?.(workspace.workspaceId, { mode: mode as 'auto' | 'off' }) }}
      />
      <div className={css.telemetryRow}>
        <div className={css.telemetryText}>
          <span className={css.telemetryTitle}>{t('settings.testDoctorEnabled')}</span>
          <span className={css.telemetryDesc}>{t('settings.testDoctorEnabledHint')}</span>
        </div>
        <ToggleSwitch
          ariaLabel={t('settings.testDoctorEnabled')}
          checked={workspace.doctorEnabled}
          disabled={!writable}
          onChange={(next) => { void setConfig?.(workspace.workspaceId, { doctorEnabled: next }) }}
        />
      </div>
      <label className={css.telemetryDesc} htmlFor={`settings-tasks-flow-doctor-cron-${workspace.workspaceId}`}>
        {t('settings.doctorCron')}
      </label>
      <input
        id={`settings-tasks-flow-doctor-cron-${workspace.workspaceId}`}
        className={css.instructionTextarea}
        style={{ minHeight: 0 }}
        type="text"
        value={workspace.doctorCron}
        disabled={!writable}
        onChange={(event) => { void setConfig?.(workspace.workspaceId, { doctorCron: event.target.value }) }}
      />
      {workspace.status === 'no-code' && (
        <span className={css.testInfraNote} role="status">{t('settings.testInfraNoCode')}</span>
      )}
      <div className={css.telemetryRow}>
        <button
          type="button"
          className={css.testInfraCheck}
          disabled={!writable || checking}
          onClick={() => { void runCheck() }}
        >
          {t('settings.testInfraCheck')}
        </button>
      </div>
      <div className={css.testInfraResult}>
        {last === undefined
          ? t('settings.testInfraNoResult')
          : (
            <>
              <span>{lastTime}</span>
              {' — '}
              <span className={outcomeClass(last.outcome)}>{t(`settings.testDoctorOutcome.${last.outcome}`)}</span>
            </>
          )}
      </div>
      {last?.outputTail !== undefined && last.outputTail !== '' && (
        <pre className={css.testInfraTail}>{last.outputTail}</pre>
      )}
    </li>
  )
}

/**
 * Render the test-infrastructure topic: a per-workspace card with mode, doctor,
 * a manual verify, and the last doctor result.
 * @param props - the copy reader, writability, and the configuration writer.
 * @returns the topic card.
 */
export function TestInfraSettings({ t, disabled, setConfig, nestedShell, onSave, onDiscard }: TestInfraSettingsProps) {
  const { snapshot, refresh } = useTasksFlowTestInfra()
  const workspaces = snapshot?.workspaces ?? []
  return (
    <PluginSettingsCard
      t={t}
      density="nested"
      titleKey="settings.testInfraTopic"
      descriptionKey="settings.testInfraCardBrief"
      descriptionTitleKey="settings.testInfraCardHint"
      defaultOpen={false}
      hideFooter
      state={nestedShell}
      onSave={onSave}
      onDiscard={onDiscard}
    >
      {workspaces.length === 0
        ? <p className={css.testInfraEmpty}>{t('settings.testInfraEmpty')}</p>
        : (
          <ul className={css.testInfraList} data-dsh-part="test-infra">
            {workspaces.map(workspace => (
              <WorkspaceRow
                key={workspace.workspaceId}
                t={t}
                disabled={disabled}
                workspace={workspace}
                setConfig={setConfig}
                onChecked={refresh}
              />
            ))}
          </ul>
        )}
    </PluginSettingsCard>
  )
}
