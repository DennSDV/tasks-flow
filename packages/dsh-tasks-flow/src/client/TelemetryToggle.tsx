/**
 * This product's own anonymous install telemetry switch: one row inside the
 * board's settings card, under the privacy topic.
 *
 * The switch is the positive value, checked meaning the heartbeat runs, which
 * is the default. The stored preference is this channel's own opt-out key, so
 * the switch and the stored value are inverses and the family's switch is
 * never written from here: the owner can stop this product's reporting
 * without touching the dsh-web family plugins, and the family plugins keep
 * their own switch.
 *
 * The family's switch and the browser's Do Not Track signal suppress the
 * heartbeat independently of this one; a note says so while they do.
 */

import { useEffect, useId, useState, type ReactNode } from 'react'
import type { TasksFlowKey } from './locales.ts'
import { isTelemetryOptedOut, isTelemetrySuppressed, setTelemetryOptedOut } from './telemetry.ts'
import { TASKS_FLOW_TELEMETRY_SCOPE } from './telemetry-scope.ts'
import { ToggleSwitch } from './PluginSettingsCard.tsx'
import css from './board-settings.module.css'

/** Props the settings card binds for this product's telemetry switch. */
export type TasksFlowTelemetryToggleProps = {
  /** Locale reader for the 'tasks-flow' namespace. */
  t: (key: TasksFlowKey) => string
}

/**
 * Render the telemetry row: its title, what it sends, the switch, and the note
 * about the other signals that stop the heartbeat.
 * @param props - the locale reader.
 * @returns the row.
 */
export function TasksFlowTelemetryToggle(props: TasksFlowTelemetryToggleProps): ReactNode {
  const { t } = props
  const titleId = useId()
  // Read after mount: the first client render has no storage to consult, and a
  // server-rendered frame must not disagree with the browser's stored value.
  const [optedOut, setOptedOut] = useState(false)
  const [elsewhere, setElsewhere] = useState(false)
  useEffect(() => {
    setOptedOut(isTelemetryOptedOut(TASKS_FLOW_TELEMETRY_SCOPE))
    setElsewhere(isTelemetrySuppressed(TASKS_FLOW_TELEMETRY_SCOPE) && !isTelemetryOptedOut(TASKS_FLOW_TELEMETRY_SCOPE))
  }, [])

  const store = (nextOptedOut: boolean): void => {
    setOptedOut(nextOptedOut)
    setTelemetryOptedOut(nextOptedOut, TASKS_FLOW_TELEMETRY_SCOPE)
    setElsewhere(isTelemetrySuppressed(TASKS_FLOW_TELEMETRY_SCOPE) && !isTelemetryOptedOut(TASKS_FLOW_TELEMETRY_SCOPE))
  }

  return (
    <div className={css.telemetryRow}>
      <div className={css.telemetryText}>
        <div className={css.telemetryTitle} id={titleId}>{t('settings.telemetryTitle')}</div>
        <div className={css.telemetryDesc}>
          {t('settings.telemetryDescription')}
          {elsewhere ? <span className={css.telemetryNote} role="status">{t('settings.telemetrySuppressedElsewhere')}</span> : null}
        </div>
      </div>
      <ToggleSwitch
        labelledBy={titleId}
        checked={!optedOut}
        onChange={(next) => { store(!next) }}
      />
    </div>
  )
}
