/**
 * The per-workspace mode of the board's test infrastructure check.
 *
 * The mode says whether the board may probe a workspace's test infrastructure
 * at all: `auto` (the default — the board checks and acts on the outcome) or
 * `off` (the check and everything that follows from it are switched off for
 * this workspace, which is what a non-code project or a project the operator
 * does not want the board to police asks for).
 *
 * The mode lives in the BOARD configuration (per workspace, volatile), never
 * in the repository: it is board behavior, not project content.
 *
 * Pure: no cordis, no filesystem, no git.
 */

/** Every mode this build knows. */
export const TEST_INFRA_MODES = ['auto', 'off'] as const

/** How the board takes the test infrastructure check for one workspace. */
export type TestInfraMode = typeof TEST_INFRA_MODES[number]

/** The mode a workspace that never named one starts from. */
export const DEFAULT_TEST_INFRA_MODE: TestInfraMode = 'auto'

/**
 * Whether a value names a mode this build knows.
 * @param value - the value to test.
 * @returns whether the value is a known mode.
 */
export function isTestInfraMode(value: unknown): value is TestInfraMode {
  return typeof value === 'string' && (TEST_INFRA_MODES as readonly string[]).includes(value)
}

/**
 * Read a mode out of a stored value.
 * @param value - the stored value.
 * @returns the mode, or undefined when the value names none.
 */
export function normalizeTestInfraMode(value: unknown): TestInfraMode | undefined {
  return isTestInfraMode(value) ? value : undefined
}

/**
 * The mode of one workspace, read from the board's map.
 *
 * The map is keyed by the board's workspace id. Anything the resolver cannot
 * trust — an absent map, an absent id, a hand-edited value that names no mode
 * — answers the default, so a broken entry switches nothing off by accident.
 *
 * @param modes - the per-workspace map from the board configuration.
 * @param workspaceId - the workspace the mode is asked for.
 * @returns the mode of that workspace.
 */
export function resolveTestInfraMode(
  modes: Record<string, unknown> | undefined,
  workspaceId: string | undefined,
): TestInfraMode {
  if (modes === undefined || workspaceId === undefined) return DEFAULT_TEST_INFRA_MODE
  return normalizeTestInfraMode(modes[workspaceId]) ?? DEFAULT_TEST_INFRA_MODE
}
