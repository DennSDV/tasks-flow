/**
 * The board's model catalog read, shared by the settings card and the board's
 * configuration window.
 *
 * The catalog is a Host fact (which routes this deployment offers), served as
 * `GET /api/tasks-flow/model-catalog`. Two surfaces read it: the settings
 * card's new-card-defaults topic and the board's configuration window, which
 * shows the same topic. One read, one hook: the two surfaces must never
 * disagree about which routes a default model may be picked from.
 *
 * The read is best-effort: a deployment that serves no catalog leaves the
 * model picker empty instead of failing the surface that asked for it.
 */
import { useEffect, useState } from 'react'
import type { TasksFlowModelCatalog } from '../protocol.ts'
import { TASKS_FLOW_API_PREFIX } from '../protocol.ts'

/**
 * The board's own routes, DOCUMENT-RELATIVE (the page is served with
 * `<base href="./">`). Derived from the shared prefix so the host half and the
 * browser surfaces cannot drift onto different paths.
 */
export const CLIENT_API_PREFIX = TASKS_FLOW_API_PREFIX.slice(1)

/**
 * Read the deployment's model catalog once.
 *
 * The answer arrives asynchronously and may never arrive at all, so the hook
 * returns undefined until it does and never throws: a surface that renders a
 * model picker without a catalog simply offers no route.
 * @returns the catalog, or undefined while it is still unknown.
 */
export function useTasksFlowModelCatalog(): TasksFlowModelCatalog | undefined {
  const [catalog, setCatalog] = useState<TasksFlowModelCatalog | undefined>(undefined)
  useEffect(() => {
    let live = true
    void fetch(`${CLIENT_API_PREFIX}/model-catalog`)
      .then(response => response.ok ? response.json() : undefined)
      .then((data: TasksFlowModelCatalog | undefined) => {
        if (data?.catalog && live) setCatalog(data)
      })
      .catch(() => { /* the picker stays empty until a later surface reads it again */ })
    return () => { live = false }
  }, [])
  return catalog
}
