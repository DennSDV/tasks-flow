/**
 * dsh-usage locale dictionaries. The English dictionary is the key source; a
 * language pack may add its own dictionary for the same namespace.
 * @module @linxin666/dsh-usage/client/locales
 */

/** Dictionary namespace this package registers. */
export const NS = 'dsh-web-ui-usage'


/** The English dictionary, the key-set source of truth for this namespace. */
export const en = {
  'usage.title': 'Usage Statistics',
  'usage.tab.usage': 'Usage',
  'usage.tab.plans': 'Plans',
  'usage.tab.bank': 'Token Bank',
  'usage.refresh': 'Refresh',
  'usage.refreshing': 'Refreshing…',
  'usage.updated': 'Updated {time}',
  'usage.loading': 'Reading usage…',
  'usage.error': 'Failed to load: {error}',
  'usage.disabled': 'Turned off; flip the switch to resume.',
  'usage.current': 'Current',
  'usage.today': 'Today',
  'usage.today.cost': 'Today spend (estimated)',
  'usage.day.label': 'Day',
  'usage.day.today': 'Today',
  'usage.day.title': 'Usage · {date}',
  'usage.day.cost': 'Day spend (estimated)',
  'usage.day.empty': 'No usage recorded on this day',
  'usage.day.loading': 'Loading that day…',
  'usage.day.error': 'Failed to load that day: {error}',
  'usage.peak.on': 'DeepSeek peak hours: 2x pricing, ends {time}',
  'usage.peak.off': 'DeepSeek off-peak: half of peak pricing, peak returns {time}',
  'usage.peak.tag.on': 'Peak',
  'usage.peak.tag.off': 'Off-peak',
  'usage.peak.ends': 'ends {time}',
  'usage.peak.starts': 'peak at {time}',
  'usage.calls': '{n} calls',
  'usage.tokens.total': 'Total tokens',
  'usage.tokens.input': 'Input',
  'usage.tokens.output': 'Output',
  'usage.tokens.cacheRead': 'Cache read',
  'usage.tokens.cacheWrite': 'Cache write',
  'usage.trend': 'Last 30 days',
  'usage.noData': 'No usage yet; counting starts once the plugin is on.',
  'usage.balance': 'Balance',
  'usage.balance.unsupported': 'No balance query',
  'usage.balance.noCredential': 'No credential configured',
  'usage.balance.noneConfigured': 'No providers configured',
  'usage.oauth': 'OAuth credential, no balance query',
  'usage.plan.reset': 'resets {date}',
  'usage.plan.noPlan': 'No plan data',
  'usage.plan.noneConfigured': 'No plan provider configured, such as Kimi, GLM, OpenCode Go, MiniMax or a Codex subscription.',
  'usage.plan.windows.5h': '5 hours',
  'usage.plan.windows.week': 'Weekly',
  'usage.plan.windows.month': 'Monthly',
  'usage.provider.error': 'Query failed: {error}',
  'usage.provider.openai-codex.name': 'Codex (ChatGPT)',
  'usage.errorListSeparator': '; ',
  'usage.config.title': 'Settings',
  'usage.config.pollIntervalSec': 'Poll interval (seconds)',
  'usage.config.spendCurrency': 'Currency',
  'usage.config.cnyPerUsd': 'Exchange rate',
  'usage.bank.title': 'Whale-yuan voucher',
  'usage.bank.hint': 'Every million tokens mints one whale yuan; save or share the note.',
  'usage.bank.noUsage': 'No usage data yet',
  'usage.bank.minted': 'Minted {minted} whale yuan ({tokens} tokens)',
  'usage.bank.spend.observed': 'Spent {cost} observed on the official balance (watching since {since})',
  'usage.bank.spend.estimated': 'Estimated spend: about {cost}',
  'usage.bank.window': 'Window {from} - {to}',
  'usage.bank.windowAll': 'All retained days',
  'usage.bank.save': 'Save image',
  'usage.bank.share': 'Share',
  'usage.bank.drawError': 'Failed to render the voucher: {error}',
  'usage.foot.cost': 'Today spend',
  'usage.foot.noData': 'No usage yet today',
  'usage.foot.open': 'Open usage statistics settings',
  'usage.foot.collapse': 'Collapse the usage card',
  'usage.foot.expand': 'Expand the usage card',
  'usage.description': 'Usage, balances and plan quotas for each provider.',
  'usage.config.pollIntervalHint': 'How often balances and plans are read.',
  'usage.config.spendCurrencyHint': 'Spend figures show in this currency.',
  'usage.config.cnyPerUsdHint': 'Yuan per US dollar.',
  'settings.collapse': 'Collapse',
  'settings.expand': 'Expand',
  'settings.notExposed': 'This DSH version does not open the usage settings.',
  'settings.readOnly': 'Settings are read-only.',
  'settings.saveFailed': 'Not saved.',
  'settings.inherit': 'Default',
  'settings.overridden': 'Changed',
  'settings.reset': 'Reset',
  'settings.invalidNumber': 'Enter a number, or leave it empty for the default.',
}

export type UsageKey = keyof typeof en

const PROVIDER_NAME_KEYS: Readonly<Record<string, UsageKey>> = {
  'openai-codex': 'usage.provider.openai-codex.name',
}

/**
 * Active dictionary, picked by the document language at call time. The
 * section resolves its copy the same tiny way the pet's DOM-injected surface
 * does (the settings section has no framework locale seat of its own).
 */
export function dictionary(): Record<UsageKey, string> {
  return en
}

/** Resolve a provider's display name through the active dictionary when it has a key. */
export function providerDisplayName(providerId: string, fallback: string): string {
  const key = PROVIDER_NAME_KEYS[providerId]
  return key === undefined ? fallback : t(key)
}

/** Translate a key with optional `{name}` template params; missing keys degrade to the key. */
export function t(key: string, params?: Record<string, unknown>): string {
  let text: string = (dictionary() as Record<string, string>)[key] ?? key
  if (params !== undefined) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-usage UI copy. */
    'dsh-web-ui-usage': UsageKey
  }
}
