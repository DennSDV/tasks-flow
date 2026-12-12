/**
 * The board's skill roster read, shared by the surfaces that offer a skill.
 *
 * The roster is a Host fact — the skills this deployment serves, read in the
 * scope of the preset a run would use — and the board serves it as
 * `GET /api/tasks-flow/skill-catalog`. The browser never guesses a skill: it
 * reads the roster and offers exactly what the Host answered.
 *
 * The read is best-effort: a deployment that serves no roster leaves the
 * picker without a list instead of failing the surface that asked for it.
 */
import { useEffect, useState } from 'react'
import type { SkillCatalogEntry } from '../core/skill-selection.ts'
import { normalizeSkillCatalog } from '../core/skill-selection.ts'
import { CLIENT_API_PREFIX } from './settings-model-catalog.ts'

/**
 * Read the deployment's skill roster for one card.
 *
 * The answer arrives asynchronously and may never arrive at all, so the hook
 * returns undefined until it does and never throws: a surface that renders a
 * skill picker without a roster simply offers no skill.
 *
 * @param workspaceId - the project whose skills count, if any.
 * @param mode - the agent preset the roster is read in, if any.
 * @returns the roster, or undefined while it is still unknown.
 */
export function useTasksFlowSkillCatalog(workspaceId?: string, mode?: string): SkillCatalogEntry[] | undefined {
  const [skills, setSkills] = useState<SkillCatalogEntry[] | undefined>(undefined)
  useEffect(() => {
    let live = true
    const query = new URLSearchParams()
    if (workspaceId !== undefined && workspaceId !== '') query.set('workspaceId', workspaceId)
    if (mode !== undefined && mode !== '') query.set('mode', mode)
    const suffix = query.toString()
    void fetch(`${CLIENT_API_PREFIX}/skill-catalog${suffix === '' ? '' : `?${suffix}`}`)
      .then(response => response.ok ? response.json() : undefined)
      .then((data: { skills?: unknown } | undefined) => {
        if (data === undefined || !live) return
        setSkills(normalizeSkillCatalog(data.skills))
      })
      .catch(() => { /* the picker stays empty until a later surface reads it again */ })
    return () => { live = false }
  }, [workspaceId, mode])
  return skills
}
