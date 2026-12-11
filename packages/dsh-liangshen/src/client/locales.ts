/**
 * Lever copy: an English dictionary. The English side is the key-set source of
 * truth; `packages/dsh-i18n` mirrors the keys into the centralized ru
 * dictionary and `pnpm i18n:check` enforces the parity.
 */


/** The English dictionary, the key-set source of truth for this namespace. */
export const en = {
  'lever.a11y': 'LiangShen mode lever',
  'lever.name': 'LiangShen mode',
  'lever.hint.pull': 'Pull the lever down to turn on LiangShen mode',
  'lever.hint.push': 'Push the lever up to return to "{preset}"',
  'lever.hint.locked': 'The session has started, so its mode can no longer change',
  'lever.hint.missing': 'The LiangShen preset is not installed; enable that plugin row first',
  'lever.state.on': 'LiangShen',
  'lever.state.off': 'Standard',
  'lever.busy': 'Switching…',
  'lever.failed.locked': 'The session already started, so the mode is locked',
  'lever.failed.missing': 'The LiangShen preset was not found',
  'lever.failed.timeout': 'The switch timed out; try again',
  'lever.failed.failed': 'Switch failed: {reason}',
  'burst.line1': 'Three seconds, three lifetimes of code',
  'burst.line2': 'Classical Chinese · Binary · Morse code',
  'settings.title': 'LiangShen mode',
  'settings.description': 'The mode switch, the wire presentation and the dispatcher identity.',
  'settings.enabled': 'Master switch',
  'settings.enabledHint': 'When off, the preset is no longer declared.',
  'settings.announceToAgent': 'Announce to agents',
  'settings.announceToAgentHint': 'Every system prompt carries this plugin note.',
  'settings.presentation': 'Wire',
  'settings.presentationHint': 'ptc folds tools into run_code; native keeps the native roster.',
  'settings.dispatcher': 'Dispatcher',
  'settings.dispatcherHint': 'Works as a dispatcher: triage, interview, then dispatch subagents.',
  'settings.pagedToolPatterns': 'On-demand tool families',
  'settings.pagedToolPatternsHint': 'Comma separated, each entry ending in a single *. Tools matching these prefixes stay out of context by default; load them with tool_activate when needed. Leave empty to inherit the 7 factory entries: mcp__*, browser_*, task_board_*, team_*, squad*, ui_*, ssh_*.',
  'settings.pagedToolPatternsInvalid': 'Each entry must be a non-empty prefix ending in a single *, comma separated, for example task_board_*.',
  'settings.idleReclaimSteps': 'Idle reclaim steps',
  'settings.idleReclaimStepsHint': 'An activated tool family with no successful call for N steps expires, but is reclaimed only at the next activation or compaction — moments the prefix cache rebuilds anyway, so no extra rebuild is paid. It stays resident and callable until then; any call refreshes it. 0 or empty = no reclaim (factory behavior).',
  'settings.idleReclaimStepsInvalid': 'Enter a non-negative integer number of steps, for example 30; 0 or empty means no reclaim.',
  'settings.on': 'On',
  'settings.off': 'Off',
  'settings.inherit': 'Inherit',
  'settings.overridden': 'Changed',
  'settings.reset': 'Reset to default',
  'settings.notExposed': 'This DSH version does not open the LiangShen settings.',
  'settings.readOnly': 'Settings are read-only.',
  'settings.expand': 'Show settings',
  'settings.collapse': 'Hide settings',
  'settings.saveFailed': 'Not saved.',
  'settings.invalidValue': 'Enter a value this field accepts.',
  'presentation.ptc': 'ptc',
  'presentation.native': 'native',
}

/** Every key in the locale catalog. */
export type LiangShenKey = keyof typeof en
