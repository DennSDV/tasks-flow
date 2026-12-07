/**
 * npm identity of this plugin. The dsh-web-all degraded ledger is keyed by the
 * real plugin package name of a family row, and this plugin's browser half
 * must name its OWN row there to learn why its Host API is missing (issue
 * #1730): the served bundle cannot derive the name, because a family row
 * mounts the package from a versioned profile path. The host half spells the
 * same name in its single-mount guard (src/index.ts); the two move together.
 *
 * The SDV fork carries its own npm identity so it can be installed beside the
 * upstream board in the same DSH profile: the loader row id, the browser-half
 * module dedupe key, the degraded-ledger key and the single-mount guard all
 * key on this string.
 */
export const TASK_BOARD_PACKAGE = '@linxin666/dsh-client-ui-task-board-sdv'
