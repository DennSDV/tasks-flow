/**
 * The board's test-infrastructure read, shared by the settings card and the
 * board's configuration window.
 *
 * The snapshot is a Host fact (which mode each workspace runs, what the last
 * probe and the last doctor tick said), served as `GET /api/tasks-flow/test-infra`.
 * Two surfaces read it: the settings page's plugin card and the board's
 * configuration window, which shows the same topic. One read, one hook: the two
 * surfaces must never disagree about what the board's test infrastructure is.
 *
 * The read is best-effort: a deployment whose route is unreachable leaves the
 * topic empty instead of failing the surface that asked for it. The topic also
 * re-reads after a manual verify, so the doctor's answer is on screen the moment
 * it lands.
 */
import { useCallback, useEffect, useState } from 'react'
import type { TasksFlowTestInfraSnapshot } from '../protocol.ts'
import { CLIENT_API_PREFIX } from './settings-model-catalog.ts'

/** The shape `POST /api/tasks-flow/test-infra/check` answers with. */
export interface TasksFlowTestInfraCheckResult {
  ok: boolean
  /** Whether a run happened (a check already in flight runs nothing). */
  ran?: boolean
}

/**
 * Read the deployment's test-infrastructure snapshot.
 *
 * The answer arrives asynchronously and may never arrive at all, so the hook
 * returns undefined until it does and never throws: a surface that renders the
 * topic without a snapshot shows nothing until the read answers. The returned
 * `refresh` re-reads on demand — a manual verify or a config write calls it so
 * the shown facts follow the change.
 * @returns the snapshot (undefined while unknown) and a re-read.
 */
export function useTasksFlowTestInfra(): { snapshot: TasksFlowTestInfraSnapshot | undefined, refresh: () => void } {
  const [snapshot, setSnapshot] = useState<TasksFlowTestInfraSnapshot | undefined>(undefined)
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    let live = true
    void fetch(`${CLIENT_API_PREFIX}/test-infra`)
      .then(response => response.ok ? response.json() : undefined)
      .then((data: TasksFlowTestInfraSnapshot | undefined) => {
        if (data?.workspaces && live) setSnapshot(data)
      })
      .catch(() => { /* the topic stays empty until a later read answers */ })
    return () => { live = false }
  }, [nonce])
  const refresh = useCallback(() => { setNonce(value => value + 1) }, [])
  return { snapshot, refresh }
}

/**
 * Ask the doctor for one check of a workspace now, outside its cron (design
 * §4.5, the settings surface's manual verify). It fires the existing Host
 * method and reports whether a run happened; the caller then refreshes the
 * snapshot to show the recorded result. Best-effort: a refused or unreachable
 * check resolves without throwing.
 * @param workspaceId - the workspace to check.
 * @returns the check outcome, or undefined when the request did not answer.
 */
export async function checkWorkspaceTestInfra(workspaceId: string): Promise<TasksFlowTestInfraCheckResult | undefined> {
  try {
    const response = await fetch(`${CLIENT_API_PREFIX}/test-infra/check?workspaceId=${encodeURIComponent(workspaceId)}`, { method: 'POST' })
    return await response.json() as TasksFlowTestInfraCheckResult
  } catch {
    return undefined
  }
}
