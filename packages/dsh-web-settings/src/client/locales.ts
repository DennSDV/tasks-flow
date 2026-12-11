/**
 * The `web-ui-plugins` locale dictionaries for the Web Extensions section.
 */

/** The English dictionary, the key-set source of truth for this namespace. */
export const en = {
  'title': 'Web Plugins',
  'extensions.title': 'Web Extensions',
  'extensions.navigation': 'Web Extensions pages',
  'extensions.repository': 'Open dsh-web on GitHub',
  'extensions.unavailable': 'This page is unavailable right now.',
  'extensions.tab.skin-center': 'Skins',
  'extensions.tab.pet': 'Pet',
  'extensions.tab.dsh-workshop': 'Workshop',
  'extensions.tab.dsh-usage': 'Usage',
  'group.general': 'General',
  'group.plugins': 'Plugins',
  'telemetry.title': 'Anonymous install telemetry',
  'telemetry.description': 'One anonymous heartbeat a day, listing the family plugins in use here.',
  'telemetry.dnt': 'This browser refuses tracking, so the heartbeat has stopped; the switch only records the preference.',
  'settings.collapse': 'Collapse',
  'settings.expand': 'Expand',
  'settings.notExposed': 'This DSH version does not open this setting.',
  'settings.readOnly': 'Settings are read-only.',
  'settings.saveFailed': 'Not saved.',
} satisfies Record<string, string>

/** Key union for this namespace. */
export type WebUIPluginsKey = keyof typeof en
