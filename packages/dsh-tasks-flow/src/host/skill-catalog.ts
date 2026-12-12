/**
 * The deployment's skill roster, read for the card's skill picker.
 *
 * The roster is a HOST fact: the browser asks the board which skills the
 * deployment serves and picks from that answer. The board reads it from the
 * deployment's skill registry, in the scope of the preset the card's run would
 * use — a preset mounts its own skill providers, so the roster of the preset
 * is the roster the run actually sees.
 *
 * The read is deliberately tolerant: a deployment that mounts no skill
 * registry, no preset registry, or a preset whose scope cannot be borrowed
 * answers an empty roster instead of failing the picker.
 */
import { normalizeSkillCatalog, type SkillCatalogEntry } from '../core/skill-selection.ts'

/** The part of the deployment's skill registry the board reads. */
export interface SkillRegistryFace {
  list(options?: { cwd?: string; scope?: unknown }): Promise<readonly SkillSummaryFace[]>
}

/** One skill of the deployment's roster, as the registry states it. */
export interface SkillSummaryFace {
  name: string
  description: string
  invocation?: { modelInvocable?: boolean }
}

/** The part of the agent-preset registry the board reads. */
export interface PresetScopeFace {
  acquireScope(id?: string): Promise<{ key: unknown } & AsyncDisposable>
}

/** What the roster is read for: the project and the preset of the card. */
export interface SkillCatalogQuery {
  /** The directory the run would work in; it selects the project skills. */
  cwd?: string
  /** The agent preset the roster is read in; absent means the default one. */
  mode?: string
}

/**
 * Read the deployment's skill roster.
 *
 * The scope of the preset is borrowed for the time of the read and given back
 * afterwards, so a roster read never keeps a preset revision alive. A preset
 * that cannot be borrowed (a name this deployment does not know, a registry
 * that serves no scopes) does not fail the read: the roster is then the
 * global layer alone, which is what a run without a preset would see.
 *
 * @param registry - the deployment's skill registry, when it serves one.
 * @param presets - the deployment's preset registry, when it serves one.
 * @param query - the project and the preset the roster is read for.
 * @returns the roster, or undefined when the deployment serves no registry.
 */
export async function readSkillCatalog(
  registry: SkillRegistryFace | undefined,
  presets: PresetScopeFace | undefined,
  query: SkillCatalogQuery = {},
): Promise<SkillCatalogEntry[] | undefined> {
  if (registry === undefined) return undefined
  const lease = await borrowPresetScope(presets, query.mode)
  try {
    const summaries = await registry.list({
      ...(query.cwd === undefined || query.cwd === '' ? {} : { cwd: query.cwd }),
      ...(lease === undefined ? {} : { scope: lease.key }),
    })
    // A skill the model may not load on its own is not a skill a run could be
    // told to load, so it stays out of the roster the picker offers.
    return normalizeSkillCatalog(summaries
      .filter(summary => summary.invocation?.modelInvocable !== false)
      .map(summary => ({
        name: summary.name,
        description: summary.description,
        modelInvocable: true,
      })))
  } finally {
    if (lease !== undefined) await lease[Symbol.asyncDispose]()
  }
}

/**
 * Borrow the scope of a preset for one roster read.
 *
 * @param presets - the deployment's preset registry, when it serves one.
 * @param mode - the preset id; absent means the deployment's default one.
 * @returns the lease, or undefined when no scope could be borrowed.
 */
async function borrowPresetScope(
  presets: PresetScopeFace | undefined,
  mode: string | undefined,
): Promise<({ key: unknown } & AsyncDisposable) | undefined> {
  if (presets === undefined) return undefined
  try {
    return await presets.acquireScope(mode)
  } catch {
    return undefined
  }
}
