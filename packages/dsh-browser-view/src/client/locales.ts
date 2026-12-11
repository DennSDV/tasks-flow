/**
 * Locale dictionaries for the browser-view plugin. The English dictionary is
 * the key-set source of truth; a language pack may add its own dictionary for
 * the same namespace. Registered through ctx.locale.register(NS, 'en', en); the
 * components read every string through the injected `t` seat, so no copy is
 * hardcoded in JSX.
 *
 * The page-title keys are gone with the page header: a right-sidebar tab is
 * named by the shell's chip, and the chip's text comes from the tab type and
 * the published page title instead ('panel.title' / 'panel.close' had no
 * reader left once the "back to the conversation" control was removed).
 *
 * 'panel.tabs.empty' went with the always-drawn tab strip: the controlled
 * browser's chips now appear only when it holds more than one page, so there is
 * no empty strip left to caption.
 */


/** The browser-view namespace key union. */
export type BrowserViewKey = keyof typeof en

/** The English dictionary, the key-set source of truth for this namespace. */
export const en = {
  'tab.title': 'Browser view',
  'guide.description': 'Watch the page the agent is driving',
  'panel.tab.untitled': 'Untitled page',
  'panel.url.empty': 'No page open yet',
  'panel.address.label': 'Page address',
  'panel.toolbar.refresh': 'Refresh the frame',
  'panel.frame.alt': 'Live view of the page the agent is driving',
  'panel.empty.title': 'No frames yet',
  'panel.empty.hint': 'Once the agent opens a page, this tab shows the page it is looking at.',
  'panel.error.title': 'Browser view error',
  'panel.trace.idle': 'No tool actions yet',
  'panel.status.connecting': 'Connecting',
  'panel.status.loading': 'Loading',
  'panel.status.live': 'Live',
  'panel.mode.isolated': 'Isolated browser',
  'panel.mode.real': 'Real browser',
  'config.summary': 'Real-browser CDP connection settings',
  'config.realBrowserEnabled': 'Use a real browser (CDP)',
  'config.realBrowserEnabled.hint': 'When enabled, every DSH session can operate every tab in this browser.',
  'config.cdpEndpoint': 'CDP endpoint',
  'config.cdpEndpoint.hint': 'Loopback only. Chrome 136+ does not allow remote debugging on its default profile.',
  'config.idleCloseDays': 'Idle close (days)',
  'config.idleCloseDays.hint': 'Pages DSH opened itself close once no browser tool has touched them for this many days. Adopted real-browser pages are never closed; 0 disables it.',
  'config.unavailable': 'Settings are unavailable',
  'config.failed': 'Could not save settings. Try again.',
  'settings.title': 'Real browser',
  'settings.description': 'Use the sign-in state and every tab of this machine\'s Chrome or Edge.',
  'settings.enabled': 'Enable CDP takeover',
  'settings.enabledHint': 'When enabled, every DSH session can read and operate every tab in this browser.',
  'settings.cdpEndpoint': 'CDP endpoint',
  'settings.cdpEndpointHint': 'Loopback only. Chrome 136+ does not allow remote debugging on its default profile.',
  'settings.idleCloseDays': 'Auto-close idle pages (days)',
  'settings.idleCloseDaysHint': 'Pages DSH opened itself close once no browser tool has touched them for this many days. Adopted real-browser pages are never closed; 0 disables it.',
  'settings.inherit': 'Inherit',
  'settings.on': 'On',
  'settings.off': 'Off',
  'settings.overridden': 'Overridden',
  'settings.reset': 'Reset',
  'settings.invalidValue': 'Invalid value',
  'settings.collapse': 'Collapse',
  'settings.expand': 'Expand',
  'settings.notExposed': 'This deployment does not expose the plugin settings.',
  'settings.readOnly': 'Read-only',
  'settings.saveFailed': 'Save failed',
}
