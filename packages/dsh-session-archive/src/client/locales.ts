/**
 * dsh-session-archive locale dictionaries. The English dictionary is the key
 * source; a language pack may add its own dictionary for the same namespace.
 * Russian copy ships centrally in dsh-i18n.
 * @module @linxin666/dsh-session-archive/client/locales
 */

// Type-only: the locale service translate signature. The locale service
// itself is injected by the host through ctx.locale, never imported here.
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'

/** Dictionary namespace this package registers. */
export const NS = 'dsh-web-ui-session-archive'


export type ArchKey = keyof typeof en

/** English mirror (same key set). */
export const en = {
  'arch.nav': 'Archived sessions',
  'arch.title': 'Session Archive Manager',
  'arch.refresh': 'Refresh',
  'arch.refreshing': 'Refreshing…',
  'arch.loading': 'Loading sessions…',
  'arch.error': 'Load failed: {error}',
  'arch.retry': 'Retry',
  'arch.close': 'Close',
  'arch.empty': 'No sessions match the current conditions',
  'arch.page.prev': 'Previous page',
  'arch.page.next': 'Next page',
  'arch.page.info': 'Page {page} / {pages} · {n} in total',
  'arch.results.count': '{n} sessions in total',
  'arch.filter.all': 'All',
  'arch.filter.active': 'Unarchived',
  'arch.filter.archived': 'Archived',
  'arch.filter.workspace': 'Workspace',
  'arch.filter.workspace.any': 'All workspaces',
  'arch.filter.workspace.none': 'No workspace',
  'arch.filter.search': 'Search title or session ID',
  'arch.filter.issues': 'Only sessions with issues',
  'arch.sort': 'Sort',
  'arch.sort.lastActivity': 'Last activity',
  'arch.sort.archivedAt': 'Archive time',
  'arch.sort.createdAt': 'Created at',
  'arch.sort.title': 'Title',
  'arch.sort.size': 'Size',
  'arch.sort.asc': 'Oldest first',
  'arch.sort.desc': 'Newest first',
  'arch.row.noTitle': '(untitled)',
  'arch.row.lastActivity': 'Last activity: {time}',
  'arch.row.lastActivity.unknown': 'Last activity: unknown',
  'arch.row.archivedAt': 'Archived: {time}',
  'arch.row.archivedAt.unknown': 'Archived: unknown',
  'arch.row.archivedAt.backfilled': ' (backfilled)',
  'arch.row.size': 'Size: {size}',
  'arch.row.children': '{n} sub-sessions',
  'arch.row.created': 'Created {time}',
  'arch.status.running': 'Running',
  'arch.status.blank': 'Blank',
  'arch.status.archived': 'Archived',
  'arch.status.active': 'Normal',
  'arch.status.subagent': 'Sub-session',
  'arch.issue.no-title': 'Missing title',
  'arch.issue.no-archive-time': 'Archive time unknown',
  'arch.issue.unreadable': 'Incomplete metadata',
  'arch.issue.no-data': 'No session data',
  'arch.op.archive': 'Archive',
  'arch.op.unarchive': 'Unarchive',
  'arch.op.delete': 'Delete',
  'arch.op.preview': 'Preview',
  'arch.select.all': 'Select all results',
  'arch.select.clear': 'Clear selection',
  'arch.select.selected': '{n} selected',
  'arch.select.holdNote': '{selected} selected; {outside} are outside the current filter and will still be included',
  'arch.batch.archive': 'Archive selected',
  'arch.batch.unarchive': 'Unarchive selected',
  'arch.batch.delete': 'Delete selected',
  'arch.batch.deleteBlocked': 'Every selected session is protected by the host and cannot be deleted',
  'arch.confirm.deleteTitle': 'Delete sessions',
  'arch.confirm.direct': 'Directly selected: {n} sessions',
  'arch.confirm.descendants': 'Also deleted via parent-child relation: {n} sessions',
  'arch.confirm.total': 'Total sessions to delete: {n}',
  'arch.confirm.skipped': 'Protected sessions to skip: {n}',
  'arch.confirm.freed': 'Estimated space freed: {size}',
  'arch.confirm.irrecoverable': 'Physical deletion is not recoverable. Session content will be permanently lost.',
  'arch.confirm.strongCheck': 'I understand this action cannot be undone',
  'arch.confirm.confirm': 'Delete permanently',
  'arch.confirm.cancel': 'Cancel',
  'arch.batch.title.archive': 'Batch archive',
  'arch.batch.title.unarchive': 'Batch unarchive',
  'arch.batch.title.delete': 'Batch delete',
  'arch.batch.progress': 'Progress: {processed} / {total}',
  'arch.batch.ok': 'Succeeded: {n}',
  'arch.batch.skipped': 'Skipped: {n}',
  'arch.batch.failed': 'Failed: {n}',
  'arch.batch.freed': 'Space freed: {size}',
  'arch.batch.running': 'Processing…',
  'arch.batch.finished': 'Finished',
  'arch.batch.skipSummary': 'Skipped detail: {summary}',
  'arch.batch.withError': 'Finished (some requests failed)',
  'arch.batch.retryFailed': 'Retry failed only',
  'arch.batch.reason': 'Reason',
  'arch.reason.running': 'Session is running',
  'arch.reason.attached': 'Session is still held open by the DSH process; restart the service or close the session before deleting',
  'arch.reason.current': 'Session is currently open',
  'arch.reason.in-flight': 'Session is being processed by another operation',
  'arch.reason.not-found': 'Session not found',
  'arch.reason.already-archived': 'Session already archived',
  'arch.reason.not-archived': 'Session is not archived',
  'arch.reason.family-protected': 'Family contains a protected member; the whole family was skipped',
  'arch.reason.unreadable': 'Session data unreadable',
  'arch.reason.missing-seam': 'Not supported by the current SDK environment',
  'arch.reason.busy': 'Another operation is in progress',
  'arch.reason.error': 'Operation failed',
  'arch.preview.title': 'Session preview',
  'arch.preview.messages': '{n} messages in total',
  'arch.preview.empty': 'No conversation content to show',
  'arch.preview.loadError': 'Preview failed: {error}',
  'arch.preview.basic': 'Basic info',
  'arch.preview.excerpt': 'Conversation excerpt (first messages)',
  'arch.auto.title': 'Automatic maintenance',
  'arch.auto.defaultOff': 'Auto-archive and auto-delete are off by default; nothing changes until you enable them.',
  'arch.auto.archiveToggle': 'Auto-archive sessions inactive beyond the threshold',
  'arch.auto.archiveDays': 'Inactivity threshold (days)',
  'arch.auto.deleteToggle': 'Auto-delete archived sessions past their retention',
  'arch.auto.deleteDays': 'Archive retention (days)',
  'arch.auto.recordManualToggle': 'Record an archive time for sessions archived elsewhere',
  'arch.auto.recordManualNote': 'Off by default. When enabled, the moment this plugin first observes such a session is recorded as its archive time, so its retention countdown starts from there and it may later be auto-deleted; the list marks that time as (backfilled). While it is off, nothing is written to the ledger.',
  'arch.auto.days.unit': 'days',
  'arch.auto.invalidDays': 'Days must be an integer between {min} and {max}',
  'arch.auto.preview': 'Preview with current settings',
  'arch.auto.preview.loading': 'Counting…',
  'arch.auto.preview.archive': 'Would auto-archive: {n} sessions',
  'arch.auto.preview.delete': 'Would auto-delete: {n} sessions, freeing {size}',
  'arch.auto.preview.none': 'Nothing to process with the current settings',
  'arch.auto.runArchive': 'Run an archive check now',
  'arch.auto.runDelete': 'Run a cleanup check now',
  'arch.auto.lastArchive': 'Last auto-archive: {time}, total {total} (ok {ok} / skipped {skipped} / failed {failed})',
  'arch.auto.lastDelete': 'Last auto-cleanup: {time}, total {total} (ok {ok} / skipped {skipped} / failed {failed})',
  'arch.auto.nextRun': 'Next scheduled check: {time}',
  'arch.auto.neverRun': 'Never run',
  'arch.auto.basis': 'How it counts: auto-archive uses the session last-activity time (not creation time); auto-delete uses the recorded archive time (not file times). Historical archives with unknown archive time are never auto-deleted; restoring and re-archiving restarts the retention clock. Running sessions, the session you are viewing, and sessions with running children are always protected.',
  'arch.auto.cycleRunning': 'An automatic check is running…',
  'arch.auto.saveFailed': 'Save failed: the Host did not accept the setting; please retry',
  'arch.auto.runError': 'Run failed: {error}',
  'arch.time.unknown': 'unknown',
  'arch.current.badge': 'current',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-session-archive UI copy. */
    'dsh-web-ui-session-archive': ArchKey
  }
}

/**
 * Unwired fallback dictionary, in force exactly while the locale service
 * seat below is unwired.
 */
export function dictionary(): Record<ArchKey, string> {
  return en
}

/**
 * Locale-service translate seat, wired by the browser apply() through
 * ctx.locale.bind(NS) (setRuntimeTranslate). The bound function resolves the
 * ACTIVE language at call time, so every card surface reads the dictionary
 * the host currently serves: this package's English dictionary plus any
 * language a pack registers for this namespace (dsh-i18n's Russian), walked
 * along that language's declared fallback chain.
 *
 * Undefined until wired, so the fallback above stays in force when the locale
 * service is absent or a caller runs before the plugin mounts.
 */
let runtimeT: Translate<string> | undefined

/**
 * Wire the locale-service translate seat; pass undefined to restore the
 * document-language fallback.
 */
export function setRuntimeTranslate(translate: Translate<string> | undefined): void {
  runtimeT = translate
}

/**
 * Translate a key with optional `{name}` template params in the active
 * language; a missing key degrades to the key itself.
 */
export function t(key: string, params?: Record<string, unknown>): string {
  if (runtimeT !== undefined) return runtimeT(key, params)
  let text: string = (dictionary() as Record<string, string>)[key] ?? key
  if (params !== undefined) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}
