/**
 * Copy of the agents sub-plugin: an English dictionary registered into the
 * shell's locale service and read through one tiny lookup so plain-DOM
 * callers (the sidebar row label) follow the active language without a reload.
 *
 * The dictionaries stay dependency-free on purpose: the browser bundle may
 * not value-import an SDK package, and the registration below is the only
 * place that touches `ctx.locale`.
 */

/** Locale namespace this plugin registers its dictionaries under. */
export const AGENTS_LOCALE_NAMESPACE = 'dsh-agents'


/** The dictionary key union. */
export type AgentsKey = keyof typeof en

/** The English dictionary, the key-set source of truth for this namespace. */
export const en = {
  'entry.label': 'Agents',
  'agents.title': 'Agents',
  'agents.subtitle': 'A squad groups members; start any member as its own session',
  'agents.refresh': 'Refresh',
  'agents.loading': 'Loading squads…',
  'agents.retry': 'Try again',
  'error.title': 'Could not load',
  'error.notMounted': 'The agents Host routes are not mounted: DSH did not load this plugin, or its row failed during start. Restart the DSH service and try again.',
  'error.unauthorized': 'Your sign-in expired. Reload the page and try again.',
  'error.forbidden': 'This environment failed the same-origin check: the desktop shell or a reverse proxy may have dropped the browser marker.',
  'error.rejected': 'The Host rejected this request: {detail}',
  'error.unknownPreset': 'The member pins a preset this deployment cannot serve (the preset is unknown, or the deployment has no preset registry), so the run was refused. Pick another preset, or confirm the Host has it installed.',
  'error.noWorkspace': 'The bound workspace is no longer available or is not in the Host workspace registry, so the run was refused. Bind a usable workspace, or bind none to run in the Host default directory.',
  'error.timeout': 'The Host did not answer within {seconds}s. Try again later.',
  'error.unreachable': 'Cannot reach the local DSH service. Confirm it is still running.',
  'error.unexpected': 'The Host returned a response this page cannot read (HTTP {status}).',
  'error.unknown': 'Something unexpected went wrong. Try again.',
  'error.squadMissing': 'This squad no longer exists; it may have just been deleted. Go back to the list and pick another one.',
  'error.leadCreateFailed': 'The Host could not create the squad Lead session, so the run did not start. Try again shortly, or confirm the squad workspace is still available.',
  'error.leadPrepareFailed': 'The Lead session was created but could not be prepared: renaming it or queuing its first message failed, so this run is recorded as failed. Open it from the run history to look.',
  'error.ledgerUnavailable': 'The squad ledger cannot be read or written right now (another DSH process owns it, it is corrupt, or it cannot be written). Fix the ledger file and try again.',
  'list.new': 'New squad',
  'list.empty': 'No squads yet',
  'list.emptyHint': 'Group the agents you use together, then start any of them with one tap.',
  'list.memberCount': '{count} members',
  'list.open': 'Open squad {name}',
  'list.noDescription': 'No description',
  'detail.back': 'Back to squads',
  'detail.members': 'Members',
  'detail.addMember': 'Add member',
  'detail.editTeam': 'Edit squad',
  'detail.deleteTeam': 'Delete squad',
  'detail.deleteTeamConfirm': 'Confirm delete',
  'detail.cancel': 'Cancel',
  'detail.workspace': 'Workspace: {name}',
  'detail.noWorkspace': 'None bound (Host default directory)',
  'detail.membersEmpty': 'This squad has no members yet',
  'detail.membersEmptyHint': 'A member needs a name; leaving preset, permission or model empty inherits the Host default.',
  'squad.runTitle': 'Squad run',
  'squad.goalLabel': 'Goal (optional)',
  'squad.goalPlaceholder': 'What this squad must achieve together',
  'squad.leadPresetLabel': 'Lead preset',
  'squad.leadPresetInherit': 'Deployment default',
  'squad.run': 'Run squad',
  'squad.running': 'Starting the squad…',
  'squad.runStarted': 'Lead session {session} started',
  'squad.liveTitle': 'Running now',
  'squad.liveNoRun': 'No squad run yet',
  'squad.liveNoRunHint': 'Once the squad runs, the Lead and the teammates it spawns appear here.',
  'squad.livePending': 'The Lead has not started any member yet.',
  'squad.liveUnavailable': 'This deployment does not publish squad state to the browser; the run history still works.',
  'squad.lead': 'Lead',
  'squad.teammate': 'Teammate',
  'squad.status.running': 'Running',
  'squad.status.idle': 'Idle',
  'squad.mode.oneShot': 'One-shot',
  'squad.mode.continuable': 'Continuable',
  'squad.mode.external': 'External',
  'squad.mode.unknown': 'Unknown mode',
  'squad.historyTitle': 'Run history',
  'squad.historyEmpty': 'No runs yet',
  'squad.kind.squad': 'Squad',
  'squad.kind.member': 'Member',
  'squad.memberGone': 'Member removed',
  'squad.goalLine': 'Goal: {goal}',
  'member.preset': 'Preset',
  'member.permission': 'Permission',
  'member.model': 'Model',
  'member.inherit': 'Inherited',
  'member.run': 'Run',
  'member.runAgain': 'Run again',
  'member.running': 'Starting…',
  'member.openSession': 'Open session',
  'member.openSessionUnavailable': 'This deployment serves no session navigation, so this session cannot be opened right now.',
  'member.edit': 'Edit member',
  'member.delete': 'Delete member',
  'member.deleteConfirm': 'Confirm delete',
  'member.cancel': 'Cancel',
  'member.status.running': 'Session running',
  'member.status.settled': 'Session settled',
  'member.status.failed': 'Session failed',
  'member.runStarted': 'Session {session} started',
  'permission.read-only': 'Read only',
  'permission.workspace-write': 'Workspace write',
  'permission.danger-full-access': 'Full access',
  'form.teamTitle': 'Squad details',
  'form.memberTitle': 'Member details',
  'form.name': 'Name',
  'form.namePlaceholder': 'For example: architecture review',
  'form.description': 'Description (optional)',
  'form.descriptionPlaceholder': 'What this squad is for',
  'form.workspace': 'Workspace (optional)',
  'form.preset': 'Preset (optional)',
  'form.presetPlaceholder': 'An agent preset id on this deployment; empty inherits',
  'form.permission': 'Permission (optional)',
  'form.permissionInherit': 'Inherit the Host default',
  'form.model': 'Model (optional)',
  'form.modelUnlisted': ' (not in the current model catalog)',
  'form.reasoningEffort': 'Reasoning effort (optional)',
  'form.effortInherit': 'Model default',
  'form.effortNoLevels': 'This model declares no reasoning levels',
  'form.effortUnlisted': ' (not in the current effort list)',
  'form.brief': 'Brief (optional)',
  'form.briefPlaceholder': 'What this member is good at, in one or two sentences',
  'form.save': 'Save',
  'form.create': 'Create',
  'form.cancel': 'Cancel',
  'form.nameRequired': 'A name is required',
  'form.leadPreset': 'Lead preset (optional)',
  'form.leadPresetPlaceholder': 'An agent preset id on this deployment; empty uses the deployment default',
  'form.basics': 'Basics',
  'form.basicsHint': 'A name is required; the description shows on the squad card. Both can change later.',
  'form.nameHint': 'Shows on the squad card and on the squad title.',
  'form.runtime': 'Runtime',
  'form.runtimeHint': 'Which workspace and which configuration the Lead session runs as. Both may stay empty: an empty workspace uses the Host default session directory, and an empty configuration follows the Host default.',
  'form.generate': 'Draft the description',
  'form.generating': 'Drafting…',
  'form.descriptionHint': 'You can write it yourself; the button drafts it from the name and this text.',
  'form.descriptionTemplate': '{name}\nPurpose:\nInputs:\nOutputs:',
  'form.workspaceInherit': 'Bind none (Host default directory)',
  'form.workspaceUnlisted': ' (not in the Host workspace list)',
  'form.workspaceHint': 'Binding none runs the squad in the Host default session directory; a squad run no longer requires a workspace.',
  'form.leadPresetHint': 'Empty uses the deployment default agent preset.',
  'form.leadPresetHintTyped': 'This Host reports no preset list; type a preset id.',
  'form.preview': 'Preview',
  'form.previewName': 'Untitled squad',
  'form.previewWorkspace': 'Workspace: {name}',
  'form.previewLead': 'Lead: {name}',
  'error.describeUnavailable': 'This deployment serves no model route, so a description cannot be drafted; write it yourself.',
  'error.describeFailed': 'The model could not draft a description: {detail}. Write it yourself.',
  'settings.title': 'Agent squads',
  'settings.description': 'How this plugin announces itself to agents.',
  'settings.enabledNote': 'The master switch is the profile row; off stops the squad ledger, its routes and the runtime.',
  'settings.announceToAgent': 'Announce to agents',
  'settings.announceToAgentHint': 'Every system prompt carries the capabilities, constraints and trigger words.',
  'settings.on': 'On',
  'settings.off': 'Off',
  'settings.inherit': 'Inherit',
  'settings.overridden': 'Changed',
  'settings.reset': 'Reset to default',
  'settings.invalidValue': 'Enter a value this field accepts.',
  'settings.notExposed': 'This DSH version does not open the squad settings.',
  'settings.readOnly': 'Settings are read-only.',
  'settings.expand': 'Show settings',
  'settings.collapse': 'Hide settings',
  'settings.saveFailed': 'Not saved.',
}

//** The English dictionary, the fallback when the locale service seat is unwired. */
export function dictionary(): Record<AgentsKey, string> {
  return en
}

/**
 * SDK translate seat wired by the plugin entry once `ctx.locale` is bound.
 * While present it reads the ACTIVE locale at call time, so the sidebar row
 * (whose label the shell re-resolves on every locale change) follows the
 * Language setting; the document-language pick above stays the unwired
 * fallback for tests and for early module-scope callers.
 */
let runtimeT: ((key: AgentsKey, params?: Record<string, string>) => string) | undefined

/** Wire the SDK translate seat; pass undefined to restore the document-language pick. */
export function setRuntimeTranslate(seat: ((key: AgentsKey, params?: Record<string, string>) => string) | undefined): void {
  runtimeT = seat
}

/** Translate a key with optional {name} template params. */
export function t(key: AgentsKey, params?: Record<string, string>): string {
  if (runtimeT !== undefined) return runtimeT(key, params)
  let text: string = dictionary()[key]
  if (params !== undefined) {
    for (const [name, value] of Object.entries(params)) text = text.split('{' + name + '}').join(value)
  }
  return text
}

/** The slice of the locale service this registration needs. */
export interface LocaleRegistrar {
  register(namespace: string, locale: string, dictionaries: Record<AgentsKey, string>): () => void
  bind(namespace: string): (key: AgentsKey, params?: Record<string, string>) => string
}

/**
 * Register the dictionary and wire the runtime translate seat.
 * A deployment without the locale service keeps the built-in fallback
 * instead of failing the plugin's apply.
 * @param ctx - client context (service: locale, optional).
 * @returns disposer restoring the fallback.
 */
export function registerAgentLocales(ctx: { locale?: LocaleRegistrar }): () => void {
  let locale: LocaleRegistrar | undefined
  try {
    locale = ctx.locale
  } catch {
    locale = undefined
  }
  if (locale === undefined) return () => {}
  let dispose: () => void
  try {
    dispose = locale.register(AGENTS_LOCALE_NAMESPACE, 'en', en)
    setRuntimeTranslate(locale.bind(AGENTS_LOCALE_NAMESPACE))
  } catch {
    return () => {}
  }
  return () => {
    setRuntimeTranslate(undefined)
    dispose()
  }
}
