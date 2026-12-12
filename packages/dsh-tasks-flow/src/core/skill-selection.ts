/**
 * The skills a card names for its runs.
 *
 * A card may point at the skills of the deployment it runs in: the operator
 * picks them from a dropdown, and every run of that card is told - in the run
 * prompt itself - to load exactly those skills before it acts. The board does
 * not load them and does not judge them: the names it stores are the names the
 * model is told to use, so the roster behind the dropdown is a HOST fact and
 * this module only owns the naming rules and the repair of a persisted list.
 *
 * The name grammar is the deployment's own skill-name grammar (kebab-case), so
 * a name the board stores is a name the `skill` tool can be asked for. The
 * grammar is spelled out here instead of imported from the SDK: this module
 * is shared by the host half and the browser half, and a value import of an
 * SDK package would drag the host SDK into the browser bundle.
 */

/** Maximum number of skills one card may name. */
export const TASK_SKILL_LIMIT = 8

/** Maximum length of a skill name. */
export const SKILL_NAME_MAX_LENGTH = 64

/** The kebab-case grammar of a skill name. */
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Whether a value is a name the board may store as a skill of a card.
 *
 * The rule is the deployment's skill-name grammar: lower-case words joined by
 * single dashes. A name that does not fit it is not a skill anybody can be
 * told to load, so it never reaches the ledger.
 * @param value - the candidate name.
 * @returns whether the name is a well-formed skill name.
 */
export function isSkillSelectionName(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= SKILL_NAME_MAX_LENGTH
    && SKILL_NAME_PATTERN.test(value)
}

/**
 * Whether an unknown value is a well-formed skill list (strict: the wire
 * gate). An empty list is rejected — clearing the skills is expressed by
 * omitting the field (create) or by an explicit null (update), never by an
 * empty array.
 * @param value - the candidate list.
 * @returns whether the list is well-formed.
 */
export function isSkillSelectionList(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length > 0
    && value.length <= TASK_SKILL_LIMIT
    && value.every(isSkillSelectionName)
}

/**
 * Repair a persisted skill list: keep the well-formed names, trim, drop
 * blanks, malformed names and repeats, cap the count, and return undefined
 * when nothing usable remains, so the caller clears the field instead of
 * storing an empty array.
 * @param value - the persisted value.
 * @returns the repaired names, or undefined when none survive.
 */
export function normalizeSkillSelection(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const names: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const name = entry.trim()
    if (!isSkillSelectionName(name) || seen.has(name)) continue
    seen.add(name)
    names.push(name)
    if (names.length >= TASK_SKILL_LIMIT) break
  }
  return names.length === 0 ? undefined : names
}

/**
 * One skill of the deployment's roster, as the board shows it.
 *
 * The roster is a HOST fact: the browser reads it from the board's own route
 * and never guesses a skill that the deployment does not serve.
 */
export interface SkillCatalogEntry {
  /** The kebab-case name the model is asked to load. */
  name: string
  /** The one-line description of the skill, as the deployment states it. */
  description: string
  /** Whether the model may load this skill on its own. */
  modelInvocable: boolean
}

/**
 * Repair a roster read from the Host: keep the entries with a well-formed
 * name, drop the repeats (the first entry of a name wins), and sort the rest
 * by name so the dropdown is stable.
 * @param value - the raw roster.
 * @returns the repaired roster.
 */
export function normalizeSkillCatalog(value: unknown): SkillCatalogEntry[] {
  if (!Array.isArray(value)) return []
  const entries: SkillCatalogEntry[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    if (!isSkillSelectionName(row.name)) continue
    if (seen.has(row.name)) continue
    seen.add(row.name)
    entries.push({
      name: row.name,
      description: typeof row.description === 'string' ? row.description : '',
      modelInvocable: row.modelInvocable !== false,
    })
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name))
}
