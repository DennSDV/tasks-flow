/**
 * Locale dictionaries for the session-id plugin. The English dictionary is the
 * key-set source of truth; a language pack may add its own dictionary for the
 * same namespace. Registered through ctx.locale.register(NS, 'en', en).
 */


/** The session-id namespace key union. */
export type SessionIdKey = keyof typeof en

/** The English dictionary, the key-set source of truth for this namespace. */
export const en = {
  'entry.label': 'Session ID',
  'panel.title': 'Session IDs',
  'panel.empty': 'No sessions',
  'panel.noMatches': 'No matching sessions',
  'panel.search.placeholder': 'Search title or ID…',
  'panel.search.aria': 'Search sessions',
  'panel.close': 'Close',
  'panel.copy': 'Copy',
  'panel.copied': 'Copied',
  'panel.copyFailed': 'Copy failed, retry',
  'panel.current': 'Current',
  'panel.updatedAt': 'Updated {t}',
  'panel.time.now': 'just now',
  'panel.time.minutes': '{n}m ago',
  'panel.time.hours': '{n}h ago',
  'panel.time.days': '{n}d ago',
}