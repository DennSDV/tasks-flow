/**
 * The verify glyph of the board's Test column.
 *
 * The glyph is a status light and a button at once: green when every workspace
 * the column's cards live in answers `ready` to the board's test-infrastructure
 * probe, red when a passport is missing, broken, unprobed, or the read has not
 * answered yet. The click runs exactly the configuration panel's verify: the
 * shared `checkWorkspaceTestInfra` call into the doctor route followed by the
 * shared `useTasksFlowTestInfra` re-read, so the column reports the same check,
 * from the same Host logic, and can never disagree with the configuration.
 * No validation lives in this file.
 *
 * @module @local/dsh-tasks-flow/client/board/TestInfraCheckIcon
 */
import { useState } from 'react'
import type { TasksFlowTestInfraWorkspace } from '../../protocol.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import { checkWorkspaceTestInfra, useTasksFlowTestInfra } from '../settings-test-infra.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { IconVerify } from './icons.tsx'

/**
 * The workspaces the Test column's verification is about: the projects its own
 * cards live in, falling back to the projects the board shows while the column
 * is empty, so the glyph always speaks for what the operator can see.
 * @param tasks - the cards painted in the Test column.
 * @param fallback - the project ids the board currently shows.
 * @returns the distinct workspace ids, in card order.
 */
export function testColumnWorkspaces(tasks: readonly TaskRecord[], fallback: readonly string[]): string[] {
  const ids = [...new Set(
    tasks
      .map(task => task.workspaceId)
      .filter((id): id is string => typeof id === 'string' && id !== ''),
  )]
  return ids.length > 0 ? ids : [...fallback]
}

/**
 * Whether every named workspace reads as configured: the probe answered
 * `ready` for it in the snapshot. An unknown workspace, an unanswered probe,
 * or a snapshot not read yet is not configured — the two-state rule the
 * glyph paints with.
 * @param ids - the workspaces the glyph stands for.
 * @param workspaces - the snapshot entries the board's read route returned.
 * @returns true only when every workspace's probe says ready.
 */
export function testInfraConfigured(
  ids: readonly string[],
  workspaces: readonly TasksFlowTestInfraWorkspace[] | undefined,
): boolean {
  if (workspaces === undefined || ids.length === 0) return false
  const byId = new Map(workspaces.map(workspace => [workspace.workspaceId, workspace]))
  return ids.every(id => byId.get(id)?.status === 'ready')
}

/** Props of the Test column's verify glyph. */
export interface TestInfraCheckIconProps {
  /** The workspaces the glyph checks: the projects of the column's cards. */
  workspaces: readonly string[]
}

/**
 * Render the Test column's verify glyph: red while the project is not
 * configured, green once the probe says ready. A click fires the same doctor
 * check the configuration panel's verify button fires and repaints the glyph
 * from the refreshed snapshot, so no trip to the configuration is needed.
 * @param props - the workspaces the glyph stands for.
 * @returns the glyph button.
 */
export function TestInfraCheckIcon({ workspaces }: TestInfraCheckIconProps) {
  const { snapshot, refresh } = useTasksFlowTestInfra()
  const [checking, setChecking] = useState(false)
  const configured = testInfraConfigured(workspaces, snapshot?.workspaces)
  /** Ask the doctor to check every covered workspace now, then re-read. */
  const runCheck = async (): Promise<void> => {
    setChecking(true)
    try {
      for (const id of workspaces) await checkWorkspaceTestInfra(id)
    } finally {
      setChecking(false)
      refresh()
    }
  }
  const label = configured ? t('board.testInfraCheck.ok') : t('board.testInfraCheck.bad')
  return (
    <button
      type="button"
      className={css.testInfraVerify}
      data-state={configured ? 'ok' : 'bad'}
      disabled={checking}
      title={label}
      aria-label={label}
      onClick={() => { void runCheck() }}
    >
      <IconVerify size={13} />
    </button>
  )
}
